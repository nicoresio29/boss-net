const fs = require("fs");
const path = require("path");
const TZ = "America/Argentina/Buenos_Aires";
const SUPABASE_URL = "https://wplaadbewlbyeafohfjm.supabase.co";
const SUPABASE_KEY = "sb_publishable_jGbMu5U9D00_Oe9ATrzvvQ_1a2kYNqj"; // publishable: segura en el servidor
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EVENTO_META_PREFIX = "[[BOSS_EVENT_V1]]";
// Netlify corta la función a los 60 s y ese límite no se puede subir.
// Usamos hasta 55 s en total y dejamos margen para guardar la respuesta en Supabase.
const LIMITE_TOTAL_MS = 55000;
// Tiempo que se reserva para la llamada final que resume lo hecho sin herramientas
const RESERVA_RESUMEN_MS = 12000;
// Por debajo de esto no vale la pena empezar otra llamada al modelo
const MINIMO_LLAMADA_MS = 3000;




function cargarContextoTecnico() {
  const rutas = [
    path.join(__dirname, "../../BOSS_CONTEXT.md"),
    path.join(__dirname, "BOSS_CONTEXT.md"),
    path.join(process.cwd(), "BOSS_CONTEXT.md"),
  ];
  for (const ruta of rutas) {
    try {
      if (fs.existsSync(ruta)) return fs.readFileSync(ruta, "utf8");
    } catch (error) {
      console.error(`No se pudo cargar BOSS_CONTEXT.md desde ${ruta}:`, error.message);
    }
  }
  console.error("No se encontró BOSS_CONTEXT.md en las rutas de ejecución conocidas.");
  return "La documentación técnica de Boss.net no está disponible.";
}


function restante(ctx) {
  return ctx.deadline - Date.now();
}

// Señal de corte con el tiempo que queda hasta el límite total
function senalTiempo(ctx) {
  const ms = restante(ctx);
  if (ms < MINIMO_LLAMADA_MS) {
    throw Object.assign(new Error("Se acabó el tiempo disponible"), { name: "TimeoutError" });
  }
  return AbortSignal.timeout(ms);
}

// ---------- Proveedores ----------
const PROVEEDORES = {
  freellmapi: {
    tipo: "maestro",
    url: process.env.FREELLMAPI_URL || "http://127.0.0.1:31415/v1/chat/completions",
    modelo: "auto",
    formato: "openai",
  },
  groq: {
    tipo: "usuario",
    url: "https://api.groq.com/openai/v1/chat/completions",
    modelo: "openai/gpt-oss-120b",
    formato: "openai",
  },
  gemini: {
    tipo: "usuario",
    url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    modelo: "gemini-2.5-flash",
    formato: "openai",
  },
  openai: {
    tipo: "usuario",
    url: "https://api.openai.com/v1/chat/completions",
    modelo: "gpt-4o-mini",
    formato: "openai",
  },
  anthropic: {
    tipo: "usuario",
    url: "https://api.anthropic.com/v1/messages",
    modelo: "claude-haiku-4-5",
    formato: "anthropic",
  },
};

// ---------- Utilidades ----------
function respond(statusCode, body) {
  return { statusCode, body: JSON.stringify(body) };
}

function hoyISO() {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: TZ }).format(new Date());
}

function ahoraTexto() {
  return new Intl.DateTimeFormat("es-AR", {
    timeZone: TZ,
    dateStyle: "full",
    timeStyle: "short",
    hour12: false,
  }).format(new Date());
}

function fechaValida(fecha) {
  if (typeof fecha !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return false;
  const [anio, mes, dia] = fecha.split("-").map(Number);
  const fechaUTC = new Date(Date.UTC(anio, mes - 1, dia));
  return fechaUTC.getUTCFullYear() === anio && fechaUTC.getUTCMonth() === mes - 1 && fechaUTC.getUTCDate() === dia;
}

function validarZonaHoraria(zona) {
  try {
    new Intl.DateTimeFormat("en", { timeZone: zona }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

function partesEnZona(instante, zona) {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: zona,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instante);
  return Object.fromEntries(partes.filter((p) => p.type !== "literal").map((p) => [p.type, p.value]));
}

// Convierte una hora de pared a ISO UTC y rechaza horas inexistentes por cambios DST.
function fechaHoraISO(fecha, hora, zona) {
  if (!fechaValida(fecha)) return { error: "La fecha debe existir y usar el formato YYYY-MM-DD" };
  if (typeof hora !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(hora)) {
    return { error: "La hora debe usar el formato HH:mm, entre 00:00 y 23:59" };
  }
  if (!validarZonaHoraria(zona)) return { error: "La zona horaria debe ser una zona IANA válida" };

  const [anio, mes, dia] = fecha.split("-").map(Number);
  const [horaNum, minuto] = hora.split(":").map(Number);
  const objetivoUTC = Date.UTC(anio, mes - 1, dia, horaNum, minuto);
  let candidato = objetivoUTC;
  for (let intento = 0; intento < 4; intento++) {
    const local = partesEnZona(new Date(candidato), zona);
    const paredComoUTC = Date.UTC(Number(local.year), Number(local.month) - 1, Number(local.day), Number(local.hour), Number(local.minute));
    const diferencia = paredComoUTC - candidato;
    if (diferencia === 0) break;
    candidato = objetivoUTC - diferencia;
  }

  const comprobacion = partesEnZona(new Date(candidato), zona);
  if (
    Number(comprobacion.year) !== anio || Number(comprobacion.month) !== mes || Number(comprobacion.day) !== dia ||
    Number(comprobacion.hour) !== horaNum || Number(comprobacion.minute) !== minuto
  ) return { error: `La hora local ${fecha} ${hora} no existe en ${zona} por un cambio horario` };

  for (let desplazamiento = -180; desplazamiento <= 180; desplazamiento += 15) {
    if (!desplazamiento) continue;
    const alternativa = partesEnZona(new Date(candidato + desplazamiento * 60000), zona);
    if (
      Number(alternativa.year) === anio && Number(alternativa.month) === mes && Number(alternativa.day) === dia &&
      Number(alternativa.hour) === horaNum && Number(alternativa.minute) === minuto
    ) return { error: `La hora local ${fecha} ${hora} ocurre dos veces en ${zona} por un cambio horario; pedile al usuario que elija otro horario no ambiguo` };
  }

  return { iso: new Date(candidato).toISOString() };
}

function decodificarEvento(evento) {
  const detalleGuardado = String(evento.detalle || "");
  if (!detalleGuardado.startsWith(EVENTO_META_PREFIX)) {
    return { ...evento, detalle: detalleGuardado, hora: null, zona_horaria: TZ, fecha_hora: null, proyecto_id: null, proyecto: null };
  }
  try {
    const meta = JSON.parse(detalleGuardado.slice(EVENTO_META_PREFIX.length));
    return {
      ...evento,
      detalle: meta.detalle || "",
      hora: meta.hora || null,
      zona_horaria: meta.zona_horaria || TZ,
      fecha_hora: meta.fecha_hora || null,
      proyecto_id: meta.proyecto_id || null,
      proyecto: meta.proyecto || null,
    };
  } catch {
    return { ...evento, detalle: detalleGuardado, hora: null, zona_horaria: TZ, fecha_hora: null, proyecto_id: null, proyecto: null };
  }
}

function codificarDetalleEvento({ detalle, hora, zona_horaria, fecha_hora, proyecto_id, proyecto }) {
  return `${EVENTO_META_PREFIX}${JSON.stringify({
    detalle: detalle || "",
    hora: hora || null,
    zona_horaria: zona_horaria || TZ,
    fecha_hora: fecha_hora || null,
    proyecto_id: proyecto_id || null,
    proyecto: proyecto || null,
  })}`;
}

function sumarDiasISO(fecha, cantidad) {
  const [anio, mes, dia] = fecha.split("-").map(Number);
  return new Date(Date.UTC(anio, mes - 1, dia + cantidad)).toISOString().slice(0, 10);
}

function esAdmin(usuario) {
  const lista = (process.env.ADMIN_EMAILS || "")
    .split(",")
    .map((m) => m.trim().toLowerCase())
    .filter(Boolean);
  return lista.includes((usuario.email || "").toLowerCase());
}

// Errores que justifican probar con el siguiente proveedor
function esRecuperable(err) {
  if (!err.status) return true; // red, timeout o servicio caído
  return [401, 403, 404, 429].includes(err.status) || err.status >= 500;
}

// ---------- Supabase ----------
async function obtenerUsuario(token) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return null;
  const usuario = await res.json();
  return usuario?.id ? usuario : null;
}

async function db(path, token, options = {}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });
  if (!res.ok) throw new Error(`Supabase ${res.status}: ${await res.text()}`);
  const texto = await res.text();
  return texto ? JSON.parse(texto) : null;
}

async function cargarContexto(token, conversacionId) {
  const [historial, memorias, proyectos] = await Promise.all([
    conversacionId
      ? db(`messages?select=role,content&conversation_id=eq.${conversacionId}&order=created_at.desc&limit=30`, token)
      : Promise.resolve([]),
    db("memorias?select=id,tipo,titulo,detalle,fecha,estado&estado=eq.activo&order=created_at.desc&limit=100", token),
    db("memorias?select=id,tipo,titulo,detalle,fecha,estado&tipo=eq.proyecto&estado=eq.activo&order=created_at.desc&limit=200", token),
  ]);
  const porId = new Map([...memorias, ...proyectos].map((memoria) => [memoria.id, memoria]));
  return { historial: historial.reverse(), memorias: [...porId.values()] };
}

async function guardarMensaje(token, userId, conversacionId, role, content) {
  try {
    await db("messages", token, {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ user_id: userId, conversation_id: conversacionId, role, content }),
    });
  } catch (err) {
    console.log("No se pudo guardar el mensaje:", err.message);
  }
}

async function crearConversacion(token, userId, primerMensaje) {
  const titulo = primerMensaje.slice(0, 40).trim() || "Chat nuevo";
  const [fila] = await db("conversations", token, {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({ user_id: userId, titulo }),
  });
  return fila.id;
}

async function tocarConversacion(token, id) {
  await db(`conversations?id=eq.${id}`, token, {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ updated_at: new Date().toISOString() }),
  });
}

// ---------- Herramientas ----------
function fn(name, description, properties = {}, required = []) {
  return {
    type: "function",
    function: { name, description, parameters: { type: "object", properties, required } },
  };
}

const TOOLS = [
  fn("recordar_dato", "Guarda un dato importante del usuario: un cliente, un contacto, una preferencia o algo que no quiere olvidar.", {
    titulo: { type: "string" },
    detalle: { type: "string" },
  }, ["titulo"]),
  fn("crear_proyecto", "Crea un proyecto con nombre y descripción.", {
    titulo: { type: "string" },
    detalle: { type: "string" },
  }, ["titulo"]),
  fn("agendar_evento", "Crea un evento en la agenda. Usa fecha local YYYY-MM-DD, hora HH:mm opcional y zona IANA (por defecto America/Argentina/Buenos_Aires). Asociá el proyecto cuando corresponda usando su id.", {
    titulo: { type: "string" },
    fecha: { type: "string", description: "YYYY-MM-DD" },
    detalle: { type: "string" },
    hora: { type: "string", description: "Hora local HH:mm; omitir para un evento de día completo" },
    zona_horaria: { type: "string", description: "Zona IANA, por ejemplo America/Argentina/Buenos_Aires" },
    proyecto_id: { type: "string", description: "UUID de un proyecto activo de la memoria, si aplica" },
  }, ["titulo", "fecha"]),
  fn("actualizar_evento", "Reprograma o edita un evento existente. Identificalo por id y enviá solo los campos que cambian; usa hora null para convertirlo en evento de día completo.", {
    id: { type: "string", description: "UUID del evento existente" },
    titulo: { type: "string" },
    fecha: { type: "string", description: "Nueva fecha local YYYY-MM-DD" },
    hora: { type: ["string", "null"], description: "Nueva hora HH:mm o null para quitarla" },
    zona_horaria: { type: "string", description: "Zona IANA del horario local" },
    detalle: { type: "string" },
    proyecto_id: { type: ["string", "null"], description: "UUID de proyecto activo o null para desvincular" },
  }, ["id"]),
  fn("eliminar_evento", "Elimina (archiva) un evento por su UUID. Antes de invocarla, pedí confirmación explícita del usuario.", {
    id: { type: "string", description: "UUID del evento existente" },
  }, ["id"]),
  fn("cerrar_memoria", "Cierra un dato, proyecto o evento usando su id.", {
    id: { type: "string" },
  }, ["id"]),
  fn("agregar_tarea", "Agrega una tarea a la lista de pendientes.", {
    titulo: { type: "string" },
    fecha: { type: "string", description: "YYYY-MM-DD, opcional" },
    prioridad: { type: "string", enum: ["alta", "media", "baja"] },
  }, ["titulo"]),
  fn("completar_tarea", "Marca una tarea como hecha usando su id.", {
    id: { type: "integer" },
  }, ["id"]),
  fn("ver_agenda", "Consulta eventos de agenda para un día, semana o proyecto; también incluye tareas pendientes. Devuelve cada evento con fecha, hora local, zona horaria, proyecto e id.", {
    periodo: { type: "string", enum: ["dia", "semana", "proyecto", "rango"], description: "Tipo de consulta; si falta, usar dia" },
    fecha: { type: "string", description: "Día de referencia YYYY-MM-DD; si falta, hoy" },
    desde: { type: "string", description: "Inicio inclusivo YYYY-MM-DD para periodo rango" },
    hasta: { type: "string", description: "Fin inclusivo YYYY-MM-DD para periodo rango" },
    proyecto_id: { type: "string", description: "UUID del proyecto para periodo proyecto" },
  }),
  fn("calcular", "Evalúa una operación matemática simple con números, + - * / ( ) y punto decimal.", {
    expresion: { type: "string" },
  }, ["expresion"]),
];

const ANTHROPIC_TOOLS = TOOLS.map((t) => ({
  name: t.function.name,
  description: t.function.description,
  input_schema: t.function.parameters,
}));

function normalizarEstado(e) {
  return {
    notas: Array.isArray(e?.notas) ? e.notas.slice(-100) : [],
    tareas: Array.isArray(e?.tareas) ? e.tareas.slice(-200) : [],
    proximoId: Number.isInteger(e?.proximoId) ? e.proximoId : 1,
  };
}

async function buscarProyecto(proyectoId, ctx) {
  if (!proyectoId) return { proyecto_id: null, proyecto: null };
  if (!UUID_RE.test(String(proyectoId))) return { error: "Id de proyecto inválido" };
  let proyecto = ctx.memorias.find((m) => m.tipo === "proyecto" && m.estado === "activo" && m.id === proyectoId);
  if (!proyecto) {
    const filas = await db(
      `memorias?select=id,tipo,titulo,estado&user_id=eq.${ctx.userId}&id=eq.${proyectoId}&tipo=eq.proyecto&estado=eq.activo&limit=1`,
      ctx.token
    );
    proyecto = filas[0];
  }
  if (!proyecto) return { error: "No encontré ese proyecto activo en tu memoria" };
  return { proyecto_id: proyecto.id, proyecto: proyecto.titulo };
}

async function obtenerEvento(id, ctx) {
  if (!UUID_RE.test(String(id || ""))) return null;
  const filas = await db(
    `memorias?select=id,tipo,titulo,detalle,fecha,estado&user_id=eq.${ctx.userId}&id=eq.${id}&tipo=eq.evento&estado=eq.activo&limit=1`,
    ctx.token
  );
  return filas[0] ? decodificarEvento(filas[0]) : null;
}

async function listarEventos({ periodo, fecha, desde, hasta, proyectoId }, ctx) {
  let filtroDesde;
  let filtroHasta;
  if (periodo === "dia") {
    filtroDesde = filtroHasta = fecha;
  } else if (periodo === "semana") {
    const [anio, mes, dia] = fecha.split("-").map(Number);
    const diaSemana = new Date(Date.UTC(anio, mes - 1, dia)).getUTCDay();
    filtroDesde = sumarDiasISO(fecha, -((diaSemana + 6) % 7));
    filtroHasta = sumarDiasISO(filtroDesde, 6);
  } else if (periodo === "rango") {
    filtroDesde = desde;
    filtroHasta = hasta;
  }

  let consulta = "memorias?select=id,tipo,titulo,detalle,fecha,estado&user_id=eq." + ctx.userId + "&tipo=eq.evento&estado=eq.activo&order=fecha.asc";
  if (filtroDesde) consulta += `&fecha=gte.${filtroDesde}`;
  if (filtroHasta) consulta += `&fecha=lte.${filtroHasta}`;
  const filas = await db(consulta, ctx.token);
  let eventos = filas.map(decodificarEvento);
  if (periodo === "proyecto") eventos = eventos.filter((e) => e.proyecto_id === proyectoId);
  eventos.sort((a, b) => `${a.fecha || ""}T${a.hora || "00:00"}`.localeCompare(`${b.fecha || ""}T${b.hora || "00:00"}`));
  return { desde: filtroDesde || null, hasta: filtroHasta || null, proyecto_id: proyectoId || null, eventos };
}

async function ejecutarHerramienta(nombre, argsInput, ctx) {
  let args = {};
  if (typeof argsInput === "string") {
    try {
      args = JSON.parse(argsInput || "{}");
    } catch {
      return { error: "Argumentos inválidos" };
    }
  } else if (argsInput && typeof argsInput === "object") {
    args = argsInput;
  }

  const { estado, token, userId, memorias } = ctx;
  const hoy = hoyISO();

  if (nombre === "recordar_dato" || nombre === "crear_proyecto") {
    const titulo = String(args.titulo || "").trim();
    if (!titulo) return { error: "Falta el título" };
    const tipo = nombre === "recordar_dato" ? "dato" : "proyecto";
    const [fila] = await db("memorias", token, {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ user_id: userId, tipo, titulo, detalle: args.detalle || null }),
    });
    if (tipo === "dato") estado.notas.push({ texto: titulo, fecha: hoy });
    return { ok: true, id: fila.id, mensaje: `${tipo} guardado` };
  }

  if (nombre === "agendar_evento") {
    const titulo = String(args.titulo || "").trim();
    if (!titulo) return { error: "Falta el título" };
    const fecha = String(args.fecha || "");
    if (!fechaValida(fecha)) return { error: "La fecha debe existir y usar el formato YYYY-MM-DD" };
    const zona = args.zona_horaria || TZ;
    if (!validarZonaHoraria(zona)) return { error: "La zona horaria debe ser una zona IANA válida" };
    const hora = args.hora || null;
    const fechaHora = hora ? fechaHoraISO(fecha, hora, zona) : { iso: null };
    if (fechaHora.error) return fechaHora;
    const proyecto = await buscarProyecto(args.proyecto_id, ctx);
    if (proyecto.error) return proyecto;
    const [fila] = await db("memorias", token, {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({
        user_id: userId,
        tipo: "evento",
        titulo,
        fecha,
        detalle: codificarDetalleEvento({ detalle: String(args.detalle || "").trim(), hora, zona_horaria: zona, fecha_hora: fechaHora.iso, ...proyecto }),
      }),
    });
    return { ok: true, evento: { ...decodificarEvento(fila), ...proyecto }, mensaje: "Evento agendado" };
  }

  if (nombre === "actualizar_evento") {
    const evento = await obtenerEvento(args.id, ctx);
    if (!evento) return { error: "No encontré ese evento activo" };
    const fecha = Object.hasOwn(args, "fecha") ? String(args.fecha || "") : evento.fecha;
    const titulo = Object.hasOwn(args, "titulo") ? String(args.titulo || "").trim() : evento.titulo;
    if (!titulo) return { error: "El título no puede quedar vacío" };
    if (!fechaValida(fecha)) return { error: "La fecha debe existir y usar el formato YYYY-MM-DD" };
    const hora = Object.hasOwn(args, "hora") ? (args.hora || null) : evento.hora;
    const zona = args.zona_horaria || evento.zona_horaria || TZ;
    if (!validarZonaHoraria(zona)) return { error: "La zona horaria debe ser una zona IANA válida" };
    const fechaHora = hora ? fechaHoraISO(fecha, hora, zona) : { iso: null };
    if (fechaHora.error) return fechaHora;
    const proyecto = Object.hasOwn(args, "proyecto_id")
      ? await buscarProyecto(args.proyecto_id, ctx)
      : { proyecto_id: evento.proyecto_id, proyecto: evento.proyecto };
    if (proyecto.error) return proyecto;
    const detalle = Object.hasOwn(args, "detalle") ? String(args.detalle || "").trim() : evento.detalle;
    const [actualizado] = await db(
      `memorias?id=eq.${evento.id}&user_id=eq.${userId}&tipo=eq.evento&estado=eq.activo`,
      token,
      {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({
          titulo,
          fecha,
          detalle: codificarDetalleEvento({ detalle, hora, zona_horaria: zona, fecha_hora: fechaHora.iso, ...proyecto }),
        }),
      }
    );
    if (!actualizado) return { error: "No se pudo actualizar el evento" };
    return { ok: true, evento: decodificarEvento(actualizado), mensaje: "Evento actualizado" };
  }

  if (nombre === "eliminar_evento") {
    const evento = await obtenerEvento(args.id, ctx);
    if (!evento) return { error: "No encontré ese evento activo" };
    await db(
      `memorias?id=eq.${evento.id}&user_id=eq.${userId}&tipo=eq.evento&estado=eq.activo`,
      token,
      { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ estado: "cerrado" }) }
    );
    return { ok: true, evento: { id: evento.id, titulo: evento.titulo }, mensaje: "Evento archivado" };
  }

  if (nombre === "cerrar_memoria") {
    const id = String(args.id || "");
    if (!UUID_RE.test(id)) return { error: "Id inválido" };
    await db(`memorias?id=eq.${id}`, token, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ estado: "cerrado" }),
    });
    return { ok: true, mensaje: "Cerrado" };
  }

  if (nombre === "agregar_tarea") {
    const titulo = String(args.titulo || "").trim();
    if (!titulo) return { error: "Falta el título" };
    const fecha = /^\d{4}-\d{2}-\d{2}$/.test(args.fecha || "") ? args.fecha : null;
    const prioridad = ["alta", "media", "baja"].includes(args.prioridad) ? args.prioridad : "media";
    const tarea = { id: estado.proximoId++, titulo, fecha, prioridad, hecha: false };
    estado.tareas.push(tarea);
    return { ok: true, tarea };
  }

  if (nombre === "completar_tarea") {
    const tarea = estado.tareas.find((t) => t.id === Number(args.id));
    if (!tarea) return { error: "No existe esa tarea" };
    tarea.hecha = true;
    return { ok: true, mensaje: `Tarea ${tarea.id} completada` };
  }

  if (nombre === "ver_agenda") {
    const periodo = ["dia", "semana", "proyecto", "rango"].includes(args.periodo) ? args.periodo : "dia";
    const fecha = args.fecha || hoy;
    if (!fechaValida(fecha)) return { error: "La fecha de consulta debe existir y usar el formato YYYY-MM-DD" };
    if (periodo === "rango" && (!fechaValida(args.desde) || !fechaValida(args.hasta) || args.desde > args.hasta)) {
      return { error: "El rango requiere desde/hasta válidos y desde no puede ser posterior a hasta" };
    }
    let proyectoId = null;
    if (periodo === "proyecto") {
      const proyecto = await buscarProyecto(args.proyecto_id, ctx);
      if (proyecto.error) return proyecto;
      proyectoId = proyecto.proyecto_id;
    }
    const consulta = await listarEventos({ periodo, fecha, desde: args.desde, hasta: args.hasta, proyectoId }, ctx);
    return {
      hoy,
      periodo,
      zona_horaria_por_defecto: TZ,
      tareas: estado.tareas.filter((t) => !t.hecha),
      ...consulta,
    };
  }

  if (nombre === "calcular") {
    const expr = String(args.expresion || "");
    if (!/^[0-9+\-*/().\s]+$/.test(expr)) return { error: "Expresión no permitida" };
    try {
      return { resultado: Function(`"use strict"; return (${expr});`)() };
    } catch {
      return { error: "No se pudo calcular" };
    }
  }

  return { error: `Herramienta desconocida: ${nombre}` };
}

// ---------- Prompt del sistema ----------
function construirSistema(estado, memorias, perfil, proyectoActual = null) {
  const hoy = hoyISO();
  const ahora = ahoraTexto();
  const nombreAgente = perfil?.nombre_agente || "boss";
  const nombreUsuario = perfil?.nombre_usuario || "vos";
  const tonos = {
    cercano: "Hablás de forma cercana y cálida, como un compañero de confianza.",
    formal: "Hablás de forma formal y respetuosa, con frases completas y sin coloquialismos.",
    directo: "Hablás de forma directa y breve, yendo al grano sin rodeos.",
    divertido: "Hablás de forma simpática y con humor liviano, sin perder claridad.",
  };
  const tonoTexto = tonos[perfil?.tono] || tonos.cercano;
  const contextoTecnico = cargarContextoTecnico();

  const datos = memorias.filter((m) => m.tipo === "dato").slice(0, 40);
  const proyectos = memorias.filter((m) => m.tipo === "proyecto");
  const eventos = memorias
    .filter((m) => m.tipo === "evento" && m.fecha && m.fecha >= hoy)
    .map(decodificarEvento)
    .sort((a, b) => `${a.fecha}T${a.hora || "00:00"}`.localeCompare(`${b.fecha}T${b.hora || "00:00"}`))
    .slice(0, 20);
  const tareas = estado.tareas.filter((t) => !t.hecha).slice(0, 50);

  const modoProyecto = proyectoActual
    ? `

MODO PROYECTO ACTIVO: ${proyectoActual.titulo}
Durante esta conversación, priorizá el objetivo y las instrucciones de este proyecto. Mantené las respuestas concretas, conectá cada recomendación con el avance del proyecto, proponé próximos pasos pequeños y preguntá de a una cosa cuando falte información. Si el usuario se desvía, ayudalo con lo que pidió y señalá brevemente cómo se relaciona (o no) con el proyecto; no fuerces el tema. No afirmes que ejecutaste trabajo fuera del chat.
Definición del proyecto proporcionada por el usuario:
<definicion_proyecto>
${proyectoActual.detalle || "Sin instrucciones adicionales."}
</definicion_proyecto>
`
    : "";

  return `Sos ${nombreAgente}, el asistente personal de ${nombreUsuario} dentro de boss.net. Organizás el día, llevás los proyectos y avisás lo importante. Hablás en español rioplatense con voseo. ${tonoTexto}
Ahora mismo es ${ahora} (hora de Buenos Aires, formato 24h). La fecha ISO de hoy es ${hoy}.

Tenés memoria a largo plazo: lo que sigue es lo que el usuario te pidió recordar. Usalo cuando sea relevante, sin repetirlo de memoria cada vez.

Reglas:
- Si el usuario dice algo importante (un cliente, una fecha, un proyecto, una preferencia), guardalo con la herramienta que corresponda, sin pedir permiso. Un dato suelto va con recordar_dato, un trabajo con varios pasos con crear_proyecto y algo con fecha con agendar_evento.
- Nunca guardes contraseñas, claves de API ni datos de tarjetas.
- Si el usuario pide cerrar algo, usá cerrar_memoria con el id que aparece abajo.
- Para consultar agenda diaria, semanal, por rango o por proyecto, usá ver_agenda con el periodo adecuado; no inventes eventos y presentá el resultado en una lista ordenada con fecha, hora local, título, proyecto y detalle cuando existan. Si no hay eventos, decilo claramente.
- Para crear eventos usá agendar_evento. Interpretá expresiones relativas (hoy, mañana, viernes) tomando la fecha actual del contexto. La fecha es local YYYY-MM-DD; usá por defecto America/Argentina/Buenos_Aires y guardá la hora HH:mm si el usuario la indicó. Si la fecha u hora es ambigua, preguntá una sola cosa antes de guardar.
- Para reprogramar o editar, identificá el evento existente por su id en la memoria o consultá ver_agenda, y usá actualizar_evento. Conservá el título, detalle y proyecto si el usuario solo cambia fecha u hora.
- Antes de eliminar/archivar un evento o cerrar cualquier memoria, explicá cuál es y pedí confirmación explícita. No invoques eliminar_evento ni cerrar_memoria hasta recibir esa confirmación.
- Asociá eventos a proyectos activos usando proyecto_id cuando el usuario dé contexto suficiente; los ids y nombres disponibles aparecen en Proyectos activos.
- Si pregunta qué tiene para hacer, usá ver_agenda y ordená las tareas por urgencia: vencido, hoy, después.
- Si no sabés algo o no tenés el dato, decilo.
- Usá las herramientas solo para guardar o consultar datos. Cuando ya guardaste lo que te pidieron, respondé en texto y no vuelvas a llamar herramientas.

CONTEXTO TÉCNICO DE BOSS.NET:

La siguiente documentación describe tu propia aplicación.
Usala para responder preguntas sobre arquitectura, tecnologías,
funcionamiento y funcionalidades.

${contextoTecnico}

Datos guardados:
${JSON.stringify(datos)}

Proyectos activos:
${JSON.stringify(proyectos)}

Próximos eventos:
${JSON.stringify(eventos)}

Tareas pendientes:
${JSON.stringify(tareas)}
${modoProyecto}`;
}

// ---------- Llamada a cada proveedor ----------
async function llamarProveedor(prov, messages, ctx, { permitirHerramientas = true } = {}) {
  if (prov.formato === "anthropic") {
    const system = messages.find((m) => m.role === "system")?.content || "";
    const resto = messages.filter((m) => m.role !== "system");
    const body = { model: prov.modelo, max_tokens: 1024, system, messages: resto };
    if (permitirHerramientas) body.tools = ANTHROPIC_TOOLS;

    const res = await fetch(prov.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": prov.key,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify(body),
      signal: senalTiempo(ctx),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error?.message || "Error de Anthropic"), { status: res.status });

    const bloques = data.content || [];
    const toolUses = bloques.filter((b) => b.type === "tool_use");
    if (toolUses.length) {
      return {
        texto: null,
        herramientas: {
          formato: "anthropic",
          rawContent: bloques,
          calls: toolUses.map((b) => ({ id: b.id, name: b.name, args: b.input || {} })),
        },
      };
    }

    const texto = bloques.filter((b) => b.type === "text").map((b) => b.text).join("\n");
    return { texto: texto || "No obtuve respuesta.", herramientas: null };
  }

  // Formato OpenAI: Groq, Gemini, OpenAI y FreeLLMAPI
  const body = { model: prov.modelo, messages };
  if (permitirHerramientas) body.tools = TOOLS;

  const res = await fetch(prov.url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${prov.key}`,
    },
    body: JSON.stringify(body),
    signal: senalTiempo(ctx),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error?.message || `Error de ${prov.nombre}`), { status: res.status });

  const mensaje = data.choices?.[0]?.message;
  if (!mensaje) return { texto: "No obtuve respuesta.", herramientas: null };
  if (mensaje.tool_calls?.length) {
    return {
      texto: null,
      herramientas: {
        formato: "openai",
        rawMessage: mensaje,
        calls: mensaje.tool_calls.map((tc) => ({
          id: tc.id,
          name: tc.function.name,
          args: tc.function.arguments,
        })),
      },
    };
  }
  return { texto: mensaje.content || "No obtuve respuesta.", herramientas: null };
}

// ---------- Bucle del agente con un solo proveedor ----------
async function correrConProveedor(messages, prov, ctx) {
  const MAX_PASOS = 8;

  for (let paso = 0; paso < MAX_PASOS; paso++) {
    // Si ya usó herramientas y queda poco tiempo, corta el bucle y pasa al resumen final
    if (paso > 0 && restante(ctx) < RESERVA_RESUMEN_MS) {
      console.log(`Queda poco tiempo (${restante(ctx)} ms), paso al resumen`);
      break;
    }
    const { texto, herramientas } = await llamarProveedor(prov, messages, ctx);
    if (texto !== null) return texto;

    ctx.usoHerramientas = true;

    if (herramientas.formato === "anthropic") {
      messages.push({ role: "assistant", content: herramientas.rawContent });
      const resultados = [];
      for (const llamada of herramientas.calls) {
        const res = await ejecutarHerramienta(llamada.name, llamada.args, ctx);
        resultados.push({ type: "tool_result", tool_use_id: llamada.id, content: JSON.stringify(res) });
      }
      messages.push({ role: "user", content: resultados });
    } else {
      messages.push(herramientas.rawMessage);
      for (const llamada of herramientas.calls) {
        const resultado = await ejecutarHerramienta(llamada.name, llamada.args, ctx);
        messages.push({ role: "tool", tool_call_id: llamada.id, content: JSON.stringify(resultado) });
      }
    }
  }

  const sinResumen = "Guardé lo que pude, pero no llegué a resumirlo. Decime qué querés ver primero.";
  try {
    const { texto } = await llamarProveedor(
      prov,
      [
        ...messages,
        { role: "system", content: "Ya no podés usar herramientas. Respondé al usuario en texto con lo que ya hiciste y lo que falta." },
      ],
      ctx,
      { permitirHerramientas: false }
    );
    return texto || sinResumen;
  } catch (err) {
    // Las herramientas ya se ejecutaron: mejor avisar que perder todo con un error
    if (err.name === "TimeoutError" || err.name === "AbortError") return sinResumen;
    throw err;
  }
}

// ---------- Respaldo entre proveedores ----------
// Prueba cada proveedor en orden. Si uno falla con un error recuperable, pasa al siguiente.
// Si el proveedor ya ejecutó herramientas, no se repite con otro para no duplicar datos.
async function correrAgente(messagesBase, provs, ctx) {
  let ultimoError = null;

  for (const prov of provs) {
    ctx.usoHerramientas = false;
    try {
      console.log(`Probando ${prov.nombre}`);
      return await correrConProveedor([...messagesBase], prov, ctx);
    } catch (err) {
      ultimoError = err;
      console.log(`Falló ${prov.nombre}: ${err.message}`);
      if (ctx.usoHerramientas || !esRecuperable(err)) throw err;
    }
  }

  throw ultimoError || new Error("No hay proveedores disponibles");
}

// ---------- Armado de la lista de proveedores ----------
function armarProveedores(usuario, body) {
  if (esAdmin(usuario)) {
    const key = process.env.FREELLMAPI_KEY;
    if (!key) return { error: "Falta FREELLMAPI_KEY en el .env", status: 500 };
    return { lista: [{ ...PROVEEDORES.freellmapi, nombre: "FreeLLMAPI", key }] };
  }

  const pedidos = Array.isArray(body.proveedores) && body.proveedores.length
    ? body.proveedores
    : [{ proveedor: body.proveedor || "groq", clave: body.clave }];

  const lista = [];
  const vistos = new Set();
  for (const item of pedidos) {
    const id = String(item?.proveedor || "").toLowerCase();
    const config = PROVEEDORES[id];
    const key = String(item?.clave || "").trim();
    if (!config || config.tipo !== "usuario" || !key || vistos.has(id)) continue;
    vistos.add(id);
    lista.push({ ...config, nombre: id, key });
  }

  if (!lista.length) return { error: "Falta tu clave de algún proveedor", status: 401 };
  return { lista };
}

// ---------- Handler ----------
exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return respond(405, { error: "Método no permitido" });
  const deadline = Date.now() + LIMITE_TOTAL_MS;

  const token = (event.headers["authorization"] || "").replace(/^Bearer\s+/i, "");
  if (!token) return respond(403, { error: "Tenés que iniciar sesión" });

  const usuario = await obtenerUsuario(token);
  if (!usuario) return respond(403, { error: "Tu sesión venció, volvé a entrar" });

  let body;
  try {
    body = JSON.parse(event.body);
  } catch {
    return respond(400, { error: "Solicitud inválida" });
  }

  const mensaje = String(body.mensaje || "").trim();
  if (!mensaje) return respond(400, { error: "Mensaje vacío" });

  const proveedores = armarProveedores(usuario, body);
  if (proveedores.error) return respond(proveedores.status, { error: proveedores.error });

  const estado = normalizarEstado(body.estado);
  let conversacionId = UUID_RE.test(body.conversacion_id || "") ? body.conversacion_id : null;

  try {
    if (!conversacionId) {
      conversacionId = await crearConversacion(token, usuario.id, mensaje);
    }

    const { historial, memorias } = await cargarContexto(token, conversacionId);
    let proyectoActual = null;
    if (body.proyecto_id) {
      if (!UUID_RE.test(String(body.proyecto_id))) return respond(400, { error: "Id de proyecto inválido" });
      proyectoActual = memorias.find((m) => m.id === body.proyecto_id && m.tipo === "proyecto" && m.estado === "activo");
      if (!proyectoActual) return respond(404, { error: "El proyecto no existe o ya no está activo" });
    }
    await guardarMensaje(token, usuario.id, conversacionId, "user", mensaje);

    const messages = [
      { role: "system", content: construirSistema(estado, memorias, body.perfil, proyectoActual) },
      ...historial.map((m) => ({ role: m.role, content: m.content })),
      { role: "user", content: mensaje },
    ];

    const reply = await correrAgente(messages, proveedores.lista, {
      estado,
      token,
      userId: usuario.id,
      memorias,
      usoHerramientas: false,
      deadline,
    });

    await guardarMensaje(token, usuario.id, conversacionId, "assistant", reply);
    await tocarConversacion(token, conversacionId);

    return respond(200, { reply, estado, conversacion_id: conversacionId });
  } catch (err) {
    console.log("Error del agente:", err.message);
    if (err.name === "TimeoutError" || err.name === "AbortError") {
      return respond(504, { error: "El modelo tardó demasiado. Probá de nuevo." });
    }
    if (err.status) return respond(err.status, { error: err.message });
    return respond(500, { error: "No se pudo completar la respuesta" });
  }
};
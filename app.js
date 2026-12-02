// ============================================================
// CONFIGURACIÓN
// ============================================================
const SUPABASE_URL = "https://wplaadbewlbyeafohfjm.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_mBAz_UDxEv1be_GImtSBvQ_q5DBgsA9";
const sb = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const REDIRECT = window.location.origin + "/jefe-global.html";

const $ = (id) => document.getElementById(id);

const TZ_BA = "America/Argentina/Buenos_Aires";
const hoyISO = () => new Intl.DateTimeFormat("sv-SE", { timeZone: TZ_BA }).format(new Date());

const AVATARES = ["🤖", "🧠", "🦊", "🐺", "🦉", "🐉", "🚀", "⚡"];
const TONOS = [
  { id: "cercano", texto: "Cercano" },
  { id: "formal", texto: "Formal" },
  { id: "directo", texto: "Directo" },
  { id: "divertido", texto: "Divertido" },
];
const GREETINGS = [
  "¡Hola! Qué bueno verte por acá. ¿Cómo estás?",
  "¡Buenas! Bienvenido a boss.net, ¿en qué andamos hoy?",
  "¡Hola, qué tal! Encantado de charlar con vos.",
  "¡Buen día! Contame, ¿qué necesitás?",
  "¡Hola! Me alegra que estés por acá. ¿Empezamos?",
];

// Admins: no pasan por la pantalla de claves (usan FreeLLMAPI en el servidor)
const ADMIN_EMAILS_FRONT = ["nicolas.resio.95@gmail.com"];

// ============================================================
// ESTADO GLOBAL
// ============================================================
let estado = JSON.parse(localStorage.getItem("boss_estado") || '{"notas":[],"tareas":[],"proximoId":1}') || {};
estado.notas ||= [];
estado.tareas ||= [];
estado.agentes ||= [];
estado.eventos ||= [];
estado.proximoId ||= 1;
let modo = "entrar";
let sesionActual = null;
let cuentaActual = "";
let perfil = null;
let avatarElegido = AVATARES[0];
let tonoElegido = "cercano";
let mosaicoActivo = null;
let conversacionActual = null;
let ultimoMensajeFueVoz = false;
let reconocimiento = null;
const historial = [];

// ============================================================
// UTILIDADES
// ============================================================
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function renderMarkdown(texto) {
  return DOMPurify.sanitize(marked.parse(texto));
}

function registrar(texto) {
  const log = JSON.parse(localStorage.getItem("boss_log") || "[]");
  const hora = new Date().toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" });
  log.push(`[${hora}] ${texto}`);
  localStorage.setItem("boss_log", JSON.stringify(log.slice(-50)));
}

function esMaestra(session) {
  const mail = (session?.user?.email || "").toLowerCase();
  return ADMIN_EMAILS_FRONT.includes(mail);
}

// ============================================================
// PROVEEDORES DE IA: lista fija, en orden de prioridad (Groq primero)
// ============================================================
const PROVEEDORES_UI = [
  {
    id: "groq",
    nombre: "Groq",
    gratis: true,
    prefijo: "gsk_",
    ayuda: 'Entrá a <a href="https://console.groq.com/keys" target="_blank" rel="noopener">console.groq.com/keys</a>, tocá <strong>Create API Key</strong> y copiala. Empieza con <code>gsk_</code>.',
  },
  {
    id: "gemini",
    nombre: "Gemini (Google)",
    gratis: true,
    prefijo: "",
    ayuda: 'Entrá a <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">aistudio.google.com/apikey</a>, tocá <strong>Create API key</strong> y copiala. Puede empezar con <code>AQ.</code> o <code>AIza</code>.',
  },
  {
    id: "openai",
    nombre: "OpenAI",
    gratis: false,
    prefijo: "sk-",
    ayuda: 'Entrá a <a href="https://platform.openai.com/api-keys" target="_blank" rel="noopener">platform.openai.com/api-keys</a>, tocá <strong>Create new secret key</strong> y copiala. Empieza con <code>sk-</code>. Necesita crédito cargado.',
  },
  {
    id: "anthropic",
    nombre: "Claude (Anthropic)",
    gratis: false,
    prefijo: "sk-ant-",
    ayuda: 'Entrá a <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener">console.anthropic.com</a>, tocá <strong>Create Key</strong> y copiala. Empieza con <code>sk-ant-</code>. Es de pago.',
  },
];

function claveDe(id) {
  return localStorage.getItem("boss_clave_" + id) || "";
}

// Un proveedor puede estar pausado (con clave guardada pero sin usar)
function proveedorApagado(id) {
  return localStorage.getItem("boss_off_" + id) === "1";
}

// Proveedores con clave y activados, en orden de prioridad
function proveedoresConClave() {
  return PROVEEDORES_UI
    .filter((p) => claveDe(p.id) && !proveedorApagado(p.id))
    .map((p) => p.id);
}

function sincronizarProveedores() {
  localStorage.setItem("boss_proveedores", JSON.stringify(proveedoresConClave()));
}

// Proveedor principal: el primero activo con clave
function proveedorActivo() {
  return proveedoresConClave()[0] || "groq";
}

function claveGroq() {
  return claveDe(proveedorActivo());
}

// ============================================================
// LOGIN
// ============================================================
const loginScreen = $("loginScreen");
const loginForm = $("loginForm");
const loginBtn = $("loginBtn");
const loginMsg = $("loginMsg");
const emailInput = $("email");
const passInput = $("password");
const recordarme = $("recordarme");
const filaExtra = $("filaExtra");

const mailGuardado = localStorage.getItem("boss_email");
if (mailGuardado) {
  emailInput.value = mailGuardado;
  recordarme.checked = true;
}

function setMsg(texto, ok = false) {
  loginMsg.textContent = texto;
  loginMsg.classList.toggle("ok", ok);
}

function traducirErrorAuth(msg = "") {
  if (msg.includes("Invalid login")) return "Mail o contraseña incorrectos.";
  if (msg.includes("already registered")) return "Ese mail ya tiene cuenta. Probá entrar.";
  if (msg.includes("Email not confirmed")) return "Confirmá tu mail antes de entrar (revisá tu bandeja o spam).";
  if (msg.includes("rate limit")) return "Hiciste muchos intentos. Esperá unos minutos.";
  if (msg.includes("Password")) return "La contraseña debe tener al menos 6 caracteres.";
  if (msg.includes("valid email")) return "Escribí un mail válido.";
  return "No se pudo completar la acción: " + msg;
}

function setModo(nuevo) {
  modo = nuevo;
  const crear = modo === "crear";
  $("tabEntrar").classList.toggle("activo", !crear);
  $("tabCrear").classList.toggle("activo", crear);
  $("lgTitulo").textContent = crear ? "Creá tu cuenta" : "Bienvenido de nuevo";
  $("lgSub").textContent = crear
    ? "Con tu mail y una contraseña alcanza."
    : "Entrá para ver tu agenda y tu agente.";
  loginBtn.textContent = crear ? "Crear cuenta" : "Entrar";
  filaExtra.classList.toggle("lg-oculto", crear);
  setMsg("");
}

$("tabEntrar").addEventListener("click", () => setModo("entrar"));
$("tabCrear").addEventListener("click", () => setModo("crear"));

$("verPass").addEventListener("click", (e) => {
  const oculta = passInput.type === "password";
  passInput.type = oculta ? "text" : "password";
  e.currentTarget.textContent = oculta ? "Ocultar" : "Ver";
});

loginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = emailInput.value.trim();
  const password = passInput.value;
  loginBtn.disabled = true;
  setMsg(modo === "crear" ? "Creando tu cuenta..." : "Entrando...");

  try {
    if (modo === "crear") {
      const { data, error } = await sb.auth.signUp({
        email,
        password,
        options: { emailRedirectTo: REDIRECT },
      });
      if (error) throw error;
      if (!data.session) {
        setModo("entrar");
        setMsg("Cuenta creada. Revisá tu mail para confirmarla y después entrá.", true);
      }
    } else {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
      if (recordarme.checked) localStorage.setItem("boss_email", email);
      else localStorage.removeItem("boss_email");
    }
  } catch (err) {
    setMsg(traducirErrorAuth(err.message));
  } finally {
    loginBtn.disabled = false;
  }
});

$("olvide").addEventListener("click", async () => {
  const email = emailInput.value.trim();
  if (!email) {
    setMsg("Escribí tu mail arriba y tocá de nuevo.");
    return;
  }
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: REDIRECT });
  if (error) setMsg(traducirErrorAuth(error.message));
  else setMsg("Te mandamos un enlace para cambiar la contraseña.", true);
});

$("cerrarSesion").addEventListener("click", async () => {
  await sb.auth.signOut();
});

// ============================================================
// CLAVES: una fila por proveedor. Se guarda al salir del campo.
// ============================================================
const keyScreen = $("keyScreen");
const keyMsg = $("keyMsg");
const listaProv = $("listaProveedores");
let clavesRenderizadas = false;

function renderFilaProveedor(p) {
  return `
    <div class="prov-row" data-prov="${p.id}">
      <div class="prov-head" data-toggle="${p.id}" role="button" tabindex="0" aria-expanded="false">
        <label class="prov-switch" title="Usar este proveedor">
          <input type="checkbox" data-switch="${p.id}">
          <span></span>
        </label>
        <span class="prov-nombre">${p.nombre}</span>
        <span class="prov-badge">${p.gratis ? "gratis" : "pago"}</span>
        <span class="prov-estado" data-estado="${p.id}"></span>
        <span class="prov-flecha" aria-hidden="true">▾</span>
      </div>
      <div class="prov-body oculto">
        <div class="prov-detalle">${p.ayuda}</div>
        <input type="password" autocomplete="off" spellcheck="false"
               data-input="${p.id}"
               placeholder="${p.prefijo ? "Empieza con " + p.prefijo : "Pegá tu clave"}">
      </div>
    </div>`;
}

// Actualiza estados, interruptores y placeholders sin borrar lo que se estaba escribiendo
function actualizarEstados() {
  PROVEEDORES_UI.forEach((p) => {
    const tiene = Boolean(claveDe(p.id));
    const apagado = proveedorApagado(p.id);
    const estadoEl = listaProv.querySelector(`[data-estado="${p.id}"]`);
    const sw = listaProv.querySelector(`[data-switch="${p.id}"]`);
    const input = listaProv.querySelector(`[data-input="${p.id}"]`);

    if (estadoEl) {
      estadoEl.textContent = !tiene ? "sin clave" : apagado ? "pausada" : "✓ cargada";
      estadoEl.classList.toggle("ok", tiene && !apagado);
    }
    if (sw) {
      sw.checked = tiene && !apagado;
      sw.disabled = !tiene;
    }
    if (input) {
      input.placeholder = tiene
        ? "Guardada. Pegá otra para reemplazar"
        : p.prefijo
          ? "Empieza con " + p.prefijo
          : "Pegá tu clave";
    }
  });
}

// Valida y guarda la clave de un proveedor. Devuelve false si hay un error.
function guardarProveedor(id) {
  const p = PROVEEDORES_UI.find((x) => x.id === id);
  const input = listaProv.querySelector(`[data-input="${id}"]`);
  const clave = (input?.value || "").trim();
  if (!input || !clave) return true; // no pegaste nada: se conserva lo que estaba

  if (clave.length < 20 || (p.prefijo && !clave.startsWith(p.prefijo))) {
    keyMsg.textContent = `La clave de ${p.nombre} no parece válida. Revisala y volvé a pegarla.`;
    return false; // el texto queda en el campo para corregirlo
  }

  localStorage.setItem("boss_clave_" + id, clave);
  localStorage.removeItem("boss_off_" + id); // al cargar una clave nueva, queda activa
  input.value = "";
  sincronizarProveedores();
  actualizarEstados();
  keyMsg.textContent = `${p.nombre} guardada ✓`;
  return true;
}

function mostrarClave(puedeCancelar = false) {
  $("cancelarClave").classList.toggle("oculto", !puedeCancelar);
  keyMsg.textContent = "";
  if (!clavesRenderizadas) {
    listaProv.innerHTML = PROVEEDORES_UI.map(renderFilaProveedor).join("");
    clavesRenderizadas = true;
  }
  actualizarEstados();
  keyScreen.classList.remove("oculto");
}

function ocultarClave() {
  keyScreen.classList.add("oculto");
}

// Abrir y cerrar cada fila
listaProv.addEventListener("click", (e) => {
  if (e.target.closest(".prov-switch")) return; // el interruptor tiene su propio evento
  const head = e.target.closest("[data-toggle]");
  if (!head) return;

  const row = head.closest(".prov-row");
  const body = row.querySelector(".prov-body");
  const abierto = !body.classList.toggle("oculto");
  head.setAttribute("aria-expanded", String(abierto));
  row.querySelector(".prov-flecha").textContent = abierto ? "▴" : "▾";
  if (abierto) row.querySelector("input[data-input]").focus();
});

listaProv.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.target.dataset.input) {
    e.preventDefault();
    guardarProveedor(e.target.dataset.input);
    return;
  }
  if (e.key === "Enter" && e.target.matches("[data-toggle]")) {
    e.preventDefault();
    e.target.click();
  }
});

// Guardar al salir del campo, y activar o pausar con el interruptor
listaProv.addEventListener("change", (e) => {
  const t = e.target;

  if (t.dataset.switch) {
    const id = t.dataset.switch;
    if (t.checked) localStorage.removeItem("boss_off_" + id);
    else localStorage.setItem("boss_off_" + id, "1");
    sincronizarProveedores();
    actualizarEstados();
    keyMsg.textContent = proveedoresConClave().length
      ? ""
      : "No hay ningún proveedor activo. Activá al menos uno.";
    return;
  }

  if (t.dataset.input) guardarProveedor(t.dataset.input);
});

$("guardarClave").addEventListener("click", () => {
  const resultados = PROVEEDORES_UI.map((p) => guardarProveedor(p.id));
  if (resultados.includes(false)) return;
  if (!proveedoresConClave().length) {
    keyMsg.textContent = "Cargá al menos una clave y dejá activado el proveedor.";
    return;
  }
  ocultarClave();
  revisarPantallas(sesionActual);
});

$("cancelarClave").addEventListener("click", ocultarClave);

$("cambiarClave").addEventListener("click", () => {
  $("sidebar").classList.remove("abierto");
  $("velo").classList.add("oculto");
  mostrarClave(true);
});

// ============================================================
// CUENTAS
// ============================================================
const btnCuenta = $("btnCuenta");
const menuCuenta = $("menuCuenta");

function cuentasGuardadas() {
  return JSON.parse(localStorage.getItem("boss_cuentas") || "[]");
}

function guardarCuenta(mail) {
  const lista = cuentasGuardadas();
  if (!lista.includes(mail)) {
    lista.push(mail);
    localStorage.setItem("boss_cuentas", JSON.stringify(lista));
  }
}

function renderMenuCuenta() {
  const filas = cuentasGuardadas().map(
    (m) => `<li class="${m === cuentaActual ? "actual" : ""}">
      <button type="button" data-cambiar="${escapeHtml(m)}">${m === cuentaActual ? "✓ " : ""}${escapeHtml(m)}</button>
    </li>`
  );
  filas.push(`<li class="sep"></li>`);
  filas.push(`<li><button type="button" id="agregarCuenta">+ Agregar cuenta</button></li>`);
  menuCuenta.innerHTML = filas.join("");
}

function mostrarCuentaBasica() {
  $("cuentaMail").textContent = cuentaActual || "Sin sesión";
  $("cuentaAvatar").textContent = cuentaActual ? cuentaActual[0].toUpperCase() : "?";
}

function renderCuenta(session) {
  cuentaActual = session?.user?.email || "";
  if (cuentaActual) guardarCuenta(cuentaActual);
  menuCuenta.classList.add("oculto");
  renderMenuCuenta();
  if (!perfil) mostrarCuentaBasica();
}

async function irALogin(mail) {
  await sb.auth.signOut();
  emailInput.value = mail;
  passInput.value = "";
  setModo("entrar");
  loginScreen.classList.remove("oculto");
  setMsg(mail ? "Entrá con la contraseña de esta cuenta." : "Ingresá los datos de la nueva cuenta.");
}

btnCuenta.addEventListener("click", (e) => {
  e.stopPropagation();
  menuCuenta.classList.toggle("oculto");
});

menuCuenta.addEventListener("click", async (e) => {
  const cambiar = e.target.closest("[data-cambiar]");
  if (cambiar) {
    menuCuenta.classList.add("oculto");
    if (cambiar.dataset.cambiar !== cuentaActual) await irALogin(cambiar.dataset.cambiar);
    return;
  }
  if (e.target.closest("#agregarCuenta")) {
    menuCuenta.classList.add("oculto");
    await irALogin("");
  }
});

document.addEventListener("click", (e) => {
  if (!e.target.closest(".cuenta-wrap")) menuCuenta.classList.add("oculto");
});

// ============================================================
// PERFIL: nombre, avatar, agente y tono
// ============================================================
const perfilScreen = $("perfilScreen");

function renderOpcionesPerfil() {
  $("avatarGrid").innerHTML = AVATARES.map(
    (a) => `<button type="button" class="avatar-op ${a === avatarElegido ? "elegido" : ""}" data-avatar="${a}">${a}</button>`
  ).join("");
  $("tonoGrid").innerHTML = TONOS.map(
    (t) => `<button type="button" class="tono-op ${t.id === tonoElegido ? "elegido" : ""}" data-tono="${t.id}">${t.texto}</button>`
  ).join("");
}

function abrirFormPerfil(existente = null) {
  avatarElegido = existente?.avatar || AVATARES[0];
  tonoElegido = existente?.tono || "cercano";
  $("perfilNombre").value = existente?.nombre_usuario || "";
  $("perfilAgente").value = existente?.nombre_agente || "";
  $("perfilMsg").textContent = "";
  $("guardarPerfil").textContent = existente ? "Guardar cambios" : "Guardar y empezar";
  renderOpcionesPerfil();
  perfilScreen.classList.remove("oculto");
}

async function cargarPerfil() {
  const { data, error } = await sb.from("perfiles").select("*").maybeSingle();
  if (error) {
    console.error("No se pudo leer el perfil:", error);
    return null;
  }
  return data;
}

function pintarPerfil(p) {
  perfil = p;
  $("cuentaAvatar").textContent = p.avatar || "?";
  $("cuentaMail").textContent = p.nombre_usuario || cuentaActual || "Sin sesión";
}

$("avatarGrid").addEventListener("click", (e) => {
  const b = e.target.closest("[data-avatar]");
  if (!b) return;
  avatarElegido = b.dataset.avatar;
  renderOpcionesPerfil();
});

$("tonoGrid").addEventListener("click", (e) => {
  const b = e.target.closest("[data-tono]");
  if (!b) return;
  tonoElegido = b.dataset.tono;
  renderOpcionesPerfil();
});

$("guardarPerfil").addEventListener("click", async () => {
  const nombre = $("perfilNombre").value.trim();
  const agente = $("perfilAgente").value.trim() || "boss";
  if (!nombre) {
    $("perfilMsg").textContent = "Escribí tu nombre para continuar.";
    return;
  }

  const btn = $("guardarPerfil");
  btn.disabled = true;

  const { data, error } = await sb
    .from("perfiles")
    .upsert(
      { nombre_usuario: nombre, avatar: avatarElegido, nombre_agente: agente, tono: tonoElegido },
      { onConflict: "user_id" }
    )
    .select()
    .single();

  btn.disabled = false;
  if (error) {
    $("perfilMsg").textContent = "No se pudo guardar el perfil: " + error.message;
    return;
  }
  pintarPerfil(data);
  perfilScreen.classList.add("oculto");
});

$("btnPersonalizar").addEventListener("click", async () => {
  $("sidebar").classList.remove("abierto");
  const existente = await cargarPerfil();
  if (existente) pintarPerfil(existente);
  abrirFormPerfil(existente);
});

// ============================================================
// ORDEN DE PANTALLAS: login → claves → perfil
// ============================================================
async function revisarPantallas(session) {
  sesionActual = session;

  if (!session) {
    loginScreen.classList.remove("oculto");
    keyScreen.classList.add("oculto");
    perfilScreen.classList.add("oculto");
    return;
  }

  loginScreen.classList.add("oculto");
  setMsg("");

  // El admin no necesita claves: usa FreeLLMAPI desde el servidor
  if (!esMaestra(session) && proveedoresConClave().length === 0) {
    mostrarClave(false);
    perfilScreen.classList.add("oculto");
    return;
  }
  ocultarClave();

  const existente = await cargarPerfil();
  if (existente) {
    pintarPerfil(existente);
    perfilScreen.classList.add("oculto");
  } else {
    abrirFormPerfil(null);
  }
}

// ============================================================
// TAREAS Y AVISOS
// ============================================================
function guardarEstado() {
  localStorage.setItem("boss_estado", JSON.stringify(estado));
}

function itemTarea(t) {
  const hoy = hoyISO();
  const clase = t.fecha && t.fecha < hoy ? "tarea vencida" : "tarea";
  const fecha = t.fecha ? `<small>${t.fecha}</small>` : "";
  return `<li class="${clase}" data-id="${t.id}"><span class="tchk"></span><span class="ttxt">${escapeHtml(t.titulo)}</span>${fecha}</li>`;
}

function renderAvisos() {
  const hoy = hoyISO();
  const pendientes = estado.tareas
    .filter((t) => !t.hecha)
    .sort((a, b) => (a.fecha || "9999").localeCompare(b.fecha || "9999"));

  const urgentes = pendientes.filter((t) => t.fecha && t.fecha <= hoy);
  $("avisos").innerHTML = urgentes.length
    ? `<div class="box"><strong>Avisos:</strong><ul>${urgentes
        .map((t) => `<li>${escapeHtml(t.titulo)} · ${t.fecha} ${t.fecha < hoy ? "(vencida)" : "(hoy)"}</li>`)
        .join("")}</ul></div>`
    : "";

  $("listaTareasWork").innerHTML = pendientes.length
    ? pendientes.map(itemTarea).join("")
    : `<li class="vacio">Sin tareas pendientes</li>`;

  refrescarDetalle();
}

function marcarHecha(e) {
  const li = e.target.closest("li[data-id]");
  if (!li) return;
  const tarea = estado.tareas.find((t) => t.id === Number(li.dataset.id));
  if (tarea) {
    tarea.hecha = true;
    guardarEstado();
    renderAvisos();
  }
}

$("listaTareasWork").addEventListener("click", marcarHecha);

// ============================================================
// PANEL DERECHO: ESPACIOS DE TRABAJO
// ============================================================
const mosaicos = {
  vista: {
    titulo: "Vista previa del proyecto",
    html: () => {
      const pend = estado.tareas.filter((t) => !t.hecha).length;
      const hechas = estado.tareas.filter((t) => t.hecha).length;
      const proveedores = esMaestra(sesionActual)
        ? "FreeLLMAPI (maestro)"
        : proveedoresConClave().join(", ") || "ninguno";
      return `<ul class="sb-lista">
        <li>Tareas pendientes: <strong>${pend}</strong></li>
        <li>Tareas hechas: <strong>${hechas}</strong></li>
        <li>Notas guardadas: <strong>${estado.notas.length}</strong></li>
        <li>Proveedores activos: <strong>${escapeHtml(proveedores)}</strong></li>
      </ul>`;
    },
  },
  terminal: {
    titulo: "Terminal",
    html: () => {
      const log = JSON.parse(localStorage.getItem("boss_log") || "[]");
      return `<p class="nota">Registro de actividad. Acá no se ejecutan comandos.</p>
        <pre class="log">${log.length ? escapeHtml(log.slice(-20).join("\n")) : "Sin actividad todavía."}</pre>`;
    },
  },
  tareas: {
    titulo: "Panel de tareas pendientes",
    html: () => {
      const pend = estado.tareas
        .filter((t) => !t.hecha)
        .sort((a, b) => (a.fecha || "9999").localeCompare(b.fecha || "9999"));
      return pend.length
        ? `<ul class="sb-lista">${pend.map(itemTarea).join("")}</ul>`
        : `<p class="vacio">Sin tareas pendientes</p>`;
    },
  },
  calendario: {
    titulo: "Calendario",
    html: () => {
      const pend = estado.tareas.filter((t) => !t.hecha);
      if (!pend.length) return `<p class="vacio">No hay tareas agendadas.</p>`;
      const grupos = {};
      pend.forEach((t) => {
        const k = t.fecha || "Sin fecha";
        if (!grupos[k]) grupos[k] = [];
        grupos[k].push(t);
      });
      return Object.keys(grupos)
        .sort((a, b) => (a === "Sin fecha" ? 1 : b === "Sin fecha" ? -1 : a.localeCompare(b)))
        .map((k) => `<h4 class="dia">${k}</h4><ul class="sb-lista">${grupos[k].map(itemTarea).join("")}</ul>`)
        .join("");
    },
  },
  incidencias: {
    titulo: "Resumen de incidencias",
    html: () => {
      const hoy = hoyISO();
      const pend = estado.tareas.filter((t) => !t.hecha);
      return `<ul class="sb-lista">
        <li>Vencidas: <strong class="rojo">${pend.filter((t) => t.fecha && t.fecha < hoy).length}</strong></li>
        <li>Para hoy: <strong>${pend.filter((t) => t.fecha === hoy).length}</strong></li>
        <li>Prioridad alta: <strong>${pend.filter((t) => t.prioridad === "alta").length}</strong></li>
        <li>Sin fecha: <strong>${pend.filter((t) => !t.fecha).length}</strong></li>
      </ul>`;
    },
  },
};

function abrirMosaico(id) {
  mosaicoActivo = id;
  refrescarDetalle();
  $("detalle").classList.remove("oculto");
}

function cerrarDetalle() {
  mosaicoActivo = null;
  $("detalle").classList.add("oculto");
}

function refrescarDetalle() {
  if (!mosaicoActivo) return;
  const m = mosaicos[mosaicoActivo];
  $("detalleTitulo").textContent = m.titulo;
  $("detalleBody").innerHTML = m.html();
}

function cambiarArea(area) {
  document.querySelectorAll(".ptab[data-area]").forEach((btn) => {
    const activa = btn.dataset.area === area;
    btn.classList.toggle("activo", activa);
    btn.setAttribute("aria-current", activa ? "page" : "false");
  });
  document.querySelectorAll(".panel-area").forEach((seccion) => {
    seccion.classList.toggle("oculto", seccion.id !== `area${area[0].toUpperCase()}${area.slice(1)}`);
  });
  cerrarDetalle();
  if (area === "agents") renderAgentes();
  if (area === "agenda") renderAgenda();
}

document.querySelectorAll(".ptab").forEach((btn) => {
  btn.addEventListener("click", () => {
    if (btn.dataset.area) cambiarArea(btn.dataset.area);
  });
});

document.querySelectorAll(".mosaico").forEach((btn) => {
  btn.addEventListener("click", () => abrirMosaico(btn.dataset.mosaico));
});

$("detalleCerrar").addEventListener("click", cerrarDetalle);

$("detalleBody").addEventListener("click", (e) => {
  const btnCerrar = e.target.closest("#cerrarProyecto");
  if (btnCerrar) {
    cerrarProyecto(btnCerrar.dataset.id);
    return;
  }
  marcarHecha(e);
});

// Agents y Agenda usan el mismo estado local ya empleado por Work. No se
// conectan servicios inexistentes: solo guardan los datos que el usuario crea.
function formAgente(agente = {}) {
  return `<form id="formAgente" class="entity-form">
    <input type="hidden" name="id" value="${escapeHtml(agente.id || "")}">
    <label>Nombre<input name="nombre" maxlength="50" required value="${escapeHtml(agente.nombre || "")}" placeholder="Ej. Asistente comercial"></label>
    <label>Rol<input name="rol" maxlength="70" required value="${escapeHtml(agente.rol || "")}" placeholder="Ej. Investigación y seguimiento"></label>
    <label>Instrucciones<textarea name="instrucciones" rows="3" maxlength="500" placeholder="Qué debe hacer y cómo debe responder">${escapeHtml(agente.instrucciones || "")}</textarea></label>
    <div class="form-actions"><button type="submit">Guardar agente</button><button type="button" class="form-cancel" data-cancelar="agentForm">Cancelar</button></div>
  </form>`;
}

function renderAgentes() {
  const contenedor = $("listaAgentes");
  contenedor.innerHTML = estado.agentes.length ? estado.agentes.map((a) => `<article class="entity-card">
    <div class="entity-card-head"><span class="entity-icon">✦</span><div><h3>${escapeHtml(a.nombre)}</h3><p>${escapeHtml(a.rol)}</p></div></div>
    ${a.instrucciones ? `<p class="entity-description">${escapeHtml(a.instrucciones)}</p>` : ""}
    <div class="entity-card-actions"><button type="button" class="text-action" data-editar-agente="${escapeHtml(a.id)}">Configurar</button><button type="button" class="text-action danger-action" data-borrar-agente="${escapeHtml(a.id)}">Eliminar</button></div>
  </article>`).join("") : `<div class="empty-state"><span>✦</span><h3>Sin agentes todavía</h3><p>Creá el primer agente para definir su rol e instrucciones.</p></div>`;
}

function formEvento(evento = {}) {
  return `<form id="formEvento" class="entity-form">
    <input type="hidden" name="id" value="${escapeHtml(evento.id || "")}">
    <label>Título<input name="titulo" maxlength="80" required value="${escapeHtml(evento.titulo || "")}" placeholder="Ej. Reunión de proyecto"></label>
    <div class="form-row"><label>Fecha<input name="fecha" type="date" required value="${escapeHtml(evento.fecha || hoyISO())}"></label><label>Hora<input name="hora" type="time" value="${escapeHtml(evento.hora || "")}"></label></div>
    <label>Tipo<select name="tipo"><option value="evento" ${evento.tipo === "evento" ? "selected" : ""}>Evento</option><option value="compromiso" ${evento.tipo === "compromiso" ? "selected" : ""}>Compromiso</option><option value="recordatorio" ${evento.tipo === "recordatorio" ? "selected" : ""}>Recordatorio</option></select></label>
    <label>Notas<textarea name="notas" rows="2" maxlength="300" placeholder="Detalles opcionales">${escapeHtml(evento.notas || "")}</textarea></label>
    <div class="form-actions"><button type="submit">Guardar evento</button><button type="button" class="form-cancel" data-cancelar="eventForm">Cancelar</button></div>
  </form>`;
}

function renderAgenda() {
  const contenedor = $("listaAgenda");
  const eventos = [...estado.eventos].sort((a, b) => `${a.fecha}${a.hora || ""}`.localeCompare(`${b.fecha}${b.hora || ""}`));
  contenedor.innerHTML = eventos.length ? eventos.map((e) => `<article class="entity-card agenda-card">
    <div class="date-chip"><strong>${escapeHtml(e.fecha.slice(8, 10))}</strong><span>${new Date(`${e.fecha}T12:00:00`).toLocaleDateString("es-AR", { month: "short" }).replace(".", "")}</span></div>
    <div class="agenda-info"><span class="entity-meta">${escapeHtml(e.tipo)}${e.hora ? ` · ${escapeHtml(e.hora)}` : ""}</span><h3>${escapeHtml(e.titulo)}</h3>${e.notas ? `<p>${escapeHtml(e.notas)}</p>` : ""}<div class="entity-card-actions"><button type="button" class="text-action" data-editar-evento="${escapeHtml(e.id)}">Editar</button><button type="button" class="text-action danger-action" data-borrar-evento="${escapeHtml(e.id)}">Eliminar</button></div></div>
  </article>`).join("") : `<div class="empty-state"><span>□</span><h3>Agenda despejada</h3><p>Agregá eventos, compromisos o recordatorios para organizarlos acá.</p></div>`;
}

function mostrarFormulario(id, html) {
  const destino = $(id);
  destino.innerHTML = html;
  destino.classList.remove("oculto");
  destino.querySelector("input:not([type=hidden])")?.focus();
}

$("btnNuevoAgente").addEventListener("click", () => mostrarFormulario("agentForm", formAgente()));
$("btnNuevoEvento").addEventListener("click", () => mostrarFormulario("eventForm", formEvento()));

$("agentForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const datos = Object.fromEntries(new FormData(e.currentTarget));
  const agente = { id: datos.id || String(Date.now()), nombre: datos.nombre.trim(), rol: datos.rol.trim(), instrucciones: datos.instrucciones.trim() };
  const indice = estado.agentes.findIndex((a) => a.id === agente.id);
  if (indice >= 0) estado.agentes[indice] = agente; else estado.agentes.push(agente);
  guardarEstado(); e.currentTarget.parentElement.classList.add("oculto"); renderAgentes();
});

$("eventForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const datos = Object.fromEntries(new FormData(e.currentTarget));
  const evento = { id: datos.id || String(Date.now()), titulo: datos.titulo.trim(), fecha: datos.fecha, hora: datos.hora, tipo: datos.tipo, notas: datos.notas.trim() };
  const indice = estado.eventos.findIndex((item) => item.id === evento.id);
  if (indice >= 0) estado.eventos[indice] = evento; else estado.eventos.push(evento);
  guardarEstado(); e.currentTarget.parentElement.classList.add("oculto"); renderAgenda();
});

$("panel").addEventListener("click", (e) => {
  const cancelar = e.target.closest("[data-cancelar]");
  if (cancelar) $(cancelar.dataset.cancelar).classList.add("oculto");
  const editarAgente = e.target.closest("[data-editar-agente]");
  if (editarAgente) mostrarFormulario("agentForm", formAgente(estado.agentes.find((a) => a.id === editarAgente.dataset.editarAgente)));
  const borrarAgente = e.target.closest("[data-borrar-agente]");
  if (borrarAgente) { estado.agentes = estado.agentes.filter((a) => a.id !== borrarAgente.dataset.borrarAgente); guardarEstado(); renderAgentes(); }
  const editarEvento = e.target.closest("[data-editar-evento]");
  if (editarEvento) mostrarFormulario("eventForm", formEvento(estado.eventos.find((item) => item.id === editarEvento.dataset.editarEvento)));
  const borrarEvento = e.target.closest("[data-borrar-evento]");
  if (borrarEvento) { estado.eventos = estado.eventos.filter((item) => item.id !== borrarEvento.dataset.borrarEvento); guardarEstado(); renderAgenda(); }
});

// ============================================================
// CHAT
// ============================================================
const chat = $("chat");
const messagesBox = $("messages");
const form = $("form");
const input = $("input");
const sendBtn = $("send");

function mostrarSaludo() {
  const texto = GREETINGS[Math.floor(Math.random() * GREETINGS.length)];
  chat.innerHTML = `<div class="empty" id="empty"><h2>${escapeHtml(texto)}</h2></div>`;
}

function quitarSaludo() {
  const saludo = document.getElementById("empty");
  if (saludo) saludo.remove();
}

function addMessage(texto, type) {
  quitarSaludo();
  const div = document.createElement("div");
  div.className = `msg ${type}`;
  div.textContent = texto;
  chat.appendChild(div);
  messagesBox.scrollTop = messagesBox.scrollHeight;
  return div;
}

function addBot(texto) {
  const div = addMessage("", "bot");
  div.innerHTML = renderMarkdown(texto);
  return div;
}

function addTyping() {
  quitarSaludo();
  const div = document.createElement("div");
  div.className = "msg bot typing";
  div.innerHTML = "<span></span><span></span><span></span>";
  chat.appendChild(div);
  messagesBox.scrollTop = messagesBox.scrollHeight;
  return div;
}

function mensajeDeError(err) {
  const prov = proveedorActivo();
  if (err.status === 401) return `Tu clave de ${prov} no es válida o venció. Revisala o pegá otra.`;
  if (err.status === 403) return "Tu sesión venció. Volvé a entrar.";
  if (err.status === 429) return `Se agotó tu cuota en ${prov}. Esperá unos minutos o cargá otra clave.`;
  if (err.status === 404) return "El modelo no está disponible. Revisá el nombre del modelo en chat.js.";
  if (err.status === 504) return "El modelo tardó demasiado. Tocá Enviar de nuevo.";
  if (err.status >= 500) return "El servidor tuvo un problema. Intentá de nuevo en unos segundos.";
  if (!err.status) return "No hay conexión con el servidor. Revisá tu internet y probá de nuevo.";
  return "No pude responder: " + err.message;
}

function marcarChatActivo() {
  document.querySelectorAll(".chat-item[data-id]").forEach((li) => {
    li.classList.toggle("activo", li.dataset.id === conversacionActual);
  });
}

async function listarChats() {
  const lista = $("listaChats");
  const { data, error } = await sb
    .from("conversations")
    .select("id,titulo,updated_at")
    .order("updated_at", { ascending: false })
    .limit(50);

  if (error) {
    lista.innerHTML = `<li class="vacio">No se pudieron cargar los chats</li>`;
    return;
  }
  if (!data.length) {
    lista.innerHTML = `<li class="vacio">Todavía no hay chats</li>`;
    return;
  }

  lista.innerHTML = data
    .map(
      (c) => `<li class="chat-item" data-id="${c.id}">
        <span class="chat-titulo">${escapeHtml(c.titulo)}</span>
        <button type="button" class="chat-borrar" data-borrar="${c.id}" title="Borrar chat">×</button>
      </li>`
    )
    .join("");
  marcarChatActivo();
}

async function cargarChat(id) {
  const { data, error } = await sb
    .from("messages")
    .select("role,content")
    .eq("conversation_id", id)
    .order("created_at", { ascending: true });

  if (error) {
    addMessage("No pude cargar ese chat.", "error");
    return;
  }

  conversacionActual = id;
  chat.innerHTML = "";
  historial.length = 0;

  data.forEach((m) => {
    if (m.role === "user") {
      addMessage(m.content, "user");
      historial.push({ role: "user", text: m.content });
    } else {
      addBot(m.content);
      historial.push({ role: "model", text: m.content });
    }
  });

  marcarChatActivo();
  messagesBox.scrollTop = messagesBox.scrollHeight;
}

async function borrarChat(id) {
  if (!confirm("¿Borrar este chat? Se pierden sus mensajes, pero no los datos que el agente guardó.")) return;

  const { error } = await sb.from("conversations").delete().eq("id", id);
  if (error) {
    alert("No se pudo borrar: " + error.message);
    return;
  }

  if (conversacionActual === id) nuevoChat();
  await listarChats();
}

function nuevoChat() {
  conversacionActual = null;
  historial.length = 0;
  mostrarSaludo();
  marcarChatActivo();
  $("sidebar").classList.remove("abierto");
  input.focus();
}

$("listaChats").addEventListener("click", async (e) => {
  const borrar = e.target.closest("[data-borrar]");
  if (borrar) {
    await borrarChat(borrar.dataset.borrar);
    return;
  }
  const item = e.target.closest(".chat-item[data-id]");
  if (item) {
    await cargarChat(item.dataset.id);
    $("sidebar").classList.remove("abierto");
  }
});

// ---------- Envío de mensajes ----------
async function sendMessage(texto) {
  addMessage(texto, "user");
  historial.push({ role: "user", text: texto });
  registrar("Mensaje: " + texto.slice(0, 60));

  const typing = addTyping();
  sendBtn.disabled = true;

  try {
    const { data } = await sb.auth.getSession();
    const token = data.session?.access_token || "";

    const res = await fetch("/.netlify/functions/chat", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        mensaje: texto,
        estado,
        conversacion_id: conversacionActual,
        proveedor: proveedorActivo(),
        clave: claveGroq(),
        // Lista de proveedores activos en orden de prioridad: si uno falla, el servidor prueba el siguiente
        proveedores: proveedoresConClave().map((id) => ({ proveedor: id, clave: claveDe(id) })),
        perfil: perfil
          ? {
              nombre_usuario: perfil.nombre_usuario,
              nombre_agente: perfil.nombre_agente,
              tono: perfil.tono,
            }
          : null,
      }),
    });

    const json = await res.json().catch(() => ({}));
    typing.remove();

    if (!res.ok) {
      throw Object.assign(new Error(json.error || "Error al consultar la IA"), { status: res.status });
    }

    addBot(json.reply);
    if (ultimoMensajeFueVoz) hablar(json.reply);
    ultimoMensajeFueVoz = false;
    historial.push({ role: "model", text: json.reply });

    if (json.estado) {
      // El servicio de chat solo administra notas y tareas. Conservamos las
      // configuraciones locales de Agents y Agenda al sincronizar esa respuesta.
      const agentes = estado.agentes || [];
      const eventos = estado.eventos || [];
      estado = json.estado;
      estado.agentes = agentes;
      estado.eventos = eventos;
      guardarEstado();
      renderAvisos();
    }

    conversacionActual = json.conversacion_id;
    await listarChats();
    await refrescarProyectos();
  } catch (err) {
    typing.remove();
    historial.pop();
    const msg = mensajeDeError(err);
    addMessage(msg, "error");
    registrar("Error: " + msg);

    if (err.status === 401 && !esMaestra(sesionActual)) {
      localStorage.removeItem("boss_clave_" + proveedorActivo());
      sincronizarProveedores();
      mostrarClave(true);
    }
    if (err.status === 403) await sb.auth.signOut();
    console.error(err);
  } finally {
    sendBtn.disabled = false;
    input.focus();
  }
}

form.addEventListener("submit", (e) => {
  e.preventDefault();
  if (!esMaestra(sesionActual) && proveedoresConClave().length === 0) {
    mostrarClave(false);
    return;
  }
  const texto = input.value.trim();
  if (!texto) return;
  input.value = "";
  input.style.height = "auto";
  sendMessage(texto);
});

input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    form.requestSubmit();
  }
});

input.addEventListener("input", () => {
  input.style.height = "auto";
  input.style.height = Math.min(input.scrollHeight, 160) + "px";
});

$("btnNuevo").addEventListener("click", nuevoChat);

// ============================================================
// PROYECTOS
// ============================================================
async function cargarProyectos() {
  const { data, error } = await sb
    .from("memorias")
    .select("id,titulo,detalle,created_at")
    .eq("tipo", "proyecto")
    .eq("estado", "activo")
    .order("created_at", { ascending: false });

  if (error) {
    console.error("No se pudieron cargar los proyectos:", error);
    return null;
  }
  return data;
}

function renderProyectos(lista) {
  const ul = $("listaProyectos");
  if (lista === null) {
    ul.innerHTML = `<li class="vacio">No se pudieron cargar los proyectos</li>`;
    return;
  }
  if (!lista.length) {
    ul.innerHTML = `<li class="vacio">Todavía no hay proyectos</li>`;
    return;
  }
  ul.innerHTML = lista
    .map(
      (p) => `<li class="chat-item" data-proyecto="${p.id}">
        <span class="chat-titulo">${escapeHtml(p.titulo)}</span>
        <button type="button" class="chat-borrar" data-borrar-proyecto="${p.id}" title="Borrar proyecto">×</button>
      </li>`
    )
    .join("");
}

async function refrescarProyectos() {
  renderProyectos(await cargarProyectos());
}

async function mostrarDetalleProyecto(id) {
  const { data, error } = await sb
    .from("memorias")
    .select("id,titulo,detalle,created_at")
    .eq("id", id)
    .single();

  if (error) {
    alert("No se pudo cargar el proyecto: " + error.message);
    return;
  }

  mosaicoActivo = null;
  $("detalleTitulo").textContent = data.titulo;
  $("detalleBody").innerHTML = `
    <p class="nota">${escapeHtml(data.detalle || "Sin descripción")}</p>
    <p class="nota">Creado: ${new Date(data.created_at).toLocaleDateString("es-AR")}</p>
    <button type="button" id="cerrarProyecto" data-id="${data.id}">Marcar como cerrado</button>
  `;
  $("detalle").classList.remove("oculto");
}

async function cerrarProyecto(id) {
  if (!confirm("¿Cerrar este proyecto? Deja de aparecer en la lista.")) return;

  const { error } = await sb.from("memorias").update({ estado: "cerrado" }).eq("id", id);
  if (error) {
    alert("No se pudo cerrar: " + error.message);
    return;
  }

  cerrarDetalle();
  await refrescarProyectos();
}

async function borrarProyecto(id) {
  if (!confirm("¿Borrar este proyecto? No se puede deshacer.")) return;

  const { error } = await sb.from("memorias").delete().eq("id", id);
  if (error) {
    alert("No se pudo borrar: " + error.message);
    return;
  }

  cerrarDetalle();
  await refrescarProyectos();
}

$("listaProyectos").addEventListener("click", async (e) => {
  const borrar = e.target.closest("[data-borrar-proyecto]");
  if (borrar) {
    await borrarProyecto(borrar.dataset.borrarProyecto);
    return;
  }
  const item = e.target.closest("[data-proyecto]");
  if (item) await mostrarDetalleProyecto(item.dataset.proyecto);
});

// ============================================================
// VOZ: dictar (voz a texto) y responder en voz alta (texto a voz)
// ============================================================
const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
const hayTTS = "speechSynthesis" in window;

function hablar(texto) {
  if (!hayTTS) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(texto.replace(/[*_#`]/g, ""));
  u.lang = "es-AR";
  u.rate = 1;
  speechSynthesis.speak(u);
}

$("btnMic").addEventListener("click", () => {
  if (!SpeechRec) {
    alert("Tu navegador no tiene reconocimiento de voz. Probá con Chrome o Safari.");
    return;
  }

  if (reconocimiento) {
    reconocimiento.stop();
    return;
  }

  reconocimiento = new SpeechRec();
  reconocimiento.lang = "es-AR";
  reconocimiento.interimResults = false;
  reconocimiento.continuous = false;

  $("btnMic").classList.add("escuchando");

  reconocimiento.onresult = (e) => {
    input.value = e.results[0][0].transcript;
    ultimoMensajeFueVoz = true;
    form.requestSubmit();
  };

  reconocimiento.onerror = (e) => {
    keyMsg.textContent = "Error de voz: " + e.error;
    console.log("Error de reconocimiento:", e.error);
  };

  reconocimiento.onend = () => {
    $("btnMic").classList.remove("escuchando");
    reconocimiento = null;
  };

  reconocimiento.start();
});

// ============================================================
// SESIÓN: solo reacciona cuando cambia el usuario
// (volver a la pestaña o renovar el token no reinicia nada)
// ============================================================
let ultimoUsuarioId = undefined;

sb.auth.onAuthStateChange(async (_event, session) => {
  sesionActual = session;
  const uid = session?.user?.id ?? null;
  if (uid === ultimoUsuarioId) return;
  ultimoUsuarioId = uid;

  if (!session) {
    perfil = null;
    conversacionActual = null;
    historial.length = 0;
    $("listaChats").innerHTML = "";
    renderProyectos([]);
  }

  renderCuenta(session);
  await revisarPantallas(session);

  if (session) {
    await listarChats();
    await refrescarProyectos();
  }
});

// ============================================================
// BARRAS REDIMENSIONABLES
// ============================================================
const MIN_IZQ = 200;
const MAX_IZQ = 420;
const MIN_DER = 260;
const MAX_DER = 520;

function aplicarAnchos(izq, der) {
  document.documentElement.style.setProperty("--ancho-izq", izq + "px");
  document.documentElement.style.setProperty("--ancho-der", der + "px");
  localStorage.setItem("boss_anchos", JSON.stringify({ izq, der }));
}

function cargarAnchos() {
  const guardado = JSON.parse(localStorage.getItem("boss_anchos") || "null");
  if (guardado) aplicarAnchos(guardado.izq, guardado.der);
}

function iniciarArrastre(handle, lado) {
  handle.addEventListener("mousedown", (e) => {
    e.preventDefault();
    handle.classList.add("activo");
    document.body.classList.add("redimensionando");

    const anchoIzq = parseInt(getComputedStyle(document.documentElement).getPropertyValue("--ancho-izq")) || 260;
    const anchoDer = parseInt(getComputedStyle(document.documentElement).getPropertyValue("--ancho-der")) || 330;
    const inicioX = e.clientX;

    function mover(ev) {
      const delta = ev.clientX - inicioX;
      let izq = anchoIzq;
      let der = anchoDer;

      if (lado === "izquierda") {
        izq = Math.min(MAX_IZQ, Math.max(MIN_IZQ, anchoIzq + delta));
      } else {
        der = Math.min(MAX_DER, Math.max(MIN_DER, anchoDer - delta));
      }
      aplicarAnchos(izq, der);
    }

    function soltar() {
      handle.classList.remove("activo");
      document.body.classList.remove("redimensionando");
      document.removeEventListener("mousemove", mover);
      document.removeEventListener("mouseup", soltar);
    }

    document.addEventListener("mousemove", mover);
    document.addEventListener("mouseup", soltar);
  });
}

document.querySelectorAll(".resize-handle").forEach((h) => {
  iniciarArrastre(h, h.dataset.lado);
});

cargarAnchos();

// ============================================================
// MÓVIL: cerrar paneles, tocar afuera y botón atrás
// ============================================================
const velo = $("velo");

function abrirPanel(id) {
  document.querySelectorAll(".sidebar, .panel").forEach((p) => {
    if (p.id !== id) p.classList.remove("abierto");
  });
  $(id).classList.add("abierto");
  velo.classList.remove("oculto");
  history.pushState({ panel: id }, "");
}

function cerrarPaneles(usarHistoria = true) {
  const estabaAbierto = document.querySelector(".sidebar.abierto, .panel.abierto");
  document.querySelectorAll(".sidebar, .panel").forEach((p) => p.classList.remove("abierto"));
  velo.classList.add("oculto");
  if (usarHistoria && estabaAbierto && history.state?.panel) history.back();
}

$("menuBtn").addEventListener("click", () => abrirPanel("sidebar"));
$("panelBtn").addEventListener("click", () => abrirPanel("panel"));

document.querySelectorAll("[data-cerrar]").forEach((btn) => {
  btn.addEventListener("click", () => cerrarPaneles());
});

velo.addEventListener("click", () => cerrarPaneles());

window.addEventListener("popstate", () => {
  cerrarPaneles(false);
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    document.querySelectorAll(".sidebar, .panel").forEach((p) => p.classList.remove("abierto"));
    velo.classList.add("oculto");
  }
});

// ============================================================
// CAMBIAR CONTRASEÑA DESDE LA CUENTA
// ============================================================
const passScreen = $("passScreen");
const passNueva = $("passNueva");
const passRepetir = $("passRepetir");
const passMsg = $("passMsg");

function mostrarCambioPass() {
  passNueva.value = "";
  passRepetir.value = "";
  passMsg.textContent = "";
  passScreen.classList.remove("oculto");
  passNueva.focus();
}

function ocultarCambioPass() {
  passScreen.classList.add("oculto");
}

$("btnCambiarPass").addEventListener("click", () => {
  $("sidebar").classList.remove("abierto");
  velo.classList.add("oculto");
  mostrarCambioPass();
});

$("cancelarPass").addEventListener("click", ocultarCambioPass);

$("guardarPass").addEventListener("click", async () => {
  const nueva = passNueva.value;
  const repetir = passRepetir.value;

  if (nueva.length < 6) {
    passMsg.textContent = "La contraseña tiene que tener al menos 6 caracteres.";
    return;
  }
  if (nueva !== repetir) {
    passMsg.textContent = "Las dos contraseñas no coinciden.";
    return;
  }

  const btn = $("guardarPass");
  btn.disabled = true;
  passMsg.textContent = "Guardando...";

  const { error } = await sb.auth.updateUser({ password: nueva });

  btn.disabled = false;
  if (error) {
    passMsg.textContent = "No se pudo cambiar: " + error.message;
    return;
  }

  passMsg.classList.add("ok");
  passMsg.textContent = "Contraseña cambiada. Ya podés usar la nueva.";
  setTimeout(() => {
    passMsg.classList.remove("ok");
    ocultarCambioPass();
  }, 1500);
});

// ============================================================
// ARRANQUE
// ============================================================
mostrarSaludo();
renderAvisos();

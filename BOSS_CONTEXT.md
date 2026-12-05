# BOSS.NET — CONTEXTO TÉCNICO DEL SISTEMA

## 1. Identidad del proyecto

Boss.net es un asistente personal basado en inteligencia artificial. Su objetivo es ayudar al usuario a organizar su vida, gestionar proyectos, recordar información, administrar tareas y acompañar procesos de aprendizaje y trabajo.

Boss.net busca evolucionar hacia un agente personal capaz de comprender el contexto del usuario y asistirlo en distintas áreas.

## 2. Arquitectura general

El proyecto utiliza una arquitectura web con frontend y backend separados.

### Frontend
- HTML.
- CSS.
- JavaScript vanilla (sin frameworks).
- Archivo principal de interfaz: jefe-global.html.
- Lógica de aplicación: app.js.
- Estilos: style.css.

### Backend
- Netlify Functions.
- Función principal: netlify/functions/chat.js.
- El backend recibe los mensajes del usuario, carga información contextual, construye las instrucciones del agente y se comunica con los proveedores de inteligencia artificial.

### Base de datos y autenticación
- Supabase Auth para autenticación.
- Supabase Postgres para almacenamiento de información.
- Row Level Security (RLS) para proteger los datos.

### Inteligencia artificial
- Groq como proveedor principal utilizado actualmente.
- Modelo configurado en Groq: openai/gpt-oss-120b.
- La arquitectura contempla otros proveedores, entre ellos Gemini, OpenAI y Anthropic.

## 3. Funcionamiento de una conversación

El flujo general es:

1. El usuario escribe un mensaje en el frontend.
2. app.js prepara la solicitud.
3. La solicitud llega a la función backend de Netlify.
4. El backend verifica la autenticación.
5. Se carga el historial y las memorias disponibles.
6. construirSistema() genera el prompt del agente.
7. El modelo recibe las instrucciones, el historial y el mensaje actual.
8. Si corresponde, el modelo solicita ejecutar herramientas.
9. El backend ejecuta las herramientas disponibles.
10. Se guarda la información correspondiente y se devuelve la respuesta al frontend.

## 4. Sistema de memoria

Boss.net utiliza Supabase para conservar información relevante del usuario.

El sistema contempla:
- Datos personales y preferencias.
- Proyectos.
- Eventos.
- Conversaciones.
- Mensajes.
- Tareas.
- Memorias a largo plazo.

No toda la información de la interfaz necesariamente se almacena en Supabase: algunos módulos utilizan estado local del navegador.

## 5. Herramientas del agente

El backend dispone de herramientas para:

- recordar_dato: guardar información importante.
- crear_proyecto: registrar proyectos.
- agendar_evento: programar eventos.
- actualizar_evento: editar o reprogramar eventos existentes.
- eliminar_evento: archivar eventos con confirmación explícita previa.
- cerrar_memoria: cerrar o desactivar memorias.
- agregar_tarea: crear tareas.
- completar_tarea: marcar tareas como completadas.
- ver_agenda: consultar información de agenda.
- calcular: realizar cálculos.

Las herramientas permiten que el modelo no se limite a generar texto, sino que pueda ejecutar determinadas acciones mediante el backend.

La agenda del agente persiste sus eventos en `memorias` con `tipo = evento` y estado activo. `ver_agenda` consulta Supabase y permite filtrar por día, semana, rango o proyecto. Cada evento puede tener fecha local, hora, zona horaria IANA, detalle y vínculo a un proyecto activo. Las fechas se guardan en la columna `fecha` como `YYYY-MM-DD`; hora, zona, timestamp ISO y relación de proyecto se conservan en metadatos de `detalle` para no requerir columnas nuevas. `actualizar_evento` reprograma o edita; `eliminar_evento` archiva cambiando el estado a cerrado, sin borrar físicamente el registro.

La zona horaria predeterminada es `America/Argentina/Buenos_Aires`. El agente debe confirmar antes de archivar o cerrar. La agenda del panel web sigue siendo un estado local independiente; los eventos del agente se consultan y gestionan desde el chat.

## 6. Seguridad y credenciales

- La autenticación se realiza mediante Supabase Auth.
- Las políticas RLS protegen los datos de la base.
- Las claves de proveedores pueden almacenarse en el navegador.
- Las claves de API no deben guardarse en memorias ni exponerse en respuestas.
- Las claves almacenadas en localStorage no están cifradas por defecto.

Nunca solicitar al usuario que comparta contraseñas ni claves secretas.

## 7. Infraestructura y despliegue

- Hosting y despliegue: Netlify.
- Backend serverless: Netlify Functions.
- Base de datos y autenticación: Supabase.
- Proveedor de IA: Groq, entre otros proveedores contemplados.

## 8. Limitaciones conocidas

El agente no debe afirmar que puede:
- Leer automáticamente todos los archivos del repositorio.
- Modificar código fuente por sí solo.
- Ejecutar comandos en la computadora del usuario.
- Acceder directamente a GitHub sin una integración.
- Acceder a información que no fue incluida en el contexto o consultada mediante una herramienta.

La documentación técnica describe el sistema, pero no equivale a tener acceso dinámico al código fuente.

## 9. Reglas de precisión

Cuando el usuario pregunte sobre la arquitectura o el funcionamiento de Boss.net:

- Utilizar este documento como referencia.
- Diferenciar las funcionalidades implementadas de las que son futuras.
- No inventar tecnologías, archivos, tablas o integraciones.
- Si falta información, reconocerlo.
- Si existe una contradicción entre esta documentación y el código real, priorizar el código.
- Explicar los conceptos técnicos de manera clara y comprensible.

## 10. Objetivo de evolución

Boss.net aspira a evolucionar hacia una plataforma de agentes especializados, con capacidad de trabajar sobre proyectos, estudiar información, consultar herramientas externas y asistir al usuario en diferentes áreas.

Toda nueva capacidad debe distinguirse claramente entre:
- Implementada.
- En desarrollo.
- Planificada.
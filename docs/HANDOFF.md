# Handoff: plan de boss.net (diciembre 2026)

Este documento resume la entrevista de diseño del 3 de diciembre de 2026 y dice cómo sigue el trabajo. Lo lee el próximo agente o persona que tome el proyecto.

## Para qué es boss.net

Es una herramienta personal para el trabajo diario de su dueño, que es trafficker digital (campañas pagas) y community manager, y estudia Administración y Organización de Recursos Digitales y Marketing.

No es un producto para vender. Durante la entrevista se planteó como negocio (prueba con pymes, precios, cobro) y el dueño lo corrigió: quiere algo que le sirva en el día a día con modelos de IA (FreeLLMAPI, Google AI, OpenAI y Claude). Las propuestas nuevas se evalúan por si le ahorran tiempo en ese trabajo, no por el mercado.

## Lo decidido

- **Seguir con boss.net y con el stack actual:** HTML, CSS y JavaScript sin frameworks, Netlify Functions, Supabase y los cinco proveedores de modelos que ya acepta `netlify/functions/chat.js` (Groq, Gemini, OpenAI, Anthropic y FreeLLMAPI). No se reescribe.
- **No rehacer lo que otras apps ya resuelven bien:** Meta Business Suite para publicar y responder mensajes, el Administrador de anuncios y Google Ads para las campañas, Looker Studio para tableros y Canva para diseño.
- **boss.net cubre lo que esas apps no hacen:**
  - Ficha por cliente con voz de marca, público, presupuesto, objetivos y qué funcionó antes.
  - Pegar un mensaje del cliente y obtener tareas con fecha.
  - Copies e ideas de contenido con el contexto de cada cliente.
  - Borrador del informe semanal a partir de métricas pegadas.
  - Pendientes de la facultad.
- **El agente no actúa a ciegas:** puede crear cosas solo, con todo visible y un botón para deshacer, pero pide confirmación antes de borrar o cerrar algo.
- **Avisos:** notificaciones push de la app instalada (PWA) y un resumen cada mañana. WhatsApp no, porque Meta cobra por mensaje y el presupuesto es cero.
- **Modo invitado:** queda solo como demo. El dueño usa siempre una cuenta real, porque lo cargado como invitado se pierde al borrar el navegador.
- **Copia de seguridad:** exportación semanal automática de los datos a un repo privado de GitHub. El plan gratis de Supabase no incluye copias restaurables.
- **Fuera por ahora:** constructor de agentes, conexión directa con las APIs de Meta o Google Ads, constructor de automatizaciones y panel de analíticas. Meta exige aprobar la app y sus permisos cambian seguido; copiar y pegar métricas no se rompe.
- **Recursos:** 10 horas por semana y presupuesto cero. Todo tiene que entrar en los planes gratis.

## Plan con fechas

| Cuándo | Qué | Meta |
|---|---|---|
| 3 al 10 de diciembre | Copia de seguridad semanal, linter, prueba automática que abre la app y verifica que el chat responde, modo invitado como demo | No perder nada de lo cargado |
| 10 al 24 de diciembre | Ficha por cliente, de mensaje a tareas, confirmación antes de borrar y botón de deshacer | Todos los clientes actuales cargados |
| 24 de diciembre al 10 de enero | Avisos push, resumen de la mañana, calendario de contenidos por cliente | Usarla todos los días de trabajo |
| 10 al 31 de enero | Informe semanal desde métricas pegadas, sección de la facultad | Primer informe real hecho con la app |
| 1 de febrero de 2027 | Revisar qué sigue haciendo fuera de la app | Eso es lo próximo que se construye |

Si P23 da otra prioridad (ver abajo), el orden de las filas 2 a 4 cambia; la fila 1 va primero siempre.

## Lo que queda por contestar

Estas tres preguntas se le hicieron al dueño y no respondió todavía. Cambian el orden del plan, no el alcance.

1. **P23, lo que más tiempo le lleva:** escribir copies, armar informes, organizar el calendario de contenidos o responder a clientes. La recomendación fue "informes y copies". Si confirma, el informe semanal sube al primer lugar después de la base.
2. **P24, clientes y plataformas:** cuántos clientes maneja y si usa solo Meta o también Google Ads y TikTok. La recomendación fue "entre 3 y 8 clientes, sobre todo Meta". Define cuántos campos necesita la ficha por cliente y qué formatos de métricas tiene que entender el informe.
3. **P25, facultad en la misma app:** la recomendación fue que sí, como un "cliente" más.

Las preguntas P18 a P22 se dieron por aceptadas sin respuesta explícita. P18 (copia de seguridad) y P19 (modo invitado) siguen vigentes. P20 a P22 hablaban de vender y quedaron sin efecto con la aclaración del dueño.

## Lo que hay que resolver o aclarar

- **FreeLLMAPI solo funciona en la PC del dueño.** `chat.js` lo busca por defecto en `http://127.0.0.1:31415/v1/chat/completions`. En el sitio publicado en Netlify esa dirección no existe, así que ahí falla y hay que usar las otras claves. Opciones: dejarlo como solo local y decirlo en la interfaz, o publicar FreeLLMAPI en una URL accesible y ponerla en `FREELLMAPI_URL`. Falta la decisión del dueño.
- **El README está desactualizado.** Dice que el modelo es solo Groq (`openai/gpt-oss-120b`), pero el código ya acepta cinco proveedores. También falta documentar `FREELLMAPI_URL`, `FREELLMAPI_KEY` y `ADMIN_EMAILS`.
- **Supabase gratis pausa el proyecto** tras una semana sin uso. Con uso diario no pasa; si se pausa, se reactiva a mano desde el panel.
- **Modo invitado:** los últimos commits (`b43800f`, `fda3158`) hacen que la app entre sola como invitado anónimo si no hay sesión. Hay que agregar un aviso visible de que es una prueba, y confirmar que el dueño entra con su cuenta.
- **El repo no tiene controles automáticos:** no hay linter, ni pruebas, ni `.agent-checks.toml`.

## Cómo sigue el próximo agente

1. Leer este documento y el README. No proponer funciones que estén en "Fuera por ahora" salvo que el dueño las pida.
2. Si el dueño todavía no respondió P23 a P25, hacerle esas tres preguntas al empezar, en español y con la recomendación de cada una.
3. Hacer la fila 1 del plan en una rama aparte, en este orden:
   1. Linter y una prueba que levante la app con `netlify dev`, mande un mensaje al chat y verifique la respuesta. Agregar `.agent-checks.toml` y los git hooks.
   2. Exportación semanal de las tablas de Supabase (`agents`, `tasks`, `notes`, `messages`, `memorias`, `conversations`, `perfiles`) a un repo privado de GitHub del dueño, por ejemplo con una GitHub Action programada. La clave secreta de Supabase va como secreto del repo, nunca en el código.
   3. Aviso visible en el modo invitado.
   4. Actualizar el README con los cinco proveedores y las variables de entorno.
4. Antes de dar por terminado cualquier cambio de interfaz, probarlo en el navegador en tamaño celular (390x844) y escritorio, en tema claro y oscuro.
5. El repo es público y pertenece a `nicoresio29`. Antes de cada push o pull request, mostrarle al dueño el texto exacto y esperar su aprobación. No subir claves ni archivos `.env`.

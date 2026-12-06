# Chat con Skyny

Una cortina que baja desde la barra superior, con Skyny grande y un prompt para usar Skynet hablando: «¿Qué hay en marcha?», «Lanza revisar-codigo en la rama de la PR 340», «¿Qué decidimos sobre la autenticación en akademia?». Es el hito CH.

Lo que se decidió antes de empezar (estudio de viabilidad y boceto, 15 de noviembre de 2026):

- Contesta **un agente de Claude Code en el runner**, con la suscripción, la cuota y la auditoría de siempre. Cada turno del chat es un `agent_run` de tipo `chat`, sin fase ni worktree (CH-C).
- **Haiku** por defecto.
- Las consultas se hacen sin preguntar; las acciones que cambian algo se **proponen** y solo se hacen cuando la persona pulsa Confirmar en la web (CH-B).
- Las conversaciones **se guardan** y se pueden retomar; su resumen va a la memoria del proyecto (CH-F).
- La cortina **se superpone** a la web con el fondo atenuado, y Skyny sale siempre grande (CH-D, CH-E).

| Parte                                                     | Qué hace                                                                            |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| CH-A ([#335](https://github.com/guilu/skynet/issues/335)) | Conversaciones y mensajes en la base de datos, y su API. Todavía no contesta nadie. |
| CH-B ([#336](https://github.com/guilu/skynet/issues/336)) | El MCP de Skynet y las acciones por confirmar.                                      |
| CH-C ([#337](https://github.com/guilu/skynet/issues/337)) | El turno de Skyny en el runner.                                                     |
| CH-D ([#338](https://github.com/guilu/skynet/issues/338)) | La cortina en la web.                                                               |
| CH-E ([#339](https://github.com/guilu/skynet/issues/339)) | Skyny vivo en la cortina.                                                           |
| CH-F ([#340](https://github.com/guilu/skynet/issues/340)) | El resumen a la memoria del proyecto.                                               |

## La cortina

En la web (CH-D), «Pregúntale a Skyny» en la barra superior, o **⌘J / Ctrl+J** desde cualquier página, baja la cortina desde el borde inferior de esa barra (nunca pasa por encima de ella) y ocupa casi toda la web, con el contenido a un ancho cómodo en el centro; Escape, la ✕ o un clic en el margen atenuado la cierran. En el móvil, igual, con un margen más estrecho.

- **Skyny grande** arriba y centrado (240 px; 180 en el móvil, 150 con conversación), con lo que hace debajo. Con conversación, pone cara de lo que pasa (CH-E, ver «Skyny en la cortina»).
- **Sin conversación:** «¿En qué te ayudo?», el prompt y tres sugerencias según la página (un trabajo, un proyecto, una ejecución o cualquier otra). La primera pregunta crea la conversación, ligada al trabajo o al proyecto que se estaba viendo.
- **Con conversación:** los mensajes de la persona a la derecha y los de Skyny en markdown (sin HTML ni imágenes; los enlaces internos llevan a la página y cierran la cortina). Mientras Skyny contesta no se puede escribir, pero sí **parar** el turno.
- **En el escritorio ancho (≥ 1100 px) con conversación** (CV-A), la cortina va en dos columnas: a la izquierda Skyny a 300 px, lo que hace y el índice «En esta conversación» (una línea por pregunta, con la que se está leyendo marcada); a la derecha la conversación. En pantallas más estrechas y en el móvil, Skyny va arriba como siempre.
- **Intercambios** (CV-A): cada pregunta encabeza su bloque y se queda arriba mientras se lee su respuesta. Al llegar una respuesta nueva, las anteriores se pliegan a su primera línea («Ver la respuesta · N líneas»), salvo las que tienen una acción esperando; un clic en la pregunta o «Plegar» pliega y despliega. Una respuesta de más de 14 líneas o 1 400 caracteres se corta con «Ver todo». Alt+↑/↓ salta entre preguntas y «↓ Ir a la última» vuelve al final. Debajo de cada respuesta, el modelo con que se contestó (y el proveedor si no es Claude) y la hora.
- **Formato** (CV-A): las respuestas tienen estilo propio para apartados, listas, tablas y código, y una palabra de estado suelta en negrita o como código (`**falló**`, `` `FAILED` ``, hecho, cancelada, en marcha…) sale como píldora de estado.
- **Ficha de la ejecución** (CV-B): si una respuesta enlaza una ejecución (`/runs/<id>`, como mucho dos), debajo de su primer párrafo sale su ficha con los datos de la API, no los del texto: trabajo y título, estado, workflow, cuándo empezó («ayer, 23:42»), cuánto duró y costó, y sus fases como tramos de color (las hijas de una fase `parallel`, juntas). Lleva a la ejecución y cierra la cortina.
- **Modelo** (CV-D): la píldora «Claude · Haiku ⌄» junto a enviar abre un menú por proveedor con sus modelos y lo que lleva gastado en cada ventana («5 h 42 % · semana 18 %», de Uso). Un proveedor sin runner del chat en línea o con la cuota agotada sale desactivado y dice por qué («En pausa hasta las 18:40 (ventana de 5 h)»). En una conversación, lo elegido vale desde el siguiente mensaje (`PATCH /api/conversations/{id}`); las nuevas empiezan con lo último elegido en ese navegador (`skynet.chat.model`).
- **Tarjetas:** cada acción propuesta sale como una pregunta con su resumen y los botones Confirmar (con el verbo de la acción) y Cancelar. Ya decidida, dice cómo quedó y enlaza lo que se hizo (la ejecución, el trabajo, la aprobación…).
- **Al día:** la cortina escucha el stream de eventos de la conversación (`/api/events/stream?aggregateId=<conversación>&types=chat.*`) y, mientras Skyny contesta, pregunta además cada 4 s.
- **Conversaciones:** la lista de las recientes para retomar una; «Nueva» empieza otra. La cortina recuerda la última (`skynet.chat.conversation` en el navegador) y sigue en ella al volver a abrirla.

### Skyny en la cortina

Con conversación, la cara de Skyny, el letrero de su pantalla y lo que dice debajo siguen al turno (CH-E). Si pasan varias cosas a la vez, manda la primera de la tabla:

| Qué pasa                                                       | Cara         | Letrero     | Debajo                           |
| -------------------------------------------------------------- | ------------ | ----------- | -------------------------------- |
| No se pudo enviar el mensaje o parar el turno                  | Error        | ERROR       | «Algo ha fallado»                |
| Se está enviando el mensaje o Skyny contesta                   | Pensando     | PENSANDO... | «Pensando…»                      |
| Se está confirmando una acción                                 | Ejecutando   | EN MARCHA   | «Haciéndolo…»                    |
| Una acción se acaba de hacer (4 s)                             | Éxito        | HECHO       | «Hecho»                          |
| Una acción acaba de fallar, o el turno no pudo contestar (4 s) | Error        | ERROR       | «Algo ha fallado»                |
| Ningún runner atiende el chat                                  | Sin conexión | SIN RED     | «Ningún runner me atiende ahora» |
| Hay una acción esperando                                       | Te necesita  | CONFIRMA    | «Esperando tu confirmación»      |
| Nada de lo anterior                                            | Reposo       | HOLA        | «En reposo»                      |

Cada cara se queda un mínimo en pantalla, como en el resto de la web; las urgentes (te necesita, error, sin conexión) entran enseguida. El turno que no pudo contestar se reconoce porque el mensaje de Skyny empieza por «No he podido contestar»; solo cuenta si llega con la cortina abierta, no al retomar una conversación antigua. Sin conversación, Skyny está en reposo.

Mientras la cortina está abierta, los Skyny 3D de la página (Inicio, En curso, la ejecución) se quedan quietos bajo el fondo atenuado y vuelven a moverse al cerrarla.

## Conversaciones

Una **conversación** (tabla `conversation`) tiene:

| Campo              | Qué es                                                                                                                                                                                |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Título             | El que se le da, o la primera línea del primer mensaje (hasta 80 caracteres). Sin ninguno, «Conversación nueva».                                                                      |
| Contexto           | El proyecto y el trabajo desde los que se abrió, si los hay. Con un trabajo basta: el proyecto sale de él. Si se purga el proyecto o el trabajo, la conversación sigue, sin contexto. |
| Proveedor y modelo | Los que se eligen al crearla o después (CV-C, ver «Proveedor y modelo»). Por defecto, `claude-code` y `haiku`.                                                                        |
| Estado             | `IDLE` (nadie contesta ni falta nada), `ANSWERING` (Skyny está contestando, desde CH-C) u `OFFLINE` (el último mensaje no tiene quien lo conteste).                                   |
| Archivada          | Una conversación archivada sale de la lista y ya no admite mensajes, pero se sigue leyendo.                                                                                           |

Sus **mensajes** (tabla `conversation_message`) van en orden (`seq`, desde 1). Cada uno tiene su autor (`USER` o `SKYNY`), su texto (hasta 8 000 caracteres), en las respuestas de Skyny el proveedor y el modelo con que se contestó (`provider`, `model`, del turno que la escribió: CV-C) y sus tarjetas (`cards`: una ejecución, una entrada de memoria, una acción por confirmar). El texto pasa por la misma redacción de secretos que los eventos y la memoria.

Mientras Skyny contesta, no se puede escribir otro mensaje en la misma conversación: va uno cada vez.

Cada mensaje de la persona lo contesta un **turno de Skyny** en un runner (CH-C, ver «El turno de Skyny»). Sin un runner del chat en línea, el mensaje se guarda y la conversación queda en `OFFLINE`.

## API

| Llamada                                 | Qué hace                                                                                                                                                                                                            |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/conversations`               | Crea una conversación. Cuerpo: `projectId`, `workItemId`, `title`, `message`, `provider` y `model`, todos opcionales. Devuelve `{conversation, messages}`. 400 si el proveedor o el modelo no están en el catálogo. |
| `PATCH /api/conversations/{id}`         | Cambia `provider` y `model` (CV-C); lo que no llega se queda como estaba y, con otro proveedor sin modelo, el suyo por defecto. Vale desde el siguiente mensaje. 400 fuera del catálogo; 409 si está archivada.     |
| `GET /api/chat/models`                  | El catálogo de proveedores y modelos del chat, con lo que hay ahora mismo (CV-C).                                                                                                                                   |
| `GET /api/conversations`                | Las conversaciones, la de actividad más reciente primero. `projectId` filtra por proyecto; `archived` es `false` (por defecto), `true` o `all`; `limit` va de 1 a 100 (20 por defecto).                             |
| `GET /api/conversations/{id}`           | La conversación con todos sus mensajes.                                                                                                                                                                             |
| `POST /api/conversations/{id}/messages` | Escribe un mensaje: `{"body": "…"}`. Devuelve `{message, conversation}`. 409 si está archivada o si Skyny aún contesta el anterior.                                                                                 |
| `POST /api/conversations/{id}/stop`     | Para el turno de Skyny en curso, si lo hay (CH-C).                                                                                                                                                                  |
| `POST /api/conversations/{id}/archive`  | La archiva. Archivar una ya archivada no hace nada.                                                                                                                                                                 |

## Eventos

Cada cambio deja un evento en el registro, con `aggregate_type = conversation` y la conversación como agregado, y la web lo recibe por el flujo en vivo de siempre (`/api/events/stream?types=chat.*`):

| Evento                         | Cuándo                                    | Datos                                                                                                   |
| ------------------------------ | ----------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `chat.conversation.created`    | Al crearla                                | `conversationId`, `title`, `projectId`, `workItemId`, `provider`, `model`, `actor`                      |
| `chat.conversation.updated`    | Al cambiar su proveedor o modelo (CV-C)   | `conversationId`, `provider`, `model`, `previousProvider`, `previousModel`, `actor`                     |
| `chat.message.created`         | Con cada mensaje                          | `conversationId`, `messageId`, `seq`, `author`                                                          |
| `chat.conversation.archived`   | Al archivarla                             | `conversationId`, `actor`                                                                               |
| `chat.action.*`                | Con cada acción por confirmar (ver abajo) | `conversationId`, `actionId`, `kind`                                                                    |
| `chat.conversation.summarized` | Al terminar el turno que la resume (CH-F) | `conversationId`, `agentRunId`, `outcome` (`saved`, `nothing` o `failed`), `observationId` si se guardó |

Los eventos no llevan el texto de los mensajes: la web lo lee de la API.

## El MCP de Skynet

Skyny consulta Skynet con el **MCP de Skynet**, `skynet-runner skynet-mcp --url <control plane> --token-file <fichero>`, un servidor MCP por stdio como el de memoria (CH-B). Cada herramienta es una o varias llamadas `GET` a la API de siempre, así que Skyny ve lo mismo que la web:

| Herramienta                       | Qué devuelve                                                                | Llama a                                                     |
| --------------------------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `estado`                          | Lo que está en marcha, lo que espera, lo que falló y los avisos             | `/api/dashboard`                                            |
| `buscar`                          | Proyectos, trabajos y ejecuciones que casan con un texto (hasta 10 de cada) | `/api/projects`, `/api/work-items`, `/api/workflow-runs?q=` |
| `proyecto`                        | Un proyecto y cómo va                                                       | `/api/projects/{id}/overview`                               |
| `trabajo`                         | Un trabajo y sus ejecuciones                                                | `/api/work-items/{id}/summary` y `/runs`                    |
| `ejecuciones`                     | Las últimas 10, por estado, proyecto o texto                                | `/api/workflow-runs`                                        |
| `ejecucion`                       | Una ejecución con sus hallazgos                                             | `/api/workflow-runs/{id}` y `/findings`                     |
| `aprobaciones`                    | Las que esperan una decisión                                                | `/api/approvals?status=PENDING`                             |
| `workflows` y `workflow`          | Los publicados, o uno con sus fases                                         | `/api/workflows`, `/api/workflows/{clave}`                  |
| `uso`                             | La cuota de cada proveedor y el coste por agente en 24h, 7d o 30d           | `/api/usage/windows`, `/api/usage/agents`                   |
| `memoria_buscar` y `memoria_leer` | La memoria de un proyecto, o una entrada                                    | `/api/projects/{id}/memory`, `/api/memory/{id}`             |
| `wiki`                            | Las páginas de la wiki de un proyecto, o una entera                         | `/api/projects/{id}/wiki[/{página}]`                        |

Los ids se comprueban antes de ponerlos en la ruta y lo que pasa de 30 000 caracteres se recorta.

### El token de una conversación

El MCP llama con `Authorization: Bearer skc_…`, el **token de la conversación** (tabla `conversation_token`, solo su hash):

- **Solo lee:** vale para `GET` en una lista cerrada de rutas (`ChatTokens.READABLE`, las de la tabla de arriba). Cualquier otra petición, también un `POST`, da 403 antes de llegar a la API.
- **Caduca** a los 30 minutos y tiene un tope de 200 llamadas.
- Deja de valer al pedir otro para la misma conversación, al revocarlo y al archivar la conversación.
- No abre sesión: no deja cookie de sesión.
- La API del runner (`/api/runner/**`) no pasa por este filtro: comprueba sus propios tokens.

El turno de Skyny (CH-C) lo pedirá al empezar y lo revocará al terminar. Para probar el MCP a mano, `POST /api/conversations/{id}/chat-token` da uno desde la web.

## Acciones por confirmar

Skyny no cambia nada por su cuenta. Cuando la persona le pide algo que cambia Skynet, Skyny lo **propone**, y la propuesta espera en la conversación hasta que la persona la confirma o la rechaza en la web (tabla `conversation_action`).

| Herramienta del MCP | Qué propone                                                                                        | Tipo               |
| ------------------- | -------------------------------------------------------------------------------------------------- | ------------------ |
| `lanzar`            | Lanzar la última versión de un workflow sobre un trabajo, en su repositorio o en otro del proyecto | `LAUNCH`           |
| `crear_trabajo`     | Crear un trabajo en un proyecto                                                                    | `CREATE_WORK_ITEM` |
| `cancelar`          | Cancelar una ejecución que no ha terminado                                                         | `CANCEL_RUN`       |
| `reintentar`        | Reintentar una fase de una ejecución                                                               | `RETRY_STAGE`      |
| `decidir`           | Aprobar, rechazar o pedir cambios en una aprobación pendiente (las dos últimas, con comentario)    | `DECIDE_APPROVAL`  |
| `memoria_guardar`   | Guardar una entrada en la memoria del proyecto                                                     | `SAVE_MEMORY`      |

- **Al proponer** se comprueba lo que pide: que el trabajo, el workflow, la ejecución o la aprobación existen y que la acción tiene sentido (no se propone cancelar una ejecución terminada). Si no, Skyny recibe el motivo y lo corrige. Queda un resumen para la tarjeta, como «Lanzar implementar-tarea (v3) en AKA-12 «Exportar notas»».
- **Al confirmar** se hace con el servicio de siempre, como si se hiciera desde su pantalla, a nombre de «`<persona> vía chat`» para la auditoría. El resultado queda en la acción como tarjeta (la ejecución, el trabajo, la aprobación o la entrada de memoria, con su enlace). Si el servicio la rechaza en ese momento (por ejemplo, la fase no se puede reintentar), queda `FAILED` con el motivo; no se reintenta.
- Una entrada de memoria que guarda Skyny entra **sin confirmar**, como la de cualquier agente, aunque la persona haya pulsado Confirmar en la tarjeta.
- Una propuesta **caduca** a la hora (`EXPIRED`), y una conversación tiene como mucho **5** pendientes a la vez. En una conversación archivada no se confirma nada.
- Estados: `PENDING`, `CONFIRMED`, `REJECTED`, `EXPIRED` y `FAILED`.

| Llamada                                                 | Quién                                  | Qué hace                                                                                                        |
| ------------------------------------------------------- | -------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `POST /api/runner/chat/actions`                         | Skyny, con el token de la conversación | Propone: `{"kind": "LAUNCH", "input": {…}}`. 401 sin un token que valga; 400, 404 o 409 si lo que pide no vale. |
| `GET /api/conversations/{id}/actions`                   | La web                                 | Las acciones de la conversación, de la más antigua a la más nueva.                                              |
| `POST /api/conversations/{id}/actions/{acción}/confirm` | La web                                 | La confirma y la hace. 409 si ya no está pendiente.                                                             |
| `POST /api/conversations/{id}/actions/{acción}/reject`  | La web                                 | La rechaza. 409 si ya no está pendiente.                                                                        |

El token de la conversación no llega a las rutas de la web: Skyny no puede confirmar lo que propone (403).

Cada paso deja su evento, con la conversación como agregado: `chat.action.proposed` (con el resumen), `chat.action.confirmed` (con el actor y la tarjeta del resultado), `chat.action.rejected` y `chat.action.failed` (con el motivo). Todos llevan `conversationId`, `actionId` y `kind`.

## Proveedor y modelo

Cada conversación contesta con un proveedor y un modelo (CV-C), que se eligen al crearla (`provider`, `model`) o después (`PATCH /api/conversations/{id}`), y valen desde el siguiente mensaje. `GET /api/chat/models` da el catálogo con lo que hay ahora mismo:

```json
[
  {
    "id": "claude-code",
    "name": "Claude Code",
    "available": true,
    "pause": null,
    "defaultModel": "haiku",
    "models": [
      { "id": "haiku", "name": "Haiku" },
      { "id": "sonnet", "name": "Sonnet" },
      { "id": "opus", "name": "Opus" }
    ]
  }
]
```

- **Proveedores:** Claude Code, con los alias `haiku`, `sonnet` y `opus` (el CLI los resuelve al último modelo de cada familia), y Codex (CV-E), con `default` («Por defecto»: sin `--model`, el CLI usa el de su `~/.codex/config.toml`) y los modelos de `skynet.chat.codex-models` (`SKYNET_CHAT_CODEX_MODELS`, separados por comas; vacío por defecto, porque sus nombres cambian a menudo y dependen del plan: compruébalos con `/model` en `codex`). Y Antigravity (CV-F), igual: `default` y los de `skynet.chat.antigravity-models` (`SKYNET_CHAT_ANTIGRAVITY_MODELS`, los ids de `agy models`).
- **`available`:** si hay un runner en línea que sabe contestar en el chat con ese proveedor.
- **`pause`:** si la cuota del proveedor está agotada en todos sus runners, cuál (`window`: `five_hour`, `seven_day`) y hasta cuándo (`resetsAt`). La da la misma lógica que «Continuar tras la cuota» (CQ-A): con ese ajuste apagado, no se mira.
- **Cuota agotada:** si la persona escribe con el proveedor en pausa, no se encola ningún turno (esperar horas no sirve en un chat): Skyny contesta en el acto «Claude Code está en pausa hasta las 18:40 (ventana de 5 h): se ha gastado su cuota. Elige otro modelo o proveedor…» y la conversación sigue en `IDLE`. El resumen a la memoria espera a que haya cuota.

## El turno de Skyny

Cada mensaje de la persona lo contesta un agente de Claude Code, de Codex (CV-E) o de Antigravity (CV-F), según la conversación, en un runner (CH-C). Es una invocación en `agent_run`, como las de los workflows (la cuota, el coste, la auditoría y la cancelación de siempre), pero con `role = 'chat'` y **sin fase, ejecución ni repositorio**. La tabla `chat_turn` dice de qué conversación es cada turno y a qué mensaje contesta.

- **Quién lo ejecuta:** un runner en línea que tiene el proveedor de la conversación y declara su chat (`ChatTurn.feature`): `skyny-chat` con Claude Code (`ChatTurn.RUNNER_FEATURE`, desde CH-C) `skyny-chat-codex` con Codex (CV-E) y `skyny-chat-antigravity` con Antigravity (CV-F). Un runner que no lo declara no recibe turnos de ese proveedor: así uno de antes de CV-E nunca recibe uno de Codex, ni uno de antes de CV-F uno de Antigravity. Sin ninguno, la conversación queda en `OFFLINE`.
- **Primer turno:** una sesión nueva. Su prompt dice quién es Skyny y qué puede hacer, qué hora es en España, el proyecto y el trabajo de la conversación, lo hablado hasta ahora (los últimos 20 mensajes, hasta 24 000 caracteres) y el mensaje.
- **Cómo contesta** (CV-B, `SkynyPrompt.ROLE`): la primera línea responde en una frase; si hay más, apartados cortos (`###`) con listas, y una tabla cuando hay varias cosas con los mismos datos. Los estados van en negrita con una palabra fija (hecho, falló, cancelada, en marcha, esperando, pendiente) para que la cortina los pinte de color; lo que nombra va enlazado a su página (`/runs/<id>`, `/work-items/<id>`…) y las horas, en hora de España, sin segundos ni «UTC».
- **Los siguientes:** continúan la sesión del último turno que terminó bien (`RESUME`), en su runner, solo con el mensaje nuevo (con el modelo de ahora, si se cambió). Si ese runner ya no está en línea, o el último turno era de otro proveedor, empieza una sesión nueva, con lo hablado.
- **Lo que puede usar:** solo las herramientas del MCP de Skynet (`allowedTools = ["mcp__skynet"]`), con el token de la conversación que el runner pide al arrancar (`POST /api/runner/agent-runs/{turno}/chat-token`, solo para un turno suyo que no ha terminado). El token deja de valer al terminar el turno.
- **Modelo y límites:** el proveedor y el modelo de la conversación; 30 turnos del agente y 5 minutos como mucho. Sin tope en dólares (CV-C): los proveedores van con la suscripción de la cuenta del runner y lo que cuenta es su cuota.
- **La respuesta:** al terminar, lo último que dijo el agente (su `agent.result`) se guarda como mensaje de Skyny, con las acciones que propuso durante el turno como tarjetas (`action`), y la conversación vuelve a `IDLE`. Si el turno falla, el mensaje lo dice: «No he podido contestar: …».
- **Parar:** `POST /api/conversations/{id}/stop` cancela el turno en cola en el acto; uno en marcha recibe la orden de parar y su fin llega con el proceso.
- **Un turno que nadie recoge:** si lleva más de 2 minutos en cola cuando la persona vuelve a escribir, se retira («ningún runner del chat lo recogió a tiempo») y no bloquea la conversación.
- **En Uso**, los turnos salen como un agente más: «skyny», de «Chat con Skyny». No salen entre las ejecuciones ni en «En curso».
- Un turno no se continúa, reintenta ni bifurca desde la vista de un agente (409): se sigue escribiendo en la conversación.

### En el runner

- Un runner con Claude Code declara `skyny-chat` sin más, uno con Codex, `skyny-chat-codex`, y uno con Antigravity, `skyny-chat-antigravity`; con `SKYNET_RUNNER_CHAT=false` no declara ninguno y no recibe turnos. En **Runners** salen como «Chat con Skyny», con la etiqueta de simulado si su CLI lo es.
- **Sin worktree:** cada conversación tiene su carpeta vacía y fija, `<SKYNET_RUNNER_HOME>/chat/<conversación>`, que nunca es un repositorio. Claude Code guarda la sesión por carpeta, así que el siguiente turno la reanuda allí con `--resume`.
- **El MCP de Skynet:** el runner pide el token del turno, lo deja en `logs/<turno>.memory-token` (`0600`) y escribe `logs/<turno>.mcp.json` con el servidor `skynet` (`skynet-runner skynet-mcp --url … --token-file …`). El token nunca va en la línea de comandos ni en el prompt, y el fichero se borra al terminar. Sin token, el turno no arranca (`failure: start`): sin el MCP, Skyny no puede consultar nada.
- **Sin artefactos ni evento de worktree:** la respuesta va a la conversación. El NDJSON del turno se queda en `logs/` como el de cualquier agente.
- El entorno del agente: las variables básicas y las de su proveedor, ninguna de `SKYNET_AGENT_ENV`.
- **Con Codex** (CV-E): `codex exec --json` en la misma carpeta, con `--sandbox read-only`, `--skip-git-repo-check` (la carpeta no es un repositorio) y `-c features.shell_tool=false` (sin shell: como con Claude Code, solo el MCP de Skynet). El MCP va en `-c mcp_servers.skynet.*` con sus herramientas aprobadas, igual que el de la memoria en los workflows. Codex guarda sus sesiones en `$CODEX_HOME/sessions` sin separarlas por carpeta; el siguiente turno sigue el hilo con `exec resume <hilo>`. Su cuota sale de la sesión, como en cualquier agente de Codex.
- **Con Antigravity** (CV-F): `agy --output-format stream-json --dangerously-skip-permissions --sandbox --print=…` en la misma carpeta (sin terminal no puede pedir permiso para el MCP; siempre dentro de su sandbox). agy no acepta servidores MCP por la línea de comandos: los lee de `.agents/mcp_config.json` del workspace, así que el runner reescribe ese fichero en la carpeta de la conversación antes de cada turno, con la ruta del token del turno (nunca el token). Comprobado con agy 1.5.25 en modo `--print`. El siguiente turno sigue la conversación con `--conversation <id>`. agy necesita la sesión de Google iniciada en la máquina del runner: si no la tiene, espera el login 60 s y el turno falla («No he podido contestar»).

## Resumen a la memoria

Lo que se decide hablando con Skyny no se pierde al cerrar la cortina (CH-F). Una conversación **con proyecto** se resume para la memoria de ese proyecto:

- **al archivarla**, o
- cuando lleva **30 minutos sin mensajes** (`skynet.chat.summary-idle`, variable `SKYNET_CHAT_SUMMARY_IDLE`). Skynet lo mira cada 5 minutos (`skynet.chat.summary-interval`).

Solo si Skyny ha contestado algo desde el último resumen y hay un runner del chat en línea; si no hay ninguno, lo intenta en la pasada siguiente. Las conversaciones sin proyecto no se resumen.

El resumen lo escribe un **turno corto de Skyny** (`chat_turn.purpose = summary`), con el mismo modelo y límites que el resto. Es una sesión nueva, con lo hablado en el prompt (hasta 24 000 caracteres, lo más reciente) y la orden de no usar herramientas y contestar con este formato:

```
TÍTULO: <una línea>
QUÉ: <lo decidido o aprendido>
POR QUÉ: <si se dijo>
```

o solo `NADA` si no hay nada que guardar. Mientras se resume, la conversación está en `ANSWERING` como con cualquier turno: no se escribe en ella, pero se puede parar. El turno de resumen no deja mensaje en la conversación, y el siguiente mensaje continúa la sesión de la última respuesta, no la del resumen.

Lo que contesta se guarda como observación de la memoria del proyecto:

| Campo     | Valor                                                                                                                              |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Tipo      | `SESSION_SUMMARY`                                                                                                                  |
| Tema      | `chat/<conversación>`: el siguiente resumen de la misma conversación es una versión nueva de la misma observación                  |
| Dónde     | «Chat con Skyny: «título» (conversación <id>)»                                                                                     |
| Etiquetas | `chat`                                                                                                                             |
| Origen    | `AGENT`, con la invocación del turno de resumen                                                                                    |
| Confianza | **sin confirmar** (MV-A): no llega a los agentes en el bloque inicial hasta que una persona la confirme en la memoria del proyecto |

Una respuesta sin el formato cuenta como «nada que guardar». Si guardarla falla (p. ej. el proyecto se archivó), el turno termina igual y la conversación vuelve a reposo; el evento `chat.conversation.summarized` dice qué pasó.

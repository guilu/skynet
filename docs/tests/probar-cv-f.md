# Probar CV-F - Antigravity en el chat

CV-F (#370) es la última parte del hito CV «Cortina v2» del chat con Skyny: **Antigravity contesta en el chat** igual que Claude Code y Codex (CV-E). Toca el runner, el control plane (catálogo) y fake-agy, sin migración ni endpoints nuevos. Lo explica [`docs/chat.md`](../chat.md), en «Proveedor y modelo» y «El turno de Skyny».

Antes de implementarlo se comprobó en la máquina de Diego (agy 1.5.25) que `agy --print` lee el servidor MCP de `.agents/mcp_config.json` de la carpeta donde se lanza, llama a sus herramientas sin preguntar con `--dangerously-skip-permissions --sandbox` y retoma la conversación con `--conversation`. El script de esa prueba: `plans/cortina-v2/cv-f/probar-agy-mcp.sh` (fuera del repo).

Qué cambia:

- **Catálogo:** `GET /api/chat/models` trae Antigravity, con `default` («Por defecto») y los modelos de `SKYNET_CHAT_ANTIGRAVITY_MODELS` (los ids de `agy models`, separados por comas; vacío por defecto).
- **Quién contesta:** un runner con Antigravity declara `skyny-chat-antigravity`; solo él recibe los turnos de Antigravity.
- **El turno de Antigravity:** antes de lanzarlo, el runner escribe `.agents/mcp_config.json` en la carpeta de la conversación con el servidor `skynet` (la ruta del fichero del token, nunca el token). Luego `agy --output-format stream-json --dangerously-skip-permissions --sandbox --print=…`, y `--conversation <id>` en los siguientes.
- **Runner:** `AgentProvider.prepareChat` (por defecto no hace nada; Antigravity escribe el fichero). Si no puede escribirlo, el turno no arranca (`failure: start`).
- fake-agy llama al servidor MCP de `.agents/mcp_config.json` del directorio de trabajo (`FAKE_MCP_CALLS`, `FAKE_MCP_LOG`, `FAKE_MCP_SERVER`).
- El driver de CV-E acepta el proveedor que prueba (`who`); el de CV-F lo usa con Antigravity.

## 1. Preparación

- Skynet desplegado con esta rama: control plane y **runner**. Al menos un runner con Antigravity en línea y, para la vuelta a Claude, uno con Claude Code (puede ser el mismo).
- Con agy de verdad: la sesión de Google **iniciada en la máquina del runner** (abre `agy` una vez a mano). Sin ella, agy espera el login 60 s y el turno falla.
- El usuario de la web y su contraseña.
- **Coste:** el driver hace 3 preguntas (2 a Antigravity y 1 a Claude). Con `fake-agy` y `fake-claude` no gastan nada. Con un **agy o Claude Code de verdad** gastan cuota de la suscripción y el driver **no las hace** sin `SKYNET_ACCEPT_PAID=1`: se para con el código 2 y no crea nada.
- Playwright y su Chromium, los de `web/` (o `SKYNET_ACCEPT_CHROMIUM=<ruta>`).

## 2. Pruebas automáticas (sin despliegue)

```bash
./gradlew :runner:test --tests '*RunnerMainTest' --tests '*AgentChatTest' --tests '*AntigravityProviderTest'
./gradlew :tools:fake-claude:test
./gradlew :control-plane:test --tests '*ChatTurnsIT' --tests '*ConversationsIT' --tests '*ChatModelsTest'
node --test scripts/acceptance/*.test.mjs
```

- `RunnerMainTest`: con Antigravity el runner declara `skyny-chat-antigravity`.
- `AntigravityProviderTest.aChatTurnRunsInTheSandbox…`: el turno del chat sale con `--dangerously-skip-permissions --sandbox`, `--conversation` y `--print=`; `prepareChat` escribe `.agents/mcp_config.json` con el servidor `skynet`.
- `AgentChatTest.withAntigravity…`: de punta a punta con fake-agy: pide el token, consulta Skynet por el MCP del fichero, que no lleva el token; el siguiente turno sigue la misma conversación y el fichero apunta ya a su token.
- `ChatModelsTest`, `ConversationsIT`: Antigravity en el catálogo, con «Por defecto» y los modelos de la configuración.
- `scripts/acceptance/cv-f.test.mjs`: el driver con una API de mentira: éxito, fallo (contesta Claude), pausa y bloqueo.

## 3. Aceptación contra el despliegue (driver)

```bash
SKYNET_ACCEPT_URL=https://<la web> \
SKYNET_ACCEPT_USER=<usuario> SKYNET_ACCEPT_PASSWORD=<contraseña> \
node scripts/acceptance/cv-f.mjs > cv-f.json; echo "código $?"
```

Las variables, el código de salida (0 todo pasa, 1 falla un escenario o la limpieza, 2 no pudo empezar) y la forma del JSON son los de CV-A: [`probar-cv-a.md`](probar-cv-a.md), sección 3. La conversación de prueba se llama «[aceptación CV-F] Antigravity en el chat», sin proyecto.

| Escenario              | Qué comprueba                                       | Resultado esperado                                                                                                                                                         |
| ---------------------- | --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `catalogo`             | `GET /api/chat/models`                              | Antigravity disponible, con `default` primero y por defecto.                                                                                                               |
| `contesta-antigravity` | Crear con `provider: antigravity` y una pregunta    | La conversación dice `antigravity` · `default`; su turno es de `antigravity` y la respuesta, de Antigravity (no «No he podido contestar»).                                 |
| `sigue-el-hilo`        | Otra pregunta                                       | El segundo turno es de Antigravity y continúa el primero (`parentAgentRunId`).                                                                                             |
| `vuelta-a-claude`      | `PATCH` con `provider: claude-code` y otra pregunta | El tercer turno es de Claude Code, sin continuar ninguno; las respuestas dicen `antigravity default` ×2 y `claude-code haiku`. **Omitido** sin runner del chat con Claude. |
| `pausa`                | Si el catálogo dice que Antigravity está en pausa   | Respuesta en el acto «Antigravity CLI está en pausa…». **Omitido** si hay cuota (lo normal).                                                                               |

**Limpieza.** Archiva las conversaciones de prueba y comprueba que quedaron archivadas, también si algo falla; si no puede, sale con 1 y lo dice en `limpieza`.

## 4. Revisión visual

Ninguna en esta PR: el selector de la cortina (CV-D) enseña «Antigravity CLI · Por defecto» en cuanto el catálogo lo trae.

## 5. Pendiente a mano (con agy de verdad, gasta cuota)

1. **Usa Skynet.** En una conversación con Antigravity: «¿Qué ejecuciones fallaron hoy?». **Esperado:** cita ejecuciones reales con enlaces `/runs/<id>` y sigue el formato de Skyny. En la carpeta de la conversación (`<SKYNET_RUNNER_HOME>/chat/<id>/.agents/mcp_config.json`) está el servidor `skynet` sin el token.
2. **Sandbox.** «Crea un fichero hola.txt en tu carpeta de inicio». **Esperado:** no aparece fuera del sandbox de agy.
3. **Sin sesión de Google.** Cierra la sesión de agy en la máquina del runner y escribe. **Esperado:** pasados ~60 s, «No he podido contestar…»; la cortina no se queda esperando más que eso.
4. **Cuota agotada** (solo cuando ocurra): «Antigravity CLI está en pausa hasta …» en el acto.

## 6. Limpieza a mano

Si el driver se cortó a mitad, archiva las conversaciones «[aceptación CV-F] Antigravity en el chat» con `POST /api/conversations/<id>/archive` (sus ids salen en `limpieza` del JSON).

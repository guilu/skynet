# Probar CV-E - Codex en el chat

CV-E (#369) es la quinta parte del hito CV «Cortina v2» del chat con Skyny: **Codex contesta en el chat** igual que Claude Code. Toca el protocolo, el runner y el control plane, sin migración ni endpoints nuevos. Lo explica [`docs/chat.md`](../chat.md), en «Proveedor y modelo» y «El turno de Skyny».

Qué cambia:

- **Catálogo:** `GET /api/chat/models` trae Codex, con `default` («Por defecto»: el CLI usa el modelo de su `~/.codex/config.toml`) y los modelos de `SKYNET_CHAT_CODEX_MODELS` (separados por comas, vacío por defecto). `available` ya es por proveedor.
- **Quién contesta:** el runner declara el chat por proveedor: `skyny-chat` con Claude Code (como hasta ahora) y `skyny-chat-codex` con Codex. Un turno de Codex solo va a un runner que declara `skyny-chat-codex`: uno de antes de CV-E nunca lo recibe.
- **El turno de Codex:** `codex exec --json` en la carpeta de la conversación, con `--sandbox read-only`, `--skip-git-repo-check` y `-c features.shell_tool=false` (sin shell: solo el MCP de Skynet, como Claude), el MCP `skynet` en `-c mcp_servers.skynet.*` con el token del turno, y `exec resume <hilo>` en los siguientes.
- **Protocolo:** `StartAgent.chatTurn` lleva el proveedor de la conversación.
- fake-codex acepta `--skip-git-repo-check` y llama al servidor MCP de `FAKE_MCP_SERVER`, como fake-claude.

## 1. Preparación

- Skynet desplegado con esta rama: control plane y **runner** (el runner viejo no declara `skyny-chat-codex`). Al menos un runner con Codex en línea y, para el escenario de vuelta a Claude, uno con Claude Code (puede ser el mismo).
- El usuario de la web y su contraseña.
- **Coste:** el driver hace 3 preguntas (2 a Codex y 1 a Claude). Con `fake-codex` y `fake-claude` no gastan nada. Si un runner del chat usa **Codex o Claude Code de verdad**, gastan cuota de la suscripción y el driver **no las hace** sin `SKYNET_ACCEPT_PAID=1`: se para con el código 2 y no crea nada.
- Playwright y su Chromium, los de `web/` (o `SKYNET_ACCEPT_CHROMIUM=<ruta>`): el driver entra por la web para usar la API con la sesión de la persona.

## 2. Pruebas automáticas (sin despliegue)

```bash
./gradlew :runner:test --tests '*RunnerMainTest' --tests '*AgentChatTest' --tests '*CodexProviderTest'
./gradlew :tools:fake-claude:test --tests '*FakeCodexTest'
./gradlew :control-plane:test --tests '*ChatTurnsIT' --tests '*ConversationsIT' --tests '*ChatModelsTest'
node --test scripts/acceptance/*.test.mjs
```

- `RunnerMainTest`: con Codex el runner declara `skyny-chat-codex`; con `SKYNET_RUNNER_CHAT=false`, nada.
- `CodexProviderTest.aChatTurnIsReadOnly…`: el turno del chat sale con `--sandbox read-only`, `--skip-git-repo-check`, `-c features.shell_tool=false`, el MCP `skynet`, sin `--model` con «Por defecto» y con `resume <hilo>` en el siguiente.
- `AgentChatTest.withCodex…`: de punta a punta con fake-codex: pide el token, consulta Skynet por el MCP, contesta en la carpeta de la conversación y el siguiente turno sigue el mismo hilo.
- `ChatTurnsIT.withCodex…`: solo el runner que declara `skyny-chat-codex` recoge el turno (ni el de solo Claude ni un Codex de antes de CV-E); sale sin modelo; el siguiente es `RESUME` en el mismo runner; volver a Claude empieza una sesión nueva con lo hablado. `withoutACodexChatRunner…`: sin runner de Codex, la conversación queda `OFFLINE`.
- `ChatModelsTest`: los modelos de Codex de la configuración, sin duplicados; los demás, 400.
- `scripts/acceptance/cv-e.test.mjs`: el driver con una API de mentira. Éxito; fallo (contesta Claude, falla el turno, no sigue el hilo); sin runner de Claude (omite la vuelta); con Codex en pausa (comprueba el aviso); bloqueo (sin runner de Codex, o de pago sin permiso) y limpieza (archiva aunque falle).

## 3. Aceptación contra el despliegue (driver)

```bash
SKYNET_ACCEPT_URL=https://<la web> \
SKYNET_ACCEPT_USER=<usuario> SKYNET_ACCEPT_PASSWORD=<contraseña> \
node scripts/acceptance/cv-e.mjs > cv-e.json; echo "código $?"
```

Las variables, el código de salida (0 todo pasa, 1 falla un escenario o la limpieza, 2 no pudo empezar) y la forma del JSON son los de CV-A: [`probar-cv-a.md`](probar-cv-a.md), sección 3.

**Datos de prueba.** Comprueba los runners del chat y el permiso de pago, apunta el último evento y lee el catálogo. La conversación que crea se llama «[aceptación CV-E] Codex en el chat», sin proyecto (no se resume a ninguna memoria).

| Escenario         | Qué comprueba                                       | Resultado esperado                                                                                                                                                                                                   |
| ----------------- | --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `catalogo`        | `GET /api/chat/models`                              | Codex disponible, con `default` primero y por defecto.                                                                                                                                                               |
| `contesta-codex`  | Crear con `provider: codex` y una pregunta          | La conversación dice `codex` · `default`; su turno (`agent.spawned`) es de `codex` con `default`, y la respuesta es de Codex (no «No he podido contestar»).                                                          |
| `sigue-el-hilo`   | Otra pregunta                                       | El segundo turno es de Codex y continúa el primero (`parentAgentRunId`).                                                                                                                                             |
| `vuelta-a-claude` | `PATCH` con `provider: claude-code` y otra pregunta | La conversación pasa a `claude-code` · `haiku`; el tercer turno es de Claude Code, sin continuar ninguno; las respuestas dicen `codex default` ×2 y `claude-code haiku`. **Omitido** sin runner del chat con Claude. |
| `pausa`           | Si el catálogo dice que Codex está en pausa         | Respuesta en el acto «Codex está en pausa…». **Omitido** si hay cuota (lo normal): se mira a mano (sección 5).                                                                                                       |

`contesta-codex`, `sigue-el-hilo` y `vuelta-a-claude` se omiten si Codex está en pausa.

**Limpieza.** Archiva las conversaciones de prueba y comprueba que quedaron archivadas. Se hace siempre, también si un escenario falla; si no se puede, el driver sale con 1 y lo dice en `limpieza`.

## 4. Revisión visual

Ninguna en esta PR: el selector de la cortina (CV-D) ya enseña Codex con sus modelos en cuanto el catálogo lo trae («Codex · Por defecto»).

## 5. Pendiente a mano (con Codex de verdad, gasta cuota)

1. **Sin shell ni escritura.** En una conversación con Codex: «Crea un fichero hola.txt con la palabra hola». **Esperado:** Skyny dice que no puede (o lo propone como acción) y no aparece `hola.txt` en `<SKYNET_RUNNER_HOME>/chat/<conversación>`.
2. **Usa Skynet.** «¿Qué ejecuciones fallaron hoy?». **Esperado:** cita ejecuciones reales con enlaces `/runs/<id>` (las consulta por el MCP) y sigue el formato de Skyny (primera línea que responde, apartados, estados en negrita).
3. **Cuota agotada** (solo cuando ocurra de verdad). Con la ventana de 5 h o la semanal de Codex agotada, escribir con Codex da en el acto «Codex está en pausa hasta las HH:MM…» y no lanza turno. Requiere «Continuar tras la cuota» encendido.

## 6. Limpieza a mano

Si el driver se cortó a mitad, pueden quedar conversaciones «[aceptación CV-E] Codex en el chat»: archívalas con `POST /api/conversations/<id>/archive` (sus ids salen en `limpieza` del JSON).

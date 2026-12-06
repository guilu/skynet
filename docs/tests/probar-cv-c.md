# Probar CV-C - Modelo y proveedor por conversación

CV-C (#367) es la tercera parte del hito CV «Cortina v2» del chat con Skyny. Solo cambia **la API del chat** (control plane, con una migración pequeña, V67). La web para elegir llega con CV-D. Lo explica [`docs/chat.md`](../chat.md), en «Proveedor y modelo».

Qué cambia:

- `GET /api/chat/models`: el catálogo del chat con lo que hay ahora mismo. Claude Code con `haiku`, `sonnet` y `opus`; si hay runner del chat en línea (`available`) y si su cuota está agotada (`pause`, con la ventana y hasta cuándo).
- `POST /api/conversations` acepta `provider` y `model`; `PATCH /api/conversations/{id}` los cambia desde el siguiente mensaje y deja el evento `chat.conversation.updated`. Fuera del catálogo, 400.
- Los turnos del chat ya no llevan tope en dólares (`--max-budget-usd 0.50`): los proveedores van con la suscripción y lo que cuenta es la cuota. Se quedan 30 pasos y 5 minutos.
- Con la cuota del proveedor agotada, Skyny contesta en el acto que está en pausa y hasta cuándo, y no se lanza ningún turno.
- Un turno de otro proveedor no continúa la sesión del anterior: empieza una nueva con lo hablado.
- Cada respuesta de Skyny dice con qué proveedor y modelo se contestó (`provider`, `model` en el mensaje), aunque luego se cambie. Migración V67: `chat_turn.provider/model` y `conversation_message.agent_run_id`.

## 1. Preparación

- Skynet desplegado con esta rama (control plane con la migración V67 aplicada y al menos un runner del chat en línea). La web no cambia.
- El usuario de la web y su contraseña.
- **Coste:** el driver hace 2 preguntas a Skyny. Con un runner del chat con `fake-claude` no gastan nada. Si el runner del chat usa **Claude Code de verdad**, gastan cuota de la suscripción (una con Sonnet y otra con Opus) y el driver **no las hace** sin `SKYNET_ACCEPT_PAID=1`: se para con el código 2 y no crea nada.
- Playwright y su Chromium, los de `web/` (o `SKYNET_ACCEPT_CHROMIUM=<ruta>`): el driver entra por la web para usar la API con la sesión de la persona.

## 2. Pruebas automáticas (sin despliegue)

```bash
./gradlew :control-plane:test --tests '*ConversationsIT' --tests '*ChatTurnsIT' --tests '*ChatActionsIT'
node --test scripts/acceptance/*.test.mjs
```

- `ConversationsIT.theModelIsChosenPerConversationFromTheCatalog`: el catálogo (sin runner, no disponible); crear con Sonnet; `PATCH` a Opus con su evento (y sin evento si no cambia nada); 400 fuera del catálogo; 409 archivada.
- `ChatTurnsIT.theTurnUsesTheConversationModelWithoutADollarLimit`: el turno sale con el modelo de la conversación y sin `maxBudgetUsd`; tras cambiar a Opus, el siguiente continúa la sesión (`RESUME`) con Opus, y cada respuesta dice su modelo.
- `ChatTurnsIT.withTheQuotaSpentSkynySaysSoAtOnceAndQueuesNothing`: con la ventana de 5 h gastada (latido del runner), el catálogo da la pausa, Skyny contesta «Claude Code está en pausa hasta …» sin turno, y con cuota otra vez contesta como siempre.
- `scripts/acceptance/cv-c.test.mjs`: el driver con una API de mentira. Éxito; fallo (turno con tope en dólares, con otro modelo, sin evento del cambio, o una API que acepta un modelo inventado); con Claude en pausa (omite los turnos y comprueba el aviso); bloqueo (de pago sin permiso no pregunta nada) y limpieza (archiva aunque falle un escenario).

## 3. Aceptación contra el despliegue (driver)

```bash
SKYNET_ACCEPT_URL=https://<la web> \
SKYNET_ACCEPT_USER=<usuario> SKYNET_ACCEPT_PASSWORD=<contraseña> \
node scripts/acceptance/cv-c.mjs > cv-c.json; echo "código $?"
```

Las variables, el código de salida (0 todo pasa, 1 falla un escenario o la limpieza, 2 no pudo empezar) y la forma del JSON son los de CV-A: [`probar-cv-a.md`](probar-cv-a.md), sección 3.

**Datos de prueba.** Comprueba los runners del chat y el permiso de pago, apunta el último evento y lee el catálogo. Las conversaciones que crea se llaman «[aceptación CV-C] modelo y proveedor», sin proyecto (no se resumen a ninguna memoria).

| Escenario                    | Qué comprueba                                                   | Resultado esperado                                                                                                                                                                                             |
| ---------------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `catalogo`                   | `GET /api/chat/models`                                          | Claude Code disponible, con `haiku`, `sonnet` y `opus`, y `haiku` por defecto.                                                                                                                                 |
| `rechaza-fuera-del-catalogo` | Crear con el modelo `gpt-inventado` y con el proveedor `gemini` | 400 las dos, y ninguna conversación de prueba creada.                                                                                                                                                          |
| `crear-con-sonnet`           | Crear con Sonnet y una pregunta                                 | La conversación dice `sonnet`; su turno (`agent.spawned`) sale con `sonnet` y sus límites no llevan `maxBudgetUsd`. **Omitido** si Claude Code está en pausa.                                                  |
| `cambiar-a-opus`             | `PATCH` con `claude-3` y luego con `opus`; otra pregunta        | `claude-3` da 400; con `opus` la conversación lo guarda, sale `chat.conversation.updated` de `sonnet` a `opus` y el segundo turno va con `opus`; las respuestas dicen `sonnet` y `opus`. **Omitido** en pausa. |
| `pausa`                      | Si el catálogo dice que Claude Code está en pausa: una pregunta | Respuesta de Skyny en el acto con «está en pausa» y la conversación en `IDLE`. **Omitido** si hay cuota (lo normal): se mira a mano (sección 5).                                                               |

**Limpieza.** Archiva las conversaciones de prueba (la normal y la de la pausa, si la hubo) y comprueba que quedaron archivadas. Se hace siempre, también si un escenario o la preparación fallan; si no se puede, el driver sale con 1 y lo dice en `limpieza`.

## 4. Revisión visual

Ninguna: CV-C no cambia la web. El selector de la cortina es CV-D.

## 5. Pendiente a mano

1. **Cuota agotada** (solo cuando ocurra de verdad: no se gasta cuota a propósito). Con la ventana de 5 h o la semanal de Claude Code agotada, `GET /api/chat/models` da `pause` con la ventana y `resetsAt`. Escribe en la cortina: **esperado**, Skyny contesta en el acto «Claude Code está en pausa hasta las HH:MM (ventana de 5 h): …», no aparece ningún turno en «Chat con Skyny» de Uso y la cortina no se queda esperando. Requiere «Continuar tras la cuota» encendido en Ajustes (lo está por defecto).
2. **Opus sin tope en dólares** (con Claude Code de verdad, gasta cuota): `PATCH` a `opus` y una pregunta larga («Resume las 10 últimas ejecuciones con sus fases»). **Esperado:** termina sin «No he podido contestar» por presupuesto.

## 6. Limpieza a mano

Si el driver se cortó a mitad, pueden quedar conversaciones «[aceptación CV-C] modelo y proveedor»: archívalas con `POST /api/conversations/<id>/archive` (sus ids salen en `limpieza` del JSON).

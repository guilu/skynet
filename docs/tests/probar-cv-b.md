# Probar CV-B - Respuestas con estructura

CV-B (#364) es la segunda parte del hito CV «Cortina v2» del chat con Skyny. Cambia **el prompt de Skyny** (control plane, sin base de datos ni API) y añade **la ficha de la ejecución** en la cortina (web). Lo explica [`docs/chat.md`](../chat.md), en «La cortina» y «El turno de Skyny».

Qué cambia:

- El prompt pide la respuesta en la primera línea, apartados cortos, listas y tablas; estados en negrita con palabras fijas (que la cortina pinta como píldoras, CV-A); enlaces a las páginas de Skynet con su id; y horas de España. Además le dice a Skyny qué hora es en España al hacer la pregunta.
- Si una respuesta enlaza una ejecución (`/runs/<id>`), la cortina enseña su ficha con los datos de la API: trabajo, estado, workflow, cuándo, duración, coste y fases.

## 1. Preparación

- Skynet desplegado con esta rama (web, control plane y al menos un runner del chat en línea). El prompt nuevo solo lo recibe una conversación nueva: el driver crea la suya.
- El usuario de la web y su contraseña.
- **Coste:** el driver hace 1 pregunta a Skyny. Con un runner del chat con `fake-claude` no cuesta nada. Si el runner del chat usa **Claude Code de verdad**, la pregunta cuesta (céntimos con Haiku) y el driver **no la hace** sin `SKYNET_ACCEPT_PAID=1`: se para con el código 2 y no crea nada.
- Playwright y su Chromium, los de `web/` (`cd web && npm ci && npx playwright install chromium`). Si ya hay un Chromium instalado, basta con `SKYNET_ACCEPT_CHROMIUM=<ruta>`.

## 2. Pruebas automáticas (sin despliegue)

```bash
./gradlew :control-plane:test --tests '*SkynyPromptTest' --tests '*ChatSummaryTest'
cd web
npx tsc -b && npx oxlint && npx prettier --check . && npx vitest run src/components/chat
cd ..
node --test scripts/acceptance/*.test.mjs
```

- `SkynyPromptTest`: el prompt de una sesión nueva pide la primera línea como respuesta, tablas, estados en negrita y enlaces, y dice la hora de ahora en España («sábado, 5 de diciembre de 2026, 14:27»).
- `chatFormat.test.ts`: las ejecuciones enlazadas (sin repetir, como mucho dos), las fases hijas de una `parallel` en un tramo, «hoy»/«ayer» y el primer párrafo.
- `ChatMessages.test.tsx`: la ficha de una ejecución enlazada, con su enlace, workflow, duración y el tramo de la fase fallida en rojo.
- `scripts/acceptance/cv-b.test.mjs`: el driver con una API de mentira. Éxito (encuentra el turno de la conversación de prueba y su prompt pasa), fallo (prompt sin las reglas o sin la hora; respuesta de pago que empieza por un título), bloqueo (de pago sin permiso no pregunta nada) y limpieza (archiva aunque falle un escenario). La línea de la hora en invierno y en verano.

## 3. Aceptación contra el despliegue (driver)

```bash
SKYNET_ACCEPT_URL=https://<la web> \
SKYNET_ACCEPT_USER=<usuario> SKYNET_ACCEPT_PASSWORD=<contraseña> \
SKYNET_ACCEPT_OUT=build/acceptance \
node scripts/acceptance/cv-b.mjs > cv-b.json; echo "código $?"
```

Las variables, el código de salida (0 todo pasa, 1 falla un escenario o la limpieza, 2 no pudo empezar) y la forma del JSON son los de CV-A: [`probar-cv-a.md`](probar-cv-a.md), sección 3.

**Datos de prueba.** Entra con el usuario, comprueba los runners del chat, apunta el último evento y crea una conversación propia, «[aceptación CV-B] respuestas con estructura», sin proyecto, con la pregunta «Enséñame la última ejecución». Espera la respuesta (2 minutos como mucho) y busca, en los eventos `agent.spawned` posteriores, el turno de Skyny de esa conversación.

| Escenario         | Qué comprueba                                                  | Resultado esperado                                                                                                                                                                                                       |
| ----------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `prompt-formato`  | El prompt que recibió el turno (`GET /api/agent-runs/<turno>`) | Lleva las cinco reglas: primera línea en una frase, tablas, estados como **falló**, enlaces `[AKA-4 «Título»](/runs/<id>)` y Europe/Madrid.                                                                              |
| `prompt-hora`     | La línea «Ahora es …» del prompt                               | Es la hora de España del momento de la pregunta (o del minuto siguiente), p. ej. «Ahora es sábado, 5 de diciembre de 2026, 16:32 en España.».                                                                            |
| `respuesta-real`  | La respuesta de Skyny                                          | Empieza por una frase, no por un título, y no dice «UTC». **Omitido** con fake-claude (su respuesta es de ejemplo); solo con `SKYNET_ACCEPT_PAID=1` y Claude de verdad.                                                  |
| `ficha-ejecucion` | Si la respuesta enlaza una ejecución: la cortina con Ctrl+J    | Sale `a.chat-run` con el enlace a esa ejecución, su trabajo y su workflow, los de `GET /api/workflow-runs/<id>`. Captura `ficha.png`. **Omitido** si la respuesta no enlaza ninguna (fake-claude, o no hay ejecuciones). |

**Limpieza.** Archiva la conversación de prueba y comprueba que quedó archivada. Se hace siempre, también si un escenario o la preparación fallan; si no se puede, el driver sale con 1 y lo dice en `limpieza`. El navegador se cierra al final.

## 4. Revisión visual (una persona)

Solo si el driver hizo `ficha-ejecucion`: mira `SKYNET_ACCEPT_OUT/cv-b/ficha.png`. La ficha va después de la primera línea de la respuesta; se leen el trabajo, el estado, el workflow, «hoy, hh:mm», la duración, el coste y las fases como tramos de color.

## 5. Pendiente a mano

Con fake-claude, el driver solo comprueba lo que se le pide a Skyny, no cómo contesta un modelo de verdad. Con un runner del chat con **Claude Code real** (unos céntimos con Haiku; no confirmes ninguna acción):

1. Pregunta «Enséñame la última ejecución de demo-repo». **Esperado:** la primera línea dice qué pasó en una frase, con el estado como píldora y la ejecución enlazada; justo debajo, la ficha; después apartados como «Qué pasó», con tabla si hubo varios agentes. Pulsa la ficha: se cierra la cortina y se abre la ejecución.
2. Pregunta «¿Qué hay en marcha?». **Esperado:** si no hay nada, una o dos frases sin apartados; si hay, lista o tabla con cada ejecución enlazada y su estado como píldora.
3. Pregunta «¿Cuánto llevamos gastado esta semana?». **Esperado:** la cifra en la primera línea y, debajo, cada proveedor en lista o tabla.
4. Pregunta «¿A qué hora empezó la última ejecución?». **Esperado:** la hora en tu zona («ayer, 23:42»), sin segundos ni «UTC».

Si Skyny no sigue el formato en alguna, apunta la pregunta y la respuesta: se ajusta el prompt. También vale lanzar el driver con `SKYNET_ACCEPT_PAID=1` contra ese runner: hace `respuesta-real` y, si enlaza una ejecución, `ficha-ejecucion`.

## 6. Limpieza a mano

Si el driver se cortó a mitad, puede quedar la conversación «[aceptación CV-B] respuestas con estructura»: archívala con `POST /api/conversations/<id>/archive` (su id sale en «Conversaciones» y en `limpieza.conversacion` del JSON). Las conversaciones de la sección 5 se archivan igual.

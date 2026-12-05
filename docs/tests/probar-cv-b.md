# Probar CV-B - Respuestas con estructura

CV-B (#364) es la segunda parte del hito CV «Cortina v2» del chat con Skyny. Cambia **el prompt de Skyny** (control plane, sin base de datos ni API) y añade **la ficha de la ejecución** en la cortina (web). Lo explica [`docs/chat.md`](../chat.md), en «La cortina» y «El turno de Skyny».

- Skyny contesta con la respuesta en la primera línea, apartados cortos, listas y tablas; estados en negrita con palabras fijas (que la cortina pinta como píldoras, CV-A); enlaces a las páginas de Skynet; horas de España.
- Si la respuesta enlaza una ejecución, sale su ficha con los datos de la API.

La prueba 1 no gasta nada. La 2 hace cuatro preguntas a Haiku (unos céntimos) y no confirma nada.

## 1. Pruebas automáticas

```bash
./gradlew :control-plane:test --tests '*SkynyPromptTest' --tests '*ChatSummaryTest'
cd web && npx tsc -b && npx oxlint && npx prettier --check . && npx vitest run src/components/chat
```

- `SkynyPromptTest`: el prompt de una sesión nueva pide la primera línea como respuesta, tablas, estados en negrita y enlaces, y dice la hora de ahora en España («sábado, 5 de diciembre de 2026, 14:27»).
- `chatFormat.test.ts`: las ejecuciones enlazadas (sin repetir, como mucho dos), las fases hijas de una `parallel` en un tramo, «hoy»/«ayer» y el primer párrafo.
- `ChatMessages.test.tsx`: la ficha de una ejecución enlazada, con su enlace, workflow, duración y el tramo de la fase fallida en rojo.

## 2. Con un runner del chat (unos céntimos)

Con un runner del chat en línea con **Claude Code real** (con `fake-claude` la respuesta es de ejemplo y no sigue el formato). Pulsa «Nueva» antes de empezar: el prompt nuevo solo lo recibe una sesión nueva.

1. Pregunta «Enséñame la última ejecución de demo-repo».
   **Esperado:** la primera línea dice qué pasó en una frase, con el estado como píldora de color y la ejecución enlazada. Justo debajo, la ficha: trabajo y título, estado, workflow, «hoy, hh:mm» o «ayer, hh:mm» (tu hora, no UTC), duración, coste y las fases como tramos de color. Después, apartados como «Qué pasó» con tabla si hubo varios agentes.
2. Pulsa la ficha.
   **Esperado:** se cierra la cortina y se abre la ejecución.
3. Vuelve a abrir la cortina y pregunta «¿Qué hay en marcha?».
   **Esperado:** si no hay nada, una o dos frases sin apartados. Si hay, una lista o tabla con cada ejecución enlazada y su estado como píldora.
4. Pregunta «¿Cuánto llevamos gastado esta semana?».
   **Esperado:** la cifra en la primera línea y, debajo, lo de cada proveedor en lista o tabla.
5. Pregunta «¿A qué hora empezó la última ejecución?».
   **Esperado:** la hora en tu zona («ayer, 23:42»), sin segundos ni «UTC».

Si Skyny no sigue el formato en alguna, apunta la pregunta y la respuesta: se ajusta el prompt.

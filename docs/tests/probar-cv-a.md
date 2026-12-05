# Probar CV-A - Cortina en dos columnas

CV-A (#363) es la primera parte del hito CV «Cortina v2» del chat con Skyny. Solo cambia la web: el control plane, el runner y lo que contesta Skyny son los de siempre. Lo explica [`docs/chat.md`](../chat.md), en «La cortina».

- En el escritorio ancho (≥ 1100 px), con conversación: Skyny a 300 px a la izquierda, con el índice «En esta conversación»; la conversación a la derecha.
- Cada pregunta encabeza su bloque y se queda arriba al leer su respuesta.
- Las respuestas anteriores se pliegan a su primera línea; las largas se cortan con «Ver todo».
- Alt+↑/↓ salta entre preguntas; «↓ Ir a la última».
- Estilos de las respuestas (apartados, listas, tablas, código) y píldoras para las palabras de estado; debajo de cada respuesta, el modelo y la hora.

Las pruebas 1 y 2 no gastan nada. La 3 hace tres preguntas a Haiku (unos céntimos) y no confirma nada.

## 1. Pruebas automáticas

```bash
cd web
npx tsc -b && npx oxlint && npx prettier --check . && npx vitest run src/components/chat
```

- `chatFormat.test.ts`: los intercambios, la primera línea sin markdown, cuándo una respuesta es larga y las palabras de estado.
- `ChatMessages.test.tsx`: pliega los intercambios anteriores y los despliega; píldora para «**falló**» y el modelo debajo; «Ver todo» en una respuesta larga.
- `ChatCurtain.test.tsx`: además de lo de CH-D, en el escritorio ancho la cortina va en dos columnas con el índice, y elegir una pregunta del índice la despliega.

## 2. Una conversación guardada, sin gastar

Con Skynet en marcha y alguna conversación de antes con al menos tres preguntas (si no la hay, haz la prueba 3 primero), en una ventana de más de 1100 px de ancho:

1. Abre la cortina (**Ctrl+J** o ⌘J) y retoma esa conversación desde «Conversaciones».
   **Esperado:** dos columnas. A la izquierda Skyny a 300 px (cabe en su columna, no se sale), lo que hace debajo y «En esta conversación» con una línea por pregunta. A la derecha la conversación: solo la última respuesta está abierta; las anteriores, en una línea gris con «Ver la respuesta · N líneas».
2. Pulsa una pregunta del índice.
   **Esperado:** la conversación salta a ella, la despliega y el índice la marca.
3. Haz scroll por una respuesta larga.
   **Esperado:** su pregunta se queda arriba mientras la lees. Al subir lejos del final aparece «↓ Ir a la última», que vuelve abajo.
4. Pulsa **Alt+↑** y **Alt+↓** (con el foco en el prompt o fuera de él).
   **Esperado:** salta a la pregunta anterior y a la siguiente.
5. Pulsa la pregunta de un intercambio abierto, o «Plegar» debajo de su respuesta.
   **Esperado:** se pliega a su primera línea; otro clic la despliega.
6. Estrecha la ventana por debajo de 1100 px.
   **Esperado:** Skyny vuelve arriba, sin índice, como en CH-D; el plegado sigue igual.
7. Cambia a tema oscuro en Ajustes.
   **Esperado:** todo se lee bien; sin sombras, sin negros puros.

## 3. Con un runner del chat (unos céntimos)

Con un runner del chat en línea (Claude Code real o `fake-claude`):

1. «Nueva» y pregunta «¿Qué hay en marcha?».
2. Pregunta «Enséñame la última ejecución de demo-repo».
   **Esperado:** al enviar, el intercambio anterior se pliega; la respuesta nueva sale abierta. Si Skyny escribe un estado en negrita (**falló**, **completado**…), sale como píldora de color; las listas llevan su viñeta y las tablas, líneas finas.
3. Pide algo largo: «Hazme una lista con las 20 últimas ejecuciones y su estado».
   **Esperado:** la respuesta se corta con un degradado y «Ver todo · N líneas»; al pulsarlo se ve entera. Debajo, «Haiku · hh:mm».
4. Pide lanzar algo («Lanza implementar-tarea en DEMO-4») y **no** confirmes. Haz otra pregunta.
   **Esperado:** el intercambio con la tarjeta esperando no se pliega solo. Pulsa Cancelar en la tarjeta.

## 4. Móvil

En el móvil (o con la ventana a menos de 720 px), la cortina se ve como en CH-D, con Skyny arriba, pero con los intercambios plegados y las píldoras.

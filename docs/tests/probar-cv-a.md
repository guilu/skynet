# Probar CV-A - Cortina en dos columnas

CV-A (#363) es la primera parte del hito CV «Cortina v2» del chat con Skyny. Solo cambia la web: el control plane, el runner y lo que contesta Skyny son los de siempre. Lo explica [`docs/chat.md`](../chat.md), en «La cortina».

Qué cambia:

- En el escritorio ancho (≥ 1100 px), con conversación: Skyny a 300 px a la izquierda, con el índice «En esta conversación»; la conversación a la derecha. Más estrecho y en el móvil, Skyny arriba como en CH-D.
- Cada pregunta encabeza su bloque y se queda arriba al leer su respuesta.
- Las respuestas anteriores se pliegan a su primera línea (salvo las que tienen una acción esperando); las de más de 14 líneas se cortan con «Ver todo».
- El índice salta a una pregunta y la despliega; Alt+↑/↓ entre preguntas; «↓ Ir a la última».
- Estilos de las respuestas (apartados, listas, tablas, código), píldoras para las palabras de estado y, debajo de cada respuesta, el modelo y la hora.

## 1. Preparación

- Skynet desplegado con esta rama (web, control plane y al menos un runner del chat en línea).
- El usuario de la web y su contraseña.
- **Coste:** el driver hace 3 preguntas a Skyny. Con un runner del chat con `fake-claude` no cuestan nada. Si el runner del chat usa **Claude Code de verdad**, cada pregunta cuesta (céntimos con Haiku) y el driver **no las hace** sin `SKYNET_ACCEPT_PAID=1`: se para con el código 2 y no crea nada.
- Playwright y su Chromium, los de `web/` (`cd web && npm ci && npx playwright install chromium`). Si ya hay un Chromium instalado, basta con `SKYNET_ACCEPT_CHROMIUM=<ruta>`.

## 2. Pruebas automáticas (sin despliegue)

```bash
cd web
npx tsc -b && npx oxlint && npx prettier --check . && npx vitest run src/components/chat
cd ..
node --test scripts/acceptance/*.test.mjs
```

- `chatFormat.test.ts`: los intercambios, la primera línea sin markdown, cuándo una respuesta es larga y las palabras de estado.
- `ChatMessages.test.tsx`: pliega los intercambios anteriores y los despliega; píldora para «**falló**» y el modelo debajo; «Ver todo» en una respuesta larga.
- `ChatCurtain.test.tsx`: en el escritorio ancho la cortina va en dos columnas con el índice; elegir una pregunta la despliega y la marca; Alt+↓ marca la siguiente aunque la conversación quepa entera.
- `scripts/acceptance/*.test.mjs`: el driver con una API de mentira. Éxito (crea la conversación con las tres preguntas), fallo (sin runner del chat o de pago sin permiso no crea nada; Skyny que no contesta a tiempo), limpieza (archiva siempre, también si la preparación revienta; si no puede, sale con 1) y que el JSON no lleva secretos.

## 3. Aceptación contra el despliegue (driver)

```bash
SKYNET_ACCEPT_URL=https://<la web> \
SKYNET_ACCEPT_USER=<usuario> SKYNET_ACCEPT_PASSWORD=<contraseña> \
SKYNET_ACCEPT_OUT=build/acceptance \
node scripts/acceptance/cv-a.mjs > cv-a.json; echo "código $?"
```

Variables: `SKYNET_ACCEPT_URL` (la web; la API va en la misma dirección, en `/api`), `SKYNET_ACCEPT_USER` (por defecto `SKYNET_ADMIN_USER` o `admin`), `SKYNET_ACCEPT_PASSWORD` (o `SKYNET_ADMIN_PASSWORD`), `SKYNET_ACCEPT_OUT` (capturas, por defecto `build/acceptance`), `SKYNET_ACCEPT_PAID=1` (permite preguntar a un Claude de verdad) y `SKYNET_ACCEPT_CHROMIUM` (un Chromium ya instalado).

**Código de salida:** 0 si todo pasa, 1 si falla algún escenario o la limpieza, 2 si no pudo empezar (falta configuración o haría falta pagar sin permiso). La salida es un JSON sin contraseñas ni cookies: `escenarios` (cada uno `pasa`, `falla` u `omitido`, con su evidencia o el motivo), `limpieza`, `revisionVisual` (las capturas que tiene que mirar una persona) y `pendienteManual`.

Lo que hace, en orden:

**Datos de prueba.** Entra con el usuario, comprueba los runners del chat y crea una conversación propia, «[aceptación CV-A] cortina en dos columnas», sin proyecto (así no se resume a ninguna memoria). Le hace tres preguntas y espera cada respuesta (2 minutos como mucho cada una).

| Escenario       | Qué comprueba                                         | Resultado esperado                                                                                                  |
| --------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `dos-columnas`  | Ventana de 1480 px, la conversación de prueba, Ctrl+J | La cortina lleva `data-layout="side"`; Skyny ocupa 300 px y cabe en su columna (340 px). Captura `escritorio.png`.  |
| `indice`        | «En esta conversación»                                | Tres líneas, una por pregunta, en orden.                                                                            |
| `plegado`       | Los intercambios                                      | Las dos primeras respuestas plegadas, con «Ver la respuesta · N líneas»; la última, abierta.                        |
| `saltar-indice` | Clic en la primera pregunta del índice                | Se despliega su respuesta y el índice la marca.                                                                     |
| `alt-flechas`   | Alt+↓                                                 | El índice marca la segunda pregunta.                                                                                |
| `plegar-a-mano` | Clic en la primera pregunta (abierta)                 | Se pliega otra vez y dice `aria-expanded="false"`.                                                                  |
| `ver-todo`      | Una respuesta de más de 14 líneas                     | Se corta y «Ver todo» la enseña entera. **Omitido** si ninguna respuesta es tan larga (con fake-claude son cortas). |
| `estrecha`      | Ventana de 1000 px                                    | Sin dos columnas ni índice. Captura `estrecha.png`.                                                                 |
| `oscuro`        | Tema oscuro del sistema                               | Captura `oscuro.png` para mirarla.                                                                                  |

**Limpieza.** Archiva la conversación de prueba y comprueba que quedó archivada (sale de la lista de conversaciones y ya no admite mensajes). Se hace siempre, también si un escenario o la preparación fallan; si no se puede archivar, el driver sale con 1 y lo dice en `limpieza`. El navegador se cierra al final.

## 4. Revisión visual (una persona)

Mira las capturas de `SKYNET_ACCEPT_OUT/cv-a/`:

1. `escritorio.png`: Skyny entero y centrado en su columna, sin tapar nada; el índice con la pregunta marcada; las respuestas plegadas en una línea gris.
2. `oscuro.png`: todo se lee bien, sin negros puros ni sombras.
3. `estrecha.png`: Skyny arriba, como en CH-D.

## 5. Pendiente a mano

Lo que el driver no puede comprobar:

1. **Scroll con una respuesta larga** (necesita una respuesta real y larga, de pago con Claude de verdad): al hacer scroll, la pregunta se queda arriba sin saltos; lejos del final aparece «↓ Ir a la última» y vuelve abajo.
2. **Respuesta real con estados y tablas** (de pago): pide a Skyny «Enséñame la última ejecución de demo-repo». Los estados en negrita salen como píldoras de color; las listas llevan viñeta y las tablas, líneas finas. Una acción propuesta sin confirmar no se pliega sola al hacer otra pregunta (cancélala después en su tarjeta).
3. **«Ver todo»** si el driver lo dejó omitido: pide «Hazme una lista con las 20 últimas ejecuciones y su estado»; se corta con un degradado y «Ver todo · N líneas».
4. **Móvil** (o ventana de menos de 720 px): la cortina como en CH-D, con Skyny arriba, los intercambios plegados y las píldoras.

## 6. Limpieza a mano

Si el driver se cortó a mitad (por ejemplo, se mató el proceso), puede quedar la conversación «[aceptación CV-A] cortina en dos columnas»: archívala con `POST /api/conversations/<id>/archive` (su id sale en «Conversaciones» y en `limpieza.conversacion` del JSON). Lo de las pruebas a mano (sección 5) se archiva igual.

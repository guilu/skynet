# Skyny 3D

Skyny en 3D (hito TD) está hecho con [three.js](https://threejs.org/). Desde TD-A sale en el login; desde SV-B, en la banda «Qué pasa ahora» de cada ejecución, y desde SV-C, en el saludo de Inicio. El resto de la web sigue con el Skyny 2D (`Companion.tsx`, ver [`../companion.md`](../companion.md)).

## Skyny en vivo (SV-B)

`SkynyLive` (`web/src/components/companion/SkynyLive.tsx`) es el Skyny 3D que cuenta lo que pasa. Recibe el estado del companion y:

- lo deja al menos **1,2 s** en cada estado (`settle.ts`): si llegan varios seguidos (Pensando ↔ Ejecutando en cada herramienta), se queda con el último. Lo urgente (Te necesita, Error, Sin conexión, Cancelado) entra enseguida;
- escribe el **letrero** del estado al llegar (cortos por debajo de 160 px: «IDEA», «REVISA»), o uno propio (`message`);
- enseña el **contador** (`progress`) en Ejecutando;
- solo sigue al cursor con los ojos cuando pasa cerca de la cara (en el login, lo sigue por toda la página);
- con movimiento reducido, sin WebGL 2, mientras carga three o si el 3D falla, enseña el `fallback` (el Skyny 2D). Por eso las capturas de la galería visual, que van con movimiento reducido, siguen en 2D.

En la página de la ejecución no hay un Skyny propio: lo cuenta el flotante, que sigue la ejecución en marcha (ver «Con workflows en marcha»). Cada página tiene como mucho un Skyny 3D: cada uno es un contexto WebGL.

En Inicio (SV-C), el saludo «Hola, soy Skyny» (`CompanionHello`) es el **único Skyny** de la página: el que asomaba junto al título con su bocadillo se ha quitado. Usa el estado global del companion (`useCompanion().expression`), mide 140 px (96 px en el móvil, centrado encima del texto) y, como está por debajo de 160 px, escribe los letreros cortos. Al pulsarlo dice una frase, como antes.

## Skyny flotando por encima de la web

`FloatingSkyny` (`web/src/components/companion/FloatingSkyny.tsx`, montado en `AppShell`) es un Skyny 3D en su propia capa (`.floating-skyny`, `position: fixed`, `z-index: 35`), por encima de las páginas y por debajo de los diálogos. Solo su caja recibe clics: el resto de la página se sigue pinchando.

- Mide 240 px (168 px en el móvil, por encima de la barra de navegación de abajo) y sale abajo a la derecha. Cuenta con la cara el estado global del companion (con `settle.ts`, como `SkynyLive`).
- **Se gira y se mueve.** Con ratón, arrastrar con el botón izquierdo lo gira sobre su centro (horizontal: eje Y; vertical: inclinación en X, con tope) sin moverlo de sitio, y arrastrar con el derecho lo mueve por la página sin perder la orientación; sobre Skyny no sale el menú del navegador. Con el dedo, arrastrar lo mueve; con el control «Girar» activado (solo en pantallas táctiles), lo gira. Un clic izquierdo o un toque sin arrastrar (menos de 6 px y 320 ms) hace «pop». El gesto se decide en `float.ts` (`floatGesture`, `orbitAfter`) y el giro es la cámara orbitando como en el estudio (`scene.setOrbit(yaw, pitch)`, prop `orbit` de `Skyny3D`). El movimiento no se sale de los bordes de la pantalla (`float.ts`: margen de 12 px). Al empezar a moverlo se sobresalta (`startle`) y al soltarlo asiente (`nod`). La posición se guarda en fracciones de la pantalla (`floatAt` en las preferencias del companion), así que se mantiene al cambiar el tamaño de la ventana; la orientación dura lo que la pestaña.
- **Solo se toca su cuerpo**: el cuadrado donde se pinta deja pasar los clics (`pointer-events: none`) y un círculo en el centro (`.floating-skyny-hit`) recoge el toque y el arrastre, para no tapar las pestañas ni los botones que quedan alrededor.
- Un toque corto es un **¡boop!**.
- La **cortina del chat** va una cosa detrás de otra (`chat/curtainSequence.ts`): al abrirla, el Skyny flotante se va volando (1,2 s) y se desmonta, para no gastar un segundo contexto WebGL; después baja la cortina y, cuando ha bajado, entra volando el suyo (360 px en el escritorio; 240 px con conversación, sin volver a entrar: al cambiar de tamaño solo se redimensiona). Al cerrarla, primero se va el de la cortina, luego sube la cortina y al final vuelve el flotante. Sin 3D o sin Skyny flotante, no se espera a nadie. Para retrasar la entrada, `enter({ delay })` (en `StageMove`, `delay`).
- Con el **scouter** puesto (Ajustes › Companion › Cara › Scouter), su cristal enseña el estado y, durante 8 s, lo que dice Skyny: la siguiente frase al tocarlo y las reacciones de `SkynySays` (aprobar, publicar…). Cualquier parte de la web puede escribir ahí con `sayOnScouter(texto)` (`companion/scouter.ts`). Sin el scouter, el mismo texto pasa por su visor de derecha a izquierda, como los letreros del login. Mientras hay texto, el flotante crece entero (×1,75, hacia el centro de la pantalla, sin zoom de cámara ni recortes): se pinta siempre a ese tamaño y se encoge con CSS, así que crece suave y sin verse borroso.
- **Reacciones en la web**: `triggerMicro(tipo)` (`scouter.ts`) lanza una microexpresión en el Skyny flotante desde cualquier página (`sayOnScouter(texto, ms, micro)` hace las dos cosas). Celebra al aprobar o publicar, se lleva la mano a la cara al rechazar y asiente al pedir cambios; saluda al volver a la pestaña tras un minuto fuera y bosteza cada 45 s en reposo. En En curso, `richRunState` (`runLive.ts`) elige un estado 3D según la fase activa (enjambre, delegando, compilando, probando, revisando…) y celebra al terminar bien.
- **Pensando** (accesorio `thought-stream`): un chorro de burbujas sube en espiral desde la cabeza y, cada 7 s, aparece una bombilla que se enciende con un destello y estalla; mientras, la mirada salta de un punto a otro (y mira a la bombilla cuando se enciende) y el cuerpo se balancea despacio con la mano en la barbilla.
- **Con workflows en marcha** (`runWatch.ts`): el Skyny flotante sigue a la ejecución que arrancó la última y hace lo que hace su fase (`richRunState`). En su pantalla (o en el scouter) cuenta lo que pasa, con un gesto: arranca una ejecución, cambia de fase («DEMO-9 FASE 2 DE 4: TESTS»), te necesita, termina o falla; al tocarlo dice por qué fase va, y al volver a la pestaña tras un minuto resume lo que ha pasado. El progreso sale en su **visor** (`drawMeterScreen` en `screen.ts`, `scene.setTube`): se alterna con los ojos (5 s los ojos, 4,5 s una matriz de puntos que se enciende de abajo arriba; lo que falta de la fase en curso va tenue con una ola que sube, y siempre hay al menos la fila de abajo), con una rayita por fase; cuenta las fases hechas más un poco de la actual, que sube despacio sin llegar a la siguiente. Si está diciendo algo, manda el texto. En el estudio, el botón **Progreso** lo va llenando.
- **Lo que hace el agente** (`toolState.ts`): el companion escucha también `agent.tool.started` y `memory.created`, y cada herramienta de la ejecución que sigue le cambia la cara durante 8 s (luego vuelve a la de la fase): leer o listar ficheros (`read_file`, `Glob`, `find`, `ls`) es indexar el contexto; buscar (`grep`, `Grep`, `git status/diff/log`) es revisar; buscar secretos, inyecciones SQL, `dangerouslySetInnerHTML`, `.env` o mirar las dependencias es auditar; las pruebas (`vitest`, `gradle test`, `pytest`…) son probar; compilar, construir; `Edit`/`Write`/`apply_patch`, programar; `WebFetch`/`curl`, buscar en la web; `Task`, delegar; `git commit`, punto de control; `git push`/`merge`, fusionar; `gh pr create`, PR abierta; la memoria (`mem_*`), recordar o aprender (al guardar). Lo que no dice nada claro deja la cara de la fase. Si te necesita o falla, manda eso. Solo cambia la cara: la orden no sale en su pantalla (eso es el modo puente del scouter, hito PU).
- **Mini Skyny** (`SkynyOrbit.tsx`): con varias ejecuciones en marcha, las que no sigue el flotante van a su alrededor como mini Skyny 2D con la cara de su estado, en un arco del lado que mira al centro de la pantalla (no se salen por los bordes), meciéndose despacio. Tocar uno abre su ejecución; con más de 6, el último dice cuántas faltan. Al terminar se despiden: la que falla se pone roja y cae, la que sale bien salta y se va, la cancelada se apaga.
- **Vuela a la campana** (`flyOffset` en `float.ts`): con un aviso importante (te necesita, te pregunta, termina o falla) el flotante vuela encogido hasta justo debajo de la campana, la campana se menea (`data-skyny`) mientras lo cuenta en su pantalla, y a los 2,6 s vuelve a su sitio. Cada aviso vuela una vez; en el móvil, con la campana plegada tras «…», no vuela.
- **Coste y cuota** (`costStep`, `quotaLine`, `tightestQuota` en `runWatch.ts`): si la ejecución que sigue pasa de 1, 2, 5, 10… US$ lo dice («DEMO-9 va por 2 US$»); al terminar bien una ejecución dice lo que ha gastado («¡DEMO-9 listo! Ha gastado 0,42 US$ · 14 % de 5 h»); cuando una se pausa por la cuota, un agente llega al límite o entra la reserva, lo cuenta con un suspiro; si un CLI empieza a ir justo de cuota (los mismos avisos del Dashboard y Uso), lo dice («Claude va justo: 92 % de 5 h, se renueva a las 16:40»). Tocarlo sin nada en marcha cuenta cómo va la cuota más apurada. El visor LED tiene `%` y `$`.
- **Resumen del día** (`daySummary.ts`): la primera vez que el flotante sale cada día (se recuerda en `localStorage`, `skynet.skyny.day`), al llegar saluda según la hora y cuenta las últimas 24 h y lo que hay ahora: «¡Buenos días! En 24 h: 5 terminadas, 1 fallida, 0,84 US$. Te esperan 2, 1 en marcha.». Sin nada, «Todo tranquilo.». Solo pide `/api/dashboard/metrics?period=24h` el día que le toca.
- **Atajos de teclado** (`skynyKey` en `float.ts`): sin modificadoras y sin estar escribiendo (campos, editores, menús y diálogos no cuentan), «S» lo esconde (se va volando, como con la cortina) o lo trae, y «.» le hace decir por dónde va: la fase de la ejecución que sigue, las aprobaciones que esperan, la cuota más apurada o una frase. Se cuentan en Ajustes › Companion.
- **Comandos** (`commands.ts`, `SkynyCommands.tsx`): «/» o doble clic en el flotante abren a su lado una línea para escribirle órdenes: «estado», «aprobaciones» (abre el panel para aprobar si algo espera), «ir a DEMO-9» (sus ejecuciones en marcha), «esconder» e «ir a …» cualquier página de la barra lateral (también «uso», «ejecuciones»). Sugiere según escribes (sin tildes ni mayúsculas); ↑/↓ eligen, Enter la hace, Esc cierra. Lo que no casa se lo pregunta al chat de Skyny (`chat/ask.ts`: abre la cortina y lo envía). No es el «modo puente» del scouter (hito PU): aquí escribes tú; el scouter no cambia.
- **Logros** (`achievements.ts`): cuando una ejecución termina bien, si es la número 10, 25, 50, 100, 250, 500 o cada mil (lo dice `GET /api/workflow-runs?status=SUCCEEDED&size=1`), o completa una racha de 5, 10, 25… sin fallos, lo celebra en su pantalla con confeti a pantalla completa; si es la primera del día, solo lo dice. La racha y lo de hoy se cuentan en este navegador (`skynet.skyny.tally`); un fallo la corta. Va 4 s después de «¡DEMO-9 listo!», para que se lea lo primero.
- **Reacciones a lo que haces** (`reactions.ts`): una mutación con `meta: { skyny: … }` hace que Skyny lo diga con su gesto al salir bien (crear proyecto, workflow o trabajo, guardar o descartar un borrador, archivar, recuperar, borrar, cancelar, reintentar, bifurcar, aplicar o descartar una lección, aceptar o rechazar un recuerdo); si falla, niega con la cabeza. Lo recoge la `MutationCache` de `main.tsx`. Los textos están en `REACT`; para una acción nueva basta con añadir el `meta`.
- **Humor según la hora** (`mood.ts`): mañana, tarde, noche, madrugada, viernes por la tarde y fin de semana. Cambia lo que dice al tocarlo sin nada que contar (una frase de su humor y un truco de la web, por turnos) y cada cuánto bosteza en reposo (cada 2 min por la mañana, cada 25 s de madrugada). No cambia su estado: nunca enseña algo que no está pasando.
- **Aprobar desde Skyny** (`SkynyApproval.tsx`): con algo esperando tu aprobación, tocar el flotante abre a su lado un panel con lo que se pide, el riesgo y «Aprobar» / «Ver»; con varias, pasa de una a otra. Las de riesgo alto piden confirmarlo; rechazar o pedir cambios (con comentario) se hace en la página de la aprobación. Al aprobar, Skyny da las gracias y celebra.
- **Girar** (móvil): el botón sale solo un momento (3 s), sin texto, al tocar o arrastrar a Skyny.
- Se quita en **Ajustes › Companion** («Skyny flotando por encima de la web»). Sin WebGL 2 o con movimiento reducido no sale.

Desde TD-B, **el estudio donde se diseña está dentro del repo** y usa el mismo código que la app. No hay que portar nada: lo que se cambia en el estudio es lo que sale en la web. En SV-A se trajo todo lo del estudio v2 (`skyny-v2.0.html`, hecho con Codex fuera del repo) y ese HTML suelto se retira: a partir de aquí, Codex y Claude trabajan sobre estos ficheros (ver [`AGENTS.md`](../../AGENTS.md)).

## Abrir el estudio

```bash
cd web
npm run dev
# http://localhost:5173/skyny-studio.html  (o ?state=running para abrir en un estado)
```

Es solo de desarrollo: `npm run build` no lo incluye. Trae lo del estudio original (las 6 vistas del turnaround, órbita con el ratón, Idle, Malla, Parpadear y Captura PNG) y además:

- la lista de los **12 estados** del companion (`CompanionState`), con su color, ojos y accesorio;
- **Repetir gesto**, que vuelve a lanzar el gesto de entrada del estado;
- las **poses** del login (Tapar y De reojo) y **Mirada**, que hace que siga al cursor por el lienzo;
- **Tema**, que cambia entre claro y oscuro: los colores salen de los tokens de la web;
- **Vista compacta**: Skyny a 180 px con el encuadre de la web y letreros cortos («IDEA», «REVISA»);
- las **demos de transiciones** (estudio v2): **Simular tarea** (Pensando → Ejecutando con contador 1/5…5/5 → Revisando → Éxito), **Simular recuperación** (Ejecutando → Error → Te necesita, que espera a **Reintentar** → Ejecutando con «REINTENTO 1/2» → Éxito) y **Cancelar tarea** (en Ejecutando: recoge las líneas, escribe «CANCELADO» y vuelve a Reposo). Mientras corre, el botón de la demo pasa a **Detener demo**.

Con `prefers-reduced-motion` no hay gestos de entrada ni fundidos, y los letreros salen enteros, igual que en la web.

### Exportarlo a un solo HTML

```bash
cd web
npm run studio:export   # → dist-studio/skyny-studio.html
```

Mete three, el código, los estilos y las fuentes en un único fichero que se abre con doble clic (sin servidor), para enseñarlo o adjuntarlo. Es una salida generada: no se edita ni se sube al repo.

## Qué hace Skyny 3D (estudio v5)

El motor es el del estudio v5 (`plans/skyny-3d/skyny-v5.html` en la carpeta del proyecto), pasado a módulos:

- **48 estados**: los 12 del companion de la web (Reposo, Pensando, Ejecutando…) y 36 más de flujos agénticos (Servicio degradado, Bloqueado por seguridad, Cooldown, Evaluando, Delegando, Relevo, Modo eco, Conflicto de Git, Pull Request, Esperando revisión, En pareja, Solo lectura…). En pareja lleva un aro con un mini agente que da vueltas (el mismo de Delegando). Cada uno con sus ojos, su accesorio, su gesto de entrada y su letrero (`STATES_META`, `STATE_CONFIG`, `LED_MESSAGES`).
- **Al cambiar de estado**, los colores y la postura se funden, el accesorio anterior se desvanece y llega el gesto de entrada del nuevo.
- **Letreros en la pantalla**: al acabar el gesto escribe letra a letra lo que hace, con cursor, y vuelve a poner los ojos. En compacto usa los cortos (`LED_COMPACT`). `setState(estado, { message })` pone otro letrero (p. ej. `retryMessage(1, 2)` → «REINTENTO 1/2»). Solo hay trazo para las letras que usa algún letrero: un letrero nuevo con otras letras necesita sus glifos en `LED_GLYPHS` (`screen.ts`), y `states.test.ts` lo comprueba.
- **Gorro, cara y espalda** (`extras.ts`): ingeniero, headset, mago, corona, detective, antena, Navidad y verano; gafas de sol, cybervisor y pipa; jetpack. `setHat`, `setFace` y `setBack`. Se eligen en Ajustes › Companion, se guardan en el navegador y Skyny los lleva en toda la web; sin gorro elegido, lleva el de temporada.
- **¡Boop!**: en el estudio, el login y la cortina del chat, un clic corto sobre Skyny (`poke()`). En el login y la cortina también se gira arrastrando (`spin.ts`, `setOrbit`) y, si lo giras deprisa, se marea.
- **Letreros que hablan** (login): `say(texto | [trozos])` escribe ya un letrero (a trozos, para que se lean grandes); `setTicker(líneas)` hace pasar letreros deslizándose de derecha a izquierda en reposo. Los del login están en `loginLines.ts` (saludo por la hora, de madrugada, café, viernes y los de la casa) y `loginLines.test.ts` comprueba que todas sus letras tienen trazo.
- **Entrar y salir de escena**: `enter({ duration })` llega volando desde el fondo con los propulsores de las manos y frena con ondas en el suelo; `exit({ duration })` se agacha, se da la vuelta y se va volando, y se queda fuera hasta el siguiente `enter()` (en el estudio, `exit({ autoReenter: true })` vuelve solo). En la web: el Skyny del login entra al cargar y sale al entrar (la web espera `LEAVE_MS`); en `Skyny3D`, la prop `stage`.
- **Reacciones al vivo** (`pulseEvent(tipo)`), sin cambiar de estado: `tool_call` (destello en el visor y asentimiento), `file_edited` (chispa que sube), `token_tick` (late el brillo inferior), `gate_passed` (chispas verdes), `test_failed` (destello rojo y sacudida), `branch_created` (chispas cian que suben) y `context_warning` (pulso ámbar). `pulse.ts` decide la reacción de cada evento (`agent.tool.started`, `agent.file.changed`, `agent.message.received`, `agent.verification.completed`, que da `gate_passed` si pasa y `test_failed` si falla, y los `chat.*`) y `usePulse` recorta las ráfagas (una cada 300 ms). Las usan el Skyny de En curso (stream de la ejecución) y el de la cortina mientras contesta. Con movimiento reducido no hay reacciones.
- **Microexpresiones en reposo**: cada 6 s alterna curiosidad, malabares y estiramiento.
- **Scouter** (complemento de cara `cyber`, estudio v5): auricular blanco con botón rojo, brazo en arco y cristal del color de los ojos del estado. Con texto, la cámara se acerca al cristal (`SCOUTER_ZOOM`, con `setViewOffset`, así que no estorba al giro) para que se lea aunque Skyny sea pequeño, y al borrarlo se aleja. En el cristal escribe como una terminal (`skyny@sh:~`, colores por tipo de palabra, letra a letra): sin texto, el nombre del estado; con `setScouterText(texto)` (en `Skyny3D`, la prop `scouter`), ese texto. En el estudio, la caja «Texto para el scouter». Al ponérselo, el brazo se despliega desde el auricular (0,48 s, sobre un pivote en la bisagra) y el texto aparece al final.
- **Sonidos** (`sound.ts`, estudio v5): tonos hechos con Web Audio, sin ficheros. Suenan un ¡boop! al tocarlo, los propulsores al entrar y salir, un pitido por cada pulso o microexpresión y el del scouter al ponérselo o al recibir texto. En la web se apagan en Ajustes › Companion › Sonidos (`sound` en las preferencias); en el estudio, con el botón «Sonido». El navegador no deja sonar nada hasta que se toca la página.
- **Microexpresiones de un momento** (`microExpression(tipo)`): `nod` (asentir), `shake` (negar), `curious`, `startle` (sobresalto), `sigh` (suspiro), `glance` (vistazo), `celebrate` (celebrar), `shrug` (encogerse), `salute` (saludo) y `focus` (enfocar). En `Skyny3D`, la prop `micro`; el login niega con la cabeza cuando falla la entrada.
- **Grupos de estados** (`STATE_CATEGORIES`, campo `category` de `STATES_META`): agéntica, ciclo de vida, DevOps, seguridad e interacción. El estudio enseña la lista por grupos, que se pliegan, con filtros por grupo arriba.
- **Ojos en dos pasadas** (`screen.ts`): halo de color y núcleo blanco más estrecho, también con `eyeColor`.
- **Pausa bajo la cortina** (`pause.ts`): con la cortina del chat abierta, `SkynyPaused` para los Skyny 3D de la página (`stop()`), y al cerrarla vuelven a animarse (`play()`).
- **Contador** de Ejecutando: `setProgress(hechos, total)`; `setProgress(null)` lo quita.
- **En reposo** parpadea, mira a los lados y sigue con los ojos al puntero si pasa cerca de la cara (`pointer({ x, y })`).
- `busy` dice si Skyny está con algo a medias (gesto, letrero o contador): las demos esperan a que acabe.

## Dónde está cada cosa

Todo en `web/src/components/companion/three/`. Los ficheros del motor son JavaScript del estudio con `// @ts-nocheck`; la API que usa la web está tipada (`SkynyScene`, `SkynyExtras`, `SkynyState`).

| Fichero          | Qué tiene                                                                                                  |
| ---------------- | ---------------------------------------------------------------------------------------------------------- |
| `states.ts`      | Los 48 estados (`STATES_META`), su aspecto (`STATE_CONFIG`) y sus letreros (`LED_MESSAGES`, `LED_COMPACT`) |
| `model.ts`       | Cuerpo, bandas, cara, manos, materiales y suelo (`buildSkynyModel`)                                        |
| `accessories.ts` | Los accesorios de cada estado (`createAccessory`)                                                          |
| `extras.ts`      | Gorros, complementos de cara y de espalda (`createExtras`, `HATS`, `FACES`, `BACKS`)                       |
| `screen.ts`      | Pantalla: ojos, letreros y trazos de las letras (`LED_GLYPHS`)                                             |
| `math.ts`        | Curvas de ayuda (`clamp01`, `smoothstep`, `easeOutCubic`)                                                  |
| `scene.ts`       | `SkynyScene`: junta todo y lo anima                                                                        |
| `spin.ts`        | Tocar y girar a Skyny arrastrando (login)                                                                  |
| `transitions.ts` | Las demos (`DEMOS`, `DemoRunner`) y `retryMessage`                                                         |
| `tokens.ts`      | Colores leídos del tema                                                                                    |
| `Skyny3D.tsx`    | El componente de React que usa la web (lee el gorro y los complementos de las preferencias)                |

La página del estudio es `web/skyny-studio.html` + `web/src/studio/` (solo la interfaz: vistas, complementos, botones y lista). En el móvil, los controles se pliegan bajo «Controles» y la lista de estados va en un cajón abajo (Agrandar / Recoger / Mostrar).

## Colores

El cuerpo de cada estado es su token `--skyny-3d-<estado>` de `index.css` (claro y oscuro), con los colores claros del estudio v4.4; las bandas son ese color oscurecido. No sigue el acento de la paleta ni el `--c-lo` del Skyny 2D: Diego quiere el 3D como en el estudio. Los ojos usan `--companion-glow` y `--companion-eye`; los nodos, `--companion-node`.

Para cambiar el color de un estado en 3D, cambia su `--skyny-3d-<estado>` en los tres bloques de `index.css` (claro, oscuro del sistema y `[data-theme='dark']`). Solo los ojos de algunos estados tienen color fijo, en `states.ts`.

## Editar con Codex (u otro agente)

- Trabaja sobre `web/src/components/companion/three/` y comprueba en `/skyny-studio.html`. **No** generes otra vez un HTML suelto: si hace falta uno para enseñarlo, `npm run studio:export`.
- Lo que sea solo de la página del estudio (botones, paneles) va en `web/src/studio/`; lo que hace Skyny, en `three/`, para que llegue también a la web.
- No metas three por CDN ni variables globales: se importa de `three` (npm). Los añadidos, de `three/addons/…`.
- No pongas hex en el modelo para los colores de estado: usa los tokens (arriba).
- Nada de cálculos pesados al arrancar (la versión original tardaba ~1 s por banda con rayos contra la malla): si hace falta, una fórmula como `surfaceAt`.
- Libera lo que crees al cambiar de estado o de complemento (`disposeGroup`, `clearExtra`; `dispose()` lo suelta todo), y nada de `Math.random` en lo que salga en capturas (solo el parpadeo lo usa).
- Antes de subir: `npx tsc -b && npx oxlint && npx vitest run src/components/companion`.

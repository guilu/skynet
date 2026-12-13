# Probar CV-D - Selector del modelo en la cortina

CV-D (#368) es la cuarta parte del hito CV «Cortina v2» del chat con Skyny. Solo cambia **la web**: usa la API de CV-C (#367). Lo explica [`docs/chat.md`](../chat.md), en «La cortina».

Qué cambia:

- Junto a enviar, la píldora «Claude · Haiku ⌄» abre un menú por proveedor con sus modelos (Haiku, Sonnet, Opus) y lo que lleva gastado en cada ventana («5 h 42 % · semana 18 %»).
- Un proveedor sin runner del chat o con la cuota agotada sale desactivado con el motivo («En pausa hasta las 18:40 (ventana de 5 h)»).
- En una conversación, lo elegido vale desde el siguiente mensaje. Las conversaciones nuevas empiezan con lo último elegido en ese navegador.
- Debajo de cada respuesta, el modelo con que se contestó (no el de ahora), y el proveedor si no es Claude.
- Anchos de la cortina en el escritorio ancho (opción B de Diego, 2026-12-13): la columna de Skyny y el índice ocupan el 22 % de la pantalla, entre 340 y 520 px, y la conversación llega hasta 1280 px. Cada pregunta del índice va en dos líneas como mucho, con «…», sin scroll horizontal.

## 1. Preparación

- Skynet desplegado con esta rama y CV-C (web, control plane con V67 y al menos un runner del chat en línea con Claude Code con cuota).
- El usuario de la web y su contraseña.
- **Coste:** el driver hace 2 preguntas a Skyny (una con Sonnet y otra con Opus). Con un runner del chat con `fake-claude` no gastan nada. Con **Claude Code de verdad** gastan cuota de la suscripción y el driver **no las hace** sin `SKYNET_ACCEPT_PAID=1`: se para con el código 2 y no crea nada.
- Playwright y su Chromium, los de `web/` (o `SKYNET_ACCEPT_CHROMIUM=<ruta>`).

## 2. Pruebas automáticas (sin despliegue)

```bash
cd web
npx tsc -b && npx oxlint && npx prettier --check . && npx vitest run src/components/chat
cd ..
node --test scripts/acceptance/*.test.mjs
```

- `modelFormat.test.ts`: «Claude · Sonnet»; quién dio una respuesta (su modelo; el proveedor si no es Claude; el de la conversación en las antiguas); lo gastado por ventana (el runner que más lleva, sin datos viejos); por qué no se puede elegir un proveedor (en pausa hasta…, sin runner).
- `ChatCurtain.test.tsx`: la primera pregunta crea la conversación con el modelo elegido; en una conversación, elegir Opus hace `PATCH`, la píldora cambia, la respuesta anterior sigue diciendo Haiku y se recuerda para las nuevas.
- `scripts/acceptance/cv-d.test.mjs`: el driver con una API de mentira. Preparación (sin crear nada), bloqueos (sin runner, de pago sin permiso, Claude en pausa), fallo con limpieza (archiva la conversación) y limpieza sin conversación.

## 3. Aceptación contra el despliegue (driver)

```bash
SKYNET_ACCEPT_URL=https://<la web> \
SKYNET_ACCEPT_USER=<usuario> SKYNET_ACCEPT_PASSWORD=<contraseña> \
SKYNET_ACCEPT_OUT=build/acceptance \
node scripts/acceptance/cv-d.mjs > cv-d.json; echo "código $?"
```

Las variables, el código de salida (0 todo pasa, 1 falla un escenario o la limpieza, 2 no pudo empezar) y la forma del JSON son los de CV-A: [`probar-cv-a.md`](probar-cv-a.md), sección 3.

**Datos de prueba.** Comprueba los runners del chat, el permiso de pago y que Claude Code esté disponible y con cuota (si no, código 2), y apunta el último evento. La conversación la crea la cortina con la primera pregunta, «[aceptación CV-D] ¿Qué hay en marcha?», sin proyecto. Ventana de 1480 × 920; el navegador del driver es nuevo, así que lo que recuerda la cortina empieza vacío.

| Escenario         | Qué comprueba                    | Resultado esperado                                                                                                                                               |
| ----------------- | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pildora`         | Ctrl+J sin conversación          | La píldora dice «Claude · Haiku».                                                                                                                                |
| `menu`            | Abrir la píldora                 | Haiku, Sonnet y Opus, con Haiku marcado y ninguno desactivado; la línea de cuota de Claude Code, si la hay. Captura `menu.png`.                                  |
| `elegir-antes`    | Elegir Sonnet y preguntar        | La píldora dice «Claude · Sonnet»; la conversación se crea con `sonnet`, su turno (`agent.spawned`) sale con `sonnet` y debajo de la respuesta «Sonnet · hh:mm». |
| `cambiar-a-mitad` | Elegir Opus y preguntar otra vez | La API guarda `opus`; el segundo turno sale con `opus`; debajo de las respuestas, «Sonnet» y «Opus». Captura `conversacion.png`.                                 |
| `recuerda`        | Recargar, Ctrl+J y «Nueva»       | La píldora dice «Claude · Opus»: lo último elegido.                                                                                                              |
| `oscuro`          | El menú con el tema oscuro       | Captura `menu-oscuro.png` para mirarla.                                                                                                                          |

**Limpieza.** Archiva la conversación de prueba y comprueba que quedó archivada. Se hace siempre, también si un escenario falla; si no se puede, el driver sale con 1 y lo dice en `limpieza`. El navegador se cierra al final (lo que recordaba la cortina se va con él).

## 4. Revisión visual (una persona)

Mira las capturas de `SKYNET_ACCEPT_OUT/cv-d/`:

1. `menu.png`: la píldora discreta junto a enviar; el menú se abre hacia arriba, con el proveedor, su cuota a la derecha y los modelos, sin tapar el prompt.
2. `conversacion.png`: cada respuesta con su modelo debajo; la píldora en «Claude · Opus».
3. `menu-oscuro.png`: se lee bien en oscuro, sin negros puros ni sombras.
4. **Anchos, a mano:** con una pantalla de 2560 px, la columna mide 520 px y la conversación 1280 px; en una de 1440, 340 y unos 970. Una pregunta larga del índice ocupa dos líneas y acaba en «…»; no hay barra de scroll horizontal debajo del índice.

## 5. Pendiente a mano

1. **Proveedor en pausa** (solo cuando la cuota se agote de verdad): el menú lo enseña desactivado, con «En pausa hasta las HH:MM (ventana de 5 h)» en el color de aviso.
2. **Móvil** (o ventana de menos de 720 px): la píldora cabe junto a enviar sin empujar el texto y el menú no se sale de la pantalla.

## 6. Limpieza a mano

Si el driver se cortó a mitad, puede quedar la conversación «[aceptación CV-D] ¿Qué hay en marcha?»: archívala con `POST /api/conversations/<id>/archive` (su id sale en `limpieza.conversacion` del JSON).

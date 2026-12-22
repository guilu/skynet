# Probar TW-B - La web recomienda el workflow por tipo

TW-B (#378) es la segunda PR del hito TW «Tipo y workflow». Usa lo que añadió TW-A (#377): cada workflow dice en `workItemTypes` para qué tipos de trabajo sirve. Solo cambia **la web**.

Qué cambia:

- **Lanzar workflow** (en un trabajo, «Nuevo intento») elige de entrada el primer workflow que es para el tipo del trabajo. Si no hay ninguno, sigue eligiendo `adhoc`.
- La lista del selector se agrupa: «Para un bug» (o el tipo que sea), «Para cualquier trabajo» y «Para otros tipos». Si todos son para cualquiera, la lista sale como antes, sin grupos.
- Si eliges un workflow de otro tipo, sale un aviso en ámbar: «Este workflow es para: bug, incidente. El trabajo es una funcionalidad; puedes lanzarlo igual.». No impide lanzarlo.
- Si el workflow no pide datos (como «Corregir un bug»), una línea dice: «No pide datos: usa el título y la descripción del trabajo.».
- Las tarjetas de **Workflows** enseñan para qué tipos es cada uno («Para bug, incidente»).

Fuera de esta PR: elegir los tipos desde el editor de «Pasos» (de momento se escriben en el YAML) y avisar en los disparadores (la web no edita el tipo de sus reglas).

Ninguna prueba de esta guía modifica ficheros versionados de skynet ni lanza agentes.

## 1. Pruebas automáticas

Desde `web/`:

```bash
npm ci
npx tsc -b && npx oxlint && npx prettier --check . && npx vitest run
```

- `components/launch/workflowFit.test.ts`: cómo encaja cada workflow (sin tipos o sin resumen, vale para cualquiera), los grupos y su orden, la elección de entrada y el texto del aviso.
- `components/launch/LaunchForm.test.tsx`, «El tipo del trabajo guía el workflow (TW-B)»: en un bug se elige «Corregir un bug» con los grupos «Para un bug» y «Para cualquier trabajo»; en una funcionalidad se elige el otro y, al cambiar al de bugs, sale el aviso y «Lanzar» sigue activo.
- `contracts.test.ts`: `overview.workItemTypes` está en el contrato.

## 2. En un Skynet local

Con el control plane y la web de `main` (con TW-A y TW-B) y los workflows sembrados actualizados (`scripts/seed-workflows.sh --actualizar`):

1. **Workflows:** la tarjeta de «Corregir un bug» dice «Para bug, incidente»; la de «Revisar código», «Para revisión de seguridad»; `adhoc` no lleva esa etiqueta.
2. Crea un trabajo de tipo **Bug** y abre **Nuevo intento**:
   - el workflow elegido es «Corregir un bug»;
   - el desplegable tiene los grupos «Para un bug», «Para cualquier trabajo» y «Para otros tipos»;
   - debajo sale «No pide datos: usa el título y la descripción del trabajo.».
3. Cambia a «Implementar una tarea»: sale el aviso ámbar «Este workflow es para: funcionalidad, refactoring, dependencias. El trabajo es un bug; puedes lanzarlo igual.» y **Lanzar** sigue activo. Cierra sin lanzar.
4. Crea un trabajo de tipo **Revisión de seguridad**: se elige «Revisar código» y no sale el aviso.
5. Repite en modo oscuro y en móvil (menos de 720 px): el aviso se lee bien y no se sale del panel.
6. Archiva los trabajos de prueba.

## 3. Terminar

```bash
git status --short   # vacío: el checkout sigue limpio
```

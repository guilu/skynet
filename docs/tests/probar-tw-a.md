# Probar TW-A - Tipos de trabajo en los workflows

TW-A (#377) es la primera PR del hito TW «Tipo y workflow». Hasta ahora el tipo de un trabajo (Funcionalidad, Bug, Refactoring, Dependencias, Incidente, Revisión de seguridad) no decía nada sobre qué workflow lanzar. Con TW-A **cada workflow puede declarar para qué tipos sirve**; la web lo usará en TW-B (#378) para recomendar y preseleccionar. Solo toca el control plane, los YAML sembrados y la documentación: no hay migración y la web no cambia.

Qué cambia:

- Campo opcional `workItemTypes` en la raíz del YAML (`FEATURE`, `BUG`, `REFACTOR`, `DEPENDENCY_UPDATE`, `INCIDENT`, `SECURITY_REVIEW`). Sin él, el workflow sirve para cualquier tipo.
- El validador da **error** con un tipo desconocido (con «¿quisiste decir…?») o si no es una lista, y **aviso** con un tipo repetido o una lista vacía.
- `GET /api/workflows` y `GET /api/workflows/{key}` lo devuelven en `overview.workItemTypes` (vacía: cualquiera).
- Los sembrados lo declaran: `corregir-bug` (BUG, INCIDENT), `especificar-planificar-implementar` (FEATURE, REFACTOR), `implementar-tarea` (FEATURE, REFACTOR, DEPENDENCY_UPDATE) y `revisar-codigo` (SECURITY_REVIEW). `adhoc`, `conocer-repositorio`, `curar-memoria` e `investigar-mejoras` no lo llevan.
- Skyny, en el chat, propone el workflow que encaja con el tipo del trabajo y avisa si le piden uno que no encaja.
- No impide nada: se puede seguir lanzando cualquier workflow sobre cualquier trabajo.

Lo explica [`docs/workflows.md`](../workflows.md), en «Referencia», `workItemTypes`.

Ninguna prueba de esta guía modifica ficheros versionados de skynet ni lanza agentes.

## 1. Pruebas automáticas

```bash
SKYNET_TEST_DB_URL=jdbc:postgresql://localhost:5432/skynet_it \
  ./gradlew :control-plane:test --tests '*DefinitionParserTest' --tests '*WorkflowOverviewTest' \
  --tests '*SeedWorkflowsTest' --tests '*ContractIT'
```

- `DefinitionParserTest.workItemTypesSayWhatTheWorkflowIsFor`: `[BUG, INCIDENT]` se lee en orden; sirve para un bug y no para una funcionalidad; sin el campo, sirve para todo.
- `DefinitionParserTest.wrongWorkItemTypesAreReported`: `BUGG` es un error en `workItemTypes[0]` que sugiere `BUG`; `BUG` repetido es un aviso; un texto suelto en vez de lista es un error; `[]` es un aviso.
- `WorkflowOverviewTest`: los tipos de `especificar-planificar-implementar`, `corregir-bug` y `revisar-codigo`, y `conocer-repositorio` sin tipos.
- `SeedWorkflowsTest`: los sembrados siguen validando sin errores.
- `ContractIT`: `fixtures/contracts/workflows.json` y `workflow.json` llevan `overview.workItemTypes`.

## 2. En un Skynet local

Con el control plane de esta rama en marcha, actualiza los sembrados (publica una versión nueva de los cuatro que cambian):

```bash
scripts/seed-workflows.sh --actualizar
curl -s -u admin:$SKYNET_ADMIN_PASSWORD localhost:8080/api/workflows \
  | jq '.[] | {key, tipos: .overview.workItemTypes}'
```

Comprueba:

- **`corregir-bug`:** `["BUG","INCIDENT"]`.
- **`especificar-planificar-implementar`:** `["FEATURE","REFACTOR"]`.
- **`implementar-tarea`:** `["FEATURE","REFACTOR","DEPENDENCY_UPDATE"]`.
- **`revisar-codigo`:** `["SECURITY_REVIEW"]`.
- **`adhoc` y los de mantenimiento:** `[]`.

## 3. El validador en la web

En **Workflows → Nuevo workflow** (plantilla «Desde cero»), pestaña YAML, añade en la raíz:

```yaml
workItemTypes: [BUGG, BUG, BUG]
```

- Sale el error «Tipo de trabajo `BUGG` desconocido. ¿Quisiste decir `BUG`? …» en esa línea.
- Sale el aviso «`BUG` está repetido».
- Cambia la línea a `workItemTypes: [BUG]`: desaparecen los dos y el borrador se puede guardar. Descarta el borrador al terminar.

## 4. Lanzar sigue igual

En un trabajo de tipo **Funcionalidad**, **Lanzar workflow** sigue ofreciendo todos los workflows, también «Corregir un bug». No lances nada: basta con ver la lista (TW-B la ordenará).

## 5. Terminar

```bash
git status --short   # vacío: el checkout sigue limpio
```

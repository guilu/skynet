import type { WorkflowSummary, WorkItemType } from '../../api'

/** El tipo de trabajo con artículo, para «Para un bug». */
const FOR_TYPE: Record<WorkItemType, string> = {
  FEATURE: 'una funcionalidad',
  BUG: 'un bug',
  REFACTOR: 'un refactoring',
  DEPENDENCY_UPDATE: 'actualizar dependencias',
  INCIDENT: 'un incidente',
  SECURITY_REVIEW: 'una revisión de seguridad',
}

/** El tipo de trabajo en minúsculas, para listas: «bug, incidente». */
const TYPE_NAME: Record<WorkItemType, string> = {
  FEATURE: 'funcionalidad',
  BUG: 'bug',
  REFACTOR: 'refactoring',
  DEPENDENCY_UPDATE: 'dependencias',
  INCIDENT: 'incidente',
  SECURITY_REVIEW: 'revisión de seguridad',
}

/** Los tipos que declara un workflow (TW-A); vacía, para cualquiera. */
export const typesOf = (w: WorkflowSummary): WorkItemType[] => w.overview?.workItemTypes ?? []

/** Cómo encaja un workflow con el tipo del trabajo. */
export type Fit = 'suits' | 'any' | 'other'

export function fitOf(w: WorkflowSummary, type: WorkItemType | undefined): Fit {
  const types = typesOf(w)
  if (types.length === 0 || type == null) return 'any'
  return types.includes(type) ? 'suits' : 'other'
}

/** Los grupos del selector, en orden y sin los vacíos: los del tipo, los de cualquiera y el resto. */
export function groupByFit(
  workflows: WorkflowSummary[],
  type: WorkItemType | undefined,
): { fit: Fit; label: string; workflows: WorkflowSummary[] }[] {
  const of = (fit: Fit) => workflows.filter((w) => fitOf(w, type) === fit)
  return [
    { fit: 'suits' as const, label: type ? `Para ${FOR_TYPE[type]}` : '', workflows: of('suits') },
    { fit: 'any' as const, label: 'Para cualquier trabajo', workflows: of('any') },
    { fit: 'other' as const, label: 'Para otros tipos', workflows: of('other') },
  ].filter((g) => g.workflows.length > 0)
}

/** El workflow que se elige de entrada: el primero del tipo; si no hay, el de siempre. */
export function preferredWorkflow(
  workflows: WorkflowSummary[],
  type: WorkItemType | undefined,
  fallback: string,
): string | undefined {
  return (
    workflows.find((w) => fitOf(w, type) === 'suits')?.key ??
    workflows.find((w) => w.key === fallback)?.key ??
    workflows[0]?.key
  )
}

/** «bug, incidente»: para qué tipos es un workflow. */
export const typeNames = (types: WorkItemType[]) => types.map((t) => TYPE_NAME[t]).join(', ')

/** El aviso de un workflow que no es para el tipo del trabajo. */
export const mismatchText = (w: WorkflowSummary, type: WorkItemType) =>
  `Este workflow es para: ${typeNames(typesOf(w))}. El trabajo es ${FOR_TYPE[type]}; puedes lanzarlo igual.`

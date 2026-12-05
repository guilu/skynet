// Skyny reacciona a lo que haces en la web: crear un proyecto, guardar un workflow, archivar,
// reintentar… Cada acción lleva en su `useMutation` un `meta.skyny` con lo que dice y su gesto, y la
// caché de mutaciones de la app (main.tsx) se lo pasa a Skyny cuando sale bien. Si falla, Skyny
// niega con la cabeza. Lo dice en su pantalla (scouter o visor), nunca en un bocadillo.
import { MutationCache } from '@tanstack/react-query'
import { sayOnScouter, triggerMicro } from './scouter'
import type { MicroType } from './three/Skyny3D'

export interface SkynyReaction {
  text: string
  micro: MicroType
}

/** Lo que dice Skyny cuando la acción sale bien: fijo o según lo que se hizo (null: nada). */
export type SkynyReactionMeta = SkynyReaction | ((variables: unknown) => SkynyReaction | null)

declare module '@tanstack/react-query' {
  interface Register {
    mutationMeta: { skyny?: SkynyReactionMeta }
  }
}

/** Las reacciones de siempre, para no repetir el texto en cada sitio. */
export const REACT = {
  projectCreated: { text: '¡Proyecto nuevo! A estrenarlo', micro: 'salute' },
  workflowCreated: { text: '¡Workflow nuevo!', micro: 'aha' },
  workflowSaved: { text: 'Guardado', micro: 'nod' },
  workflowDiscarded: { text: 'Borrador descartado', micro: 'shrug' },
  workItemCreated: { text: 'Trabajo apuntado', micro: 'nod' },
  archived: { text: 'Archivado', micro: 'bow' },
  restored: { text: '¡De vuelta!', micro: 'wave' },
  deleted: { text: 'Borrado. Adiós', micro: 'sigh' },
  cancelled: { text: 'Parado', micro: 'shrug' },
  retried: { text: 'Otra vez, con ganas', micro: 'focus' },
  forked: { text: 'Probamos por otro camino', micro: 'curious' },
  lessonApplied: { text: '¡Aprendido!', micro: 'aha' },
  lessonDismissed: { text: 'Vale, lo dejo estar', micro: 'shrug' },
  memoryAccepted: { text: 'Lo recordaré', micro: 'aha' },
  memoryRejected: { text: 'Vale, eso no', micro: 'shrug' },
} satisfies Record<string, SkynyReaction>

/** Archivar, recuperar o borrar, según la acción que llega a la mutación. */
export const archiveReaction = (action: unknown): SkynyReaction | null =>
  action === 'archive'
    ? REACT.archived
    : action === 'restore'
      ? REACT.restored
      : action === 'delete'
        ? REACT.deleted
        : null

/** Lo que dice para una mutación que ha salido bien; null si no lleva reacción. */
export function reactionFor(
  meta: { skyny?: SkynyReactionMeta } | undefined,
  variables: unknown,
): SkynyReaction | null {
  const r = meta?.skyny
  if (!r) return null
  return typeof r === 'function' ? r(variables) : r
}

/** La caché de mutaciones de la app: con `meta.skyny`, Skyny lo dice al salir bien o niega al fallar. */
export function skynyMutationCache() {
  return new MutationCache({
    onSuccess: (_data, variables, _context, mutation) => {
      const r = reactionFor(mutation.meta, variables)
      if (r) sayOnScouter(r.text, undefined, r.micro)
    },
    onError: (_error, _variables, _context, mutation) => {
      if (mutation.meta?.skyny) triggerMicro('shake')
    },
  })
}

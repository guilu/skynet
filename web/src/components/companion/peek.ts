import type { Run } from '../../api'
import { runExpression, strongest, type CompanionState } from './state'

/** El bocadillo de la mascota que asoma en las cabeceras, según su cara. */
export function peekText(state: CompanionState, approvals: number): string {
  switch (state) {
    case 'waiting':
      if (approvals === 0) return 'Te necesito'
      return approvals === 1 ? '1 aprobación te espera' : `${approvals} aprobaciones te esperan`
    case 'error':
      return 'Algo ha fallado'
    case 'offline':
      return 'Reconectando…'
    case 'thinking':
    case 'running':
    case 'reviewing':
      return '¡Todo en marcha! 🚀'
    case 'success':
      return '¡Hecho!'
    case 'paused':
      return 'Esperando un reintento'
    case 'cancelled':
      return 'Cancelado'
    case 'calm':
      return 'Todo al día'
    case 'ready':
      return 'En cola'
    case 'sleeping':
      return 'Todo tranquilo'
  }
}

/** La cara de un grupo de ejecuciones (un proyecto): la más fuerte de las que están en marcha. */
export function groupExpression(runs: Run[], now: number = Date.now()): CompanionState {
  return strongest(runs.map((r) => runExpression(r, r.stages, now))) ?? 'calm'
}

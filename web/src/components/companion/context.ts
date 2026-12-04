import { createContext, useContext } from 'react'
import type { QuotaWarning, Run } from '../../api'
import type { StreamState } from '../../useEventStream'
import type { Gesture } from './gesture'
import type { Notice, Toast } from './notices'
import type { CompanionState } from './state'
import type { ToolActivity } from './toolState'

export interface CompanionContextValue {
  expression: CompanionState
  /** «2 ejecuciones activas · 1 aprobación pendiente», para el botón y su menú. */
  summary: string
  activeRuns: Run[]
  pendingApprovals: number
  notices: Notice[]
  unread: number
  /** Marca los avisos como leídos (al abrir la campana): también da por visto el error. */
  markRead: () => void
  clearNotices: () => void
  toasts: Toast[]
  dismissToast: (id: string) => void
  streamState: StreamState
  /** El gesto de la mascota global (el bostezo al despertarse). */
  gesture: Gesture | null
  /** Alguna cuota de un CLI va justa: la mascota suda. */
  quotaTight: boolean
  /** Las cuotas que van justas (las mismas que avisan en el Dashboard y en Uso). */
  quotaWarnings?: QuotaWarning[]
  /** La última herramienta de un agente en marcha: decide la cara de Skyny un rato. */
  toolActivity?: ToolActivity | null
}

export const CompanionContext = createContext<CompanionContextValue | null>(null)

export function useCompanion(): CompanionContextValue {
  const value = useContext(CompanionContext)
  if (!value) throw new Error('useCompanion fuera de CompanionProvider')
  return value
}

// Lo que cuenta Skyny en vivo en la banda de una ejecución (SV-B): el contador de fases, el
// letrero de un reintento y el estado 3D rico según lo que está haciendo la fase activa.
import type { Run, StageRun } from '../../api'
import type { CompanionState } from './state'
import type { SkynyState } from './three/states'
import { retryMessage } from './three/transitions'

type LiveStage = Pick<StageRun, 'id' | 'attempt' | 'retry'> &
  Partial<Pick<StageRun, 'stageKey' | 'name' | 'type' | 'command' | 'agentRuns' | 'approval'>>

/** Elige un estado 3D expresivo según la fase activa, manteniendo `base` como respaldo. */
export function richRunState(
  base: CompanionState,
  run: Pick<Run, 'status' | 'currentStageRunId'>,
  stages: LiveStage[],
): SkynyState {
  if (run.status !== 'RUNNING' && base !== 'waiting') return base
  const stage = stages.find((s) => s.id === run.currentStageRunId)
  if (!stage) return base
  if (base === 'waiting') return stage.approval ? 'waiting-review' : 'waiting'
  if (base !== 'running' && base !== 'thinking') return base

  const activeAgents = stage.agentRuns?.filter((a) => !a.endedAt).length ?? 0
  if (activeAgents >= 3) return 'swarm'
  if (stage.type === 'parallel' || activeAgents === 2) return 'delegating'

  const hint = `${stage.stageKey ?? ''} ${stage.name ?? ''} ${stage.command ?? ''}`
  if (/merge/i.test(hint)) return 'merging'
  if (/deploy|release|publish/i.test(hint)) return 'deploying'
  if (/build|compile|gradle|vite|docker/i.test(hint)) return 'building'
  if (/test|vitest|junit|verify|check/i.test(hint)) return 'testing'
  if (/review|\bpr\b/i.test(hint)) return 'reviewing'
  if (/audit|lint|sec/i.test(hint)) return 'auditing'
  if (/plan|spec|design/i.test(hint)) return 'planning'
  if (/fix|heal|correct/i.test(hint)) return 'healing'
  if (/web|search|fetch|browse/i.test(hint)) return 'web-search'
  if (/code|impl|dev/i.test(hint)) return 'coding'
  return base
}

export function runLive(
  run: Pick<Run, 'status' | 'currentStageRunId'>,
  stages: Pick<StageRun, 'id' | 'attempt' | 'retry'>[],
): { progress: [number, number] | null; message?: string } {
  const index = stages.findIndex((s) => s.id === run.currentStageRunId)
  const stage = index >= 0 ? stages[index] : undefined
  // Con varias fases, el contador dice por cuál va (2/4); con una sola no aporta nada.
  const progress: [number, number] | null =
    run.status === 'RUNNING' && stage && stages.length > 1 ? [index + 1, stages.length] : null
  let message: string | undefined
  if (run.status === 'RUNNING' && stage && stage.attempt > 1)
    message =
      stage.retry && stage.retry.maxAttempts > 1
        ? retryMessage(stage.attempt - 1, stage.retry.maxAttempts - 1)
        : `INTENTO ${stage.attempt}`
  return { progress, message }
}

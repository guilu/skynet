// El estado 3D rico de Skyny según lo que está haciendo la fase activa de una ejecución (lo usa
// el Skyny flotante para seguir los workflows).
import type { Run, StageRun } from '../../api'
import type { CompanionState } from './state'
import type { SkynyState } from './three/states'

type LiveStage = Pick<StageRun, 'id' | 'attempt' | 'retry'> &
  Partial<
    Pick<
      StageRun,
      'stageKey' | 'name' | 'type' | 'command' | 'agents' | 'approval' | 'status' | 'startedAt'
    >
  >

/** Elige un estado 3D expresivo según la fase activa, manteniendo `base` como respaldo. */
export function richRunState(
  base: CompanionState,
  run: Pick<Run, 'status' | 'currentStageRunId'>,
  stages: LiveStage[],
): SkynyState {
  if (run.status !== 'RUNNING' && base !== 'waiting') return base
  // Sin fase en curso (p. ej. con agentes en paralelo), la primera que está en marcha.
  const stage =
    stages.find((s) => s.id === run.currentStageRunId) ??
    stages.find((s) => s.status === 'RUNNING' || s.status === 'STARTING')
  if (!stage) return base
  if (base === 'waiting') return stage.approval ? 'waiting-review' : 'waiting'
  if (base !== 'running' && base !== 'thinking') return base

  const activeAgents = stage.agents?.filter((a) => !a.finishedAt).length ?? 0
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

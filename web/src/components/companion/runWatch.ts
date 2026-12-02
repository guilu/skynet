// Skyny flotante y las ejecuciones en marcha: cuál sigue, cuánto lleva (el tubo que se llena) y
// lo que dice en su pantalla cuando pasa algo, para que se vea qué hacen los workflows sin salir
// de la página en la que estás.
import type { Run } from '../../api'
import type { Notice } from './notices'
import type { MicroType } from './three/Skyny3D'

/** Fases que ya no van a cambiar. */
const FINISHED = new Set(['SUCCEEDED', 'FAILED', 'CANCELLED', 'SKIPPED'])
/** Dentro de la fase en curso, el líquido avanza hacia la siguiente marca sin llegar a ella. */
const STAGE_CREEP = 0.85
/** Lo que tarda en llenar algo más de la mitad del tramo de la fase en curso. */
const STAGE_TAU_MS = 90_000

/** La ejecución que sigue Skyny: la última que arrancó de las que están en marcha. */
export function focusRun(runs: Run[]): Run | null {
  const running = runs.filter((r) => r.status === 'RUNNING')
  const pool = running.length > 0 ? running : runs
  let best: Run | null = null
  for (const run of pool) {
    const at = run.startedAt ?? run.createdAt
    if (!best || at > (best.startedAt ?? best.createdAt)) best = run
  }
  return best
}

/**
 * Cuánto lleva la ejecución, de 0 a 1: las fases terminadas más un poco de la que está en curso,
 * que va subiendo con el tiempo sin llegar a la marca siguiente hasta que termina de verdad.
 */
export function runFill(run: Pick<Run, 'stages' | 'currentStageRunId'>, now: number): number {
  const total = run.stages.length
  if (total === 0) return 0
  const done = run.stages.filter((s) => FINISHED.has(s.status)).length
  const current = run.stages.find((s) => s.id === run.currentStageRunId)
  let partial = 0
  if (current && !FINISHED.has(current.status) && current.startedAt) {
    const ms = Math.max(0, now - Date.parse(current.startedAt))
    partial = STAGE_CREEP * (1 - Math.exp(-ms / STAGE_TAU_MS))
  }
  return Math.min(1, (done + partial) / total)
}

/** El nombre corto de la ejecución: la clave del trabajo o, sin ella, el principio del id. */
export const runKey = (run: Pick<Run, 'id' | 'workItemKey'>) =>
  run.workItemKey ?? run.id.slice(0, 8)

/** Lo que dice al pasar a otra fase: «DEMO-9 FASE 2 DE 4: TESTS». */
export function phaseLine(run: Run): string | null {
  const index = run.stages.findIndex((s) => s.id === run.currentStageRunId)
  if (index < 0) return null
  const stage = run.stages[index]
  const name = stage.name ?? stage.stageKey
  const count = run.stages.length > 1 ? ` FASE ${index + 1} DE ${run.stages.length}` : ''
  return `${runKey(run)}${count}: ${name}`.toUpperCase()
}

/** Lo que dice (y el gesto que hace) cuando llega un aviso; null si no lo cuenta. */
export function noticeLine(notice: Notice): { text: string; micro: MicroType } | null {
  const key = notice.runKey
  switch (notice.kind) {
    case 'approval':
      return { text: `¡Te necesito! ${key} espera tu aprobación`, micro: 'wave' }
    case 'input':
      return { text: `${key} te pregunta algo`, micro: 'curious' }
    case 'success':
      return { text: `¡${key} listo!`, micro: 'celebrate' }
    case 'error':
      return { text: `Vaya, ${key} ha fallado`, micro: 'sigh' }
    case 'started':
      return { text: `¡A trabajar! Arranca ${key}`, micro: 'salute' }
    default:
      return null
  }
}

/** Al volver a la pestaña: lo que ha pasado mientras no estabas, o null si nada. */
export function awaySummary(notices: Notice[], since: number): string | null {
  const after = notices.filter((n) => n.at >= since)
  const count = (kind: Notice['kind']) => after.filter((n) => n.kind === kind).length
  const parts: string[] = []
  const ok = count('success')
  const bad = count('error')
  const waiting = count('approval') + count('input')
  if (ok) parts.push(ok === 1 ? '1 terminada' : `${ok} terminadas`)
  if (bad) parts.push(bad === 1 ? '1 fallida' : `${bad} fallidas`)
  if (waiting) parts.push(`${waiting} te espera${waiting === 1 ? '' : 'n'}`)
  return parts.length > 0 ? `Mientras no estabas: ${parts.join(', ')}` : null
}

// Skyny flotante y las ejecuciones en marcha: cuál sigue, cuánto lleva (el tubo que se llena) y
// lo que dice en su pantalla cuando pasa algo, para que se vea qué hacen los workflows sin salir
// de la página en la que estás.
import type { QuotaWarning, Run } from '../../api'
import { formatPercent, shortProvider } from '../usage/quotaFormat'
import type { Notice } from './notices'
import type { MicroType } from './three/Skyny3D'

/** Fases que ya no van a cambiar. */
const FINISHED = new Set(['SUCCEEDED', 'FAILED', 'CANCELLED', 'SKIPPED'])
/** Dentro de la fase en curso, el líquido avanza hacia la siguiente marca sin llegar a ella. */
const STAGE_CREEP = 0.85
/** Lo que tarda en llenar algo más de la mitad del tramo de la fase en curso. */
const STAGE_TAU_MS = 60_000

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
export function runFill(
  run: Pick<Run, 'stages' | 'currentStageRunId'> & Partial<Pick<Run, 'status'>>,
  now: number,
): number {
  const total = run.stages.length
  if (total === 0) return 0
  const done = run.stages.filter((s) => FINISHED.has(s.status)).length
  // La fase en curso: la que dice la ejecución o, si no la dice (p. ej. con agentes en paralelo),
  // la primera que ha empezado y no ha terminado.
  const current =
    run.stages.find((s) => s.id === run.currentStageRunId && !FINISHED.has(s.status)) ??
    run.stages.find((s) => !FINISHED.has(s.status) && s.startedAt)
  let partial = 0
  if (current?.startedAt) {
    const ms = Math.max(0, now - Date.parse(current.startedAt))
    partial = STAGE_CREEP * (1 - Math.exp(-ms / STAGE_TAU_MS))
    // Con varios agentes, lo que llevan hecho cuenta de verdad: 2 de 3 terminados, 2/3 de la fase.
    const agents = current.agents ?? []
    if (agents.length > 1) {
      const finished = agents.filter((a) => a.finishedAt).length
      partial = Math.max(partial, STAGE_CREEP * (finished / agents.length))
    }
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
      return {
        text: notice.spent ? `¡${key} listo! Ha gastado ${notice.spent}` : `¡${key} listo!`,
        micro: 'celebrate',
      }
    case 'error':
      return { text: `Vaya, ${key} ha fallado`, micro: 'sigh' }
    case 'started':
      return { text: `¡A trabajar! Arranca ${key}`, micro: 'salute' }
    case 'limit':
      // Pausada por la cuota, al límite o con la reserva: lo que dice el aviso, con un suspiro.
      return { text: notice.body ? `${notice.title}: ${notice.body}` : notice.title, micro: 'sigh' }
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

/** Los escalones de gasto de una ejecución en marcha que Skyny cuenta al pasarlos (US$). */
const COST_STEPS = [1, 2, 5, 10, 20, 50, 100]

/** El último escalón de gasto que ha pasado una ejecución (0 si ninguno). */
export function costStep(cost: number | null | undefined): number {
  let step = 0
  for (const s of COST_STEPS) if ((cost ?? 0) >= s) step = s
  return step
}

/** La clave de un aviso de cuota: el mismo CLI y ventana en el mismo runner es el mismo aviso. */
export const quotaKey = (w: QuotaWarning) =>
  `${w.runnerId}:${w.provider}:${w.bucket}:${w.window}:${w.reason}`

const clock = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit' })

/**
 * Lo que dice de una cuota que va justa: «Claude va justo: 92 % de 5 h, se renueva a las 16:40» o,
 * la que gasta por encima de su ritmo, «Codex va rápido: 61 % semanal».
 */
export function quotaLine(w: QuotaWarning, now: number): string {
  const name = w.label ? `${shortProvider(w.provider)} (${w.label})` : shortProvider(w.provider)
  const used = `${formatPercent(w.usedFraction)} ${w.window === 'five_hour' ? 'de 5 h' : 'semanal'}`
  const at = w.resetsAt ? Date.parse(w.resetsAt) : null
  const reset =
    at != null && at > now && at - now < 24 * 3_600_000
      ? `, se renueva a las ${clock.format(at)}`
      : ''
  return `${name} va ${w.reason === 'limit' ? 'justo' : 'rápido'}: ${used}${reset}`
}

/** La cuota más apurada: primero las que están al límite y, entre ellas, la más gastada. */
export function tightestQuota(warnings: QuotaWarning[]): QuotaWarning | null {
  let best: QuotaWarning | null = null
  for (const w of warnings) {
    const rank = (x: QuotaWarning) => (x.reason === 'limit' ? 1 : 0) + x.usedFraction / 10
    if (!best || rank(w) > rank(best)) best = w
  }
  return best
}

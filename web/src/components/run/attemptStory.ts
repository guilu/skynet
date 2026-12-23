import type { AgentRun, StageRun, StoredEvent } from '../../api'
import { formatDuration } from '../../format'
import { eventsOfAgent, messagesOf, toolCallsOf, type ToolCall } from './agentEvents'
import { checkStates } from './stageNotes'

/**
 * Lo que pasó en un intento de una fase, contado para el resumen: qué hizo el agente, qué
 * herramientas se le denegaron y qué fallos son de configuración (y no del agente), para que se
 * vea sin abrir el Detalle. Todo sale de la fase y de los eventos de sus agentes.
 */
export interface AttemptStory {
  /** Llamadas a herramientas del intento, sin las de sus subagentes. */
  tools: number
  /** Ediciones (Edit, Write, MultiEdit, NotebookEdit) y los ficheros distintos que tocaron. */
  edits: number
  files: number
  /** Herramientas que el CLI denegó por los permisos del repositorio. */
  denied: ToolCall[]
  /** El agente no pudo iniciar sesión en su CLI (login caducado o sin hacer). */
  auth: boolean
  /** El check `tests` suspendió porque el repositorio no tiene comando de verificación. */
  noTestCommand: boolean
  /** El error con el que terminó el agente, si falló y lo dijo. */
  error: string | null
}

const EDIT_TOOLS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit']

/** Mensajes con los que Claude Code avisa de que una herramienta no está permitida. */
const DENIED = [
  /permission to use \S+ (has been|was) denied/i,
  /requested permissions? to use \S+, but you haven't granted/i,
]

/** Mensajes de un CLI sin sesión iniciada. */
const AUTH = [
  /failed to authenticate/i,
  /claude auth login/i,
  /not logged in/i,
  /please run \/login/i,
  /invalid api key/i,
  /oauth token (has )?expired/i,
]

/** Lo que dice `StageChecks` cuando el repositorio no tiene comando de verificación. */
const NO_TEST_COMMAND = /no tiene comando de verificación/i

export function isDenied(call: ToolCall): boolean {
  return call.isError && call.output != null && DENIED.some((re) => re.test(call.output!))
}

export function isAuthError(text: string | null | undefined): boolean {
  return !!text && AUTH.some((re) => re.test(text))
}

function filePath(input: unknown): string | null {
  if (input == null || typeof input !== 'object') return null
  const i = input as Record<string, unknown>
  const path = i.file_path ?? i.notebook_path ?? i.path
  return typeof path === 'string' ? path : null
}

/** El texto con el que falló el agente: su error o, si no lo dice, su último mensaje. */
function errorOf(agent: AgentRun, events: StoredEvent[]): string | null {
  if (agent.status !== 'FAILED') return null
  if (agent.error) return agent.error
  return messagesOf(events).findLast((m) => m.parentToolUseId == null)?.text ?? null
}

export function attemptStory(stage: StageRun, events: StoredEvent[]): AttemptStory {
  const calls: ToolCall[] = []
  let error: string | null = null
  for (const agent of stage.agents) {
    const own = eventsOfAgent(events, agent.id)
    calls.push(...toolCallsOf(own).filter((c) => c.parentToolUseId == null))
    error = errorOf(agent, own) ?? error
  }
  const edits = calls.filter((c) => EDIT_TOOLS.includes(c.name) && !c.isError)
  const files = new Set(edits.map((c) => filePath(c.input)).filter((p) => p != null))
  return {
    tools: calls.length,
    edits: edits.length,
    files: files.size,
    denied: calls.filter(isDenied),
    auth: isAuthError(error),
    noTestCommand: checkStates(stage).some((c) => c.reasons.some((r) => NO_TEST_COMMAND.test(r))),
    error,
  }
}

/** Si lo que hizo fallar el intento se arregla en la configuración y no en el agente. */
export function failedByConfig(story: AttemptStory): boolean {
  return story.auth || story.noTestCommand || story.denied.length > 0
}

/** «18:02–18:04 · 1 min 51 s», o solo la hora si no ha terminado. */
export function attemptWhen(stage: StageRun, now: number = Date.now()): string | null {
  if (!stage.startedAt) return null
  const time = (iso: string) =>
    new Date(iso).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })
  const start = new Date(stage.startedAt).getTime()
  const end = stage.finishedAt ? new Date(stage.finishedAt).getTime() : now
  const span =
    stage.finishedAt && time(stage.finishedAt) !== time(stage.startedAt)
      ? `${time(stage.startedAt)}–${time(stage.finishedAt)}`
      : time(stage.startedAt)
  return `${span} · ${formatDuration(end - start)}`
}

/** Quién lanzó el intento: «al lanzar la ejecución», «lo pidió admin» o «reintento automático». */
export function attemptOrigin(stage: StageRun): string {
  if (stage.attempt === 1) return 'al lanzar la ejecución'
  return stage.retriedBy ? `lo pidió ${stage.retriedBy}` : 'reintento automático'
}

/** «10 ediciones en 6 ficheros», «1 edición en 1 fichero», o null sin ediciones. */
export function editsLabel(story: AttemptStory): string | null {
  if (story.edits === 0) return null
  const edits = story.edits === 1 ? '1 edición' : `${story.edits} ediciones`
  const files = story.files === 1 ? '1 fichero' : `${story.files} ficheros`
  return story.files > 0 ? `${edits} en ${files}` : edits
}

/** El motivo de un intento en pocas palabras, para la línea de un intento plegado. */
export function attemptReason(stage: StageRun, story: AttemptStory): string | null {
  if (story.auth) return 'no pudo iniciar sesión'
  if (story.noTestCommand) return 'sin comando de verificación'
  const failed = checkStates(stage).filter((c) => c.state === 'failed')
  if (failed.length > 0) return `no pasó ${failed.map((c) => c.name).join(', ')}`
  if (story.denied.length > 0)
    return story.denied.length === 1
      ? '1 herramienta denegada'
      : `${story.denied.length} herramientas denegadas`
  return null
}

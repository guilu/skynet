import type { ReactNode } from 'react'
import { Link } from 'react-router'
import type { Run, StageRun } from '../../api'
import { toolSummary, truncate } from '../../format'
import { cn } from '../../lib/cn'
import { StatusBadge } from '../StatusBadge'
import { failureOf } from './stageNotes'
import {
  attemptOrigin,
  attemptReason,
  attemptWhen,
  editsLabel,
  failedByConfig,
  type AttemptStory,
} from './attemptStory'

/** Donde se arregla lo que es de configuración: la del repositorio, en su proyecto. */
function configLink(run: Run): string | null {
  return run.projectId ? `/projects/${run.projectId}?tab=config` : null
}

function FixLink({ run, children }: { run: Run; children: ReactNode }) {
  const to = configLink(run)
  if (!to) return null
  return (
    <>
      {' '}
      <Link className="btn btn-sm btn-secondary" to={to}>
        {children}
      </Link>
    </>
  )
}

/** Aviso del último intento: falló por algo que se arregla fuera del agente. */
export function ConfigCallout({ stage, story }: { stage: StageRun; story: AttemptStory }) {
  if (stage.status !== 'FAILED' || !failedByConfig(story)) return null
  return (
    <p className="attempt-callout small" role="note">
      Este intento falló por la configuración, no por el agente. Si reintentas sin arreglarla, el
      siguiente acabará igual.
    </p>
  )
}

function Line({ mark, tone, children }: { mark: string; tone: string; children: ReactNode }) {
  return (
    <li className={cn('attempt-line', tone)}>
      <span className="attempt-mark" aria-hidden="true">
        {mark}
      </span>
      <span>{children}</span>
    </li>
  )
}

/**
 * Lo que pasó en el intento, en frases: si el agente terminó y qué cambió, si no pudo iniciar
 * sesión, qué herramientas se le denegaron y si falta el comando de verificación, con un enlace a
 * donde se arregla.
 */
export function AttemptLines({
  stage,
  story,
  run,
}: {
  stage: StageRun
  story: AttemptStory
  run: Run
}) {
  const lines: ReactNode[] = []
  const finished = stage.agents.some((a) => a.status === 'COMPLETED')
  if (finished && story.tools > 0) {
    const edits = editsLabel(story)
    lines.push(
      <Line key="done" mark="✓" tone="ok">
        El agente terminó{edits ? `: ${edits}` : ''}.
      </Line>,
    )
  }
  if (story.auth) {
    lines.push(
      <Line key="auth" mark="✗" tone="bad">
        El agente no pudo iniciar sesión en su CLI: el login caducó o no está hecho. Inicia sesión
        en el runner (<code>claude auth login</code>) y reintenta.
      </Line>,
    )
  } else if (story.error) {
    lines.push(
      <Line key="error" mark="✗" tone="bad">
        {truncate(story.error, 240)}
      </Line>,
    )
  }
  if (story.denied.length > 0) {
    const shown = story.denied.slice(0, 3)
    lines.push(
      <Line key="denied" mark="!" tone="warn">
        {story.denied.length === 1
          ? '1 herramienta denegada por los permisos del repositorio: '
          : `${story.denied.length} herramientas denegadas por los permisos del repositorio: `}
        {shown.map((call, i) => (
          <span key={call.toolUseId}>
            {i > 0 && ', '}
            {call.name} <code>{toolSummary(call.input).replace(/^: /, '')}</code>
          </span>
        ))}
        {story.denied.length > shown.length && '…'}. El agente siguió sin ellas.
        <FixLink run={run}>Permitir en el repositorio</FixLink>
      </Line>,
    )
  }
  if (story.noTestCommand) {
    lines.push(
      <Line key="tests" mark="✗" tone="bad">
        El check <strong>tests</strong> no puede pasar: el repositorio no tiene comando de
        verificación.
        <FixLink run={run}>Configurar comando</FixLink>
      </Line>,
    )
  }
  if (lines.length === 0) return null
  return (
    <ul className="attempt-lines small" aria-label={`Qué pasó en el intento ${stage.attempt}`}>
      {lines}
    </ul>
  )
}

/**
 * Un intento de la fase en su caja: número, estado, cuándo y quién lo lanzó. El último va abierto;
 * los anteriores, plegados en una línea con su motivo, se abren al pulsarlos.
 */
export function AttemptBox({
  stage,
  story,
  open,
  onToggle,
  now,
  children,
}: {
  stage: StageRun
  story: AttemptStory
  open: boolean
  onToggle: () => void
  now: number
  children: ReactNode
}) {
  const when = attemptWhen(stage, now)
  const reason = attemptReason(stage, story) ?? failureOf(stage)
  const bodyId = `attempt-${stage.id}`
  return (
    <section className={cn('attempt-box', open && 'open')} aria-label={`Intento ${stage.attempt}`}>
      <button
        type="button"
        className="attempt-head"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={onToggle}
      >
        <span className={cn('attempt-num', stage.status === 'FAILED' && 'bad')} aria-hidden="true">
          {stage.attempt}
        </span>
        <strong>Intento {stage.attempt}</strong>
        <StatusBadge status={stage.status} />
        <span className="muted small">
          {[when, open ? attemptOrigin(stage) : (reason ?? attemptOrigin(stage))]
            .filter(Boolean)
            .join(' · ')}
        </span>
        <span className="attempt-chevron muted" aria-hidden="true">
          {open ? '▾' : '▸'}
        </span>
      </button>
      {open && (
        <div className="attempt-body" id={bodyId}>
          {children}
        </div>
      )}
    </section>
  )
}

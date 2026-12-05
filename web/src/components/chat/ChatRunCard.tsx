import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { api, type Run } from '../../api'
import { formatCost, formatDuration, statusTone } from '../../format'
import { StatusBadge } from '../StatusBadge'
import { runSegments, when } from './chatFormat'

/**
 * La ficha de una ejecución que nombra Skyny (CV-B): título, estado, workflow, cuándo, cuánto duró
 * y costó, y sus fases como tramos de color. Los datos son los de la API, no los del texto.
 */
export function ChatRunCard({ runId, onNavigate }: { runId: string; onNavigate: () => void }) {
  const run = useQuery({ queryKey: ['run', runId], queryFn: () => api.run(runId) })
  if (!run.data) return null
  return <RunCardBody run={run.data} onNavigate={onNavigate} />
}

function RunCardBody({ run, onNavigate }: { run: Run; onNavigate: () => void }) {
  const start = run.startedAt ?? run.createdAt
  const duration =
    run.startedAt && run.finishedAt
      ? formatDuration(new Date(run.finishedAt).getTime() - new Date(run.startedAt).getTime())
      : null
  const title = [run.workItemKey, run.workItemTitle].filter(Boolean).join(' · ') || 'Ejecución'
  return (
    <Link to={`/runs/${run.id}`} className="chat-run" onClick={onNavigate}>
      <span className="chat-run-top">
        <strong>{title}</strong>
        <StatusBadge status={run.status} live={run.status === 'RUNNING'} />
      </span>
      <span className="chat-run-meta">
        {run.workflow && <span>{run.workflow.key}</span>}
        <span>{when(start)}</span>
        {duration && <span>{duration}</span>}
        {run.totals.costUsd != null && <span>{formatCost(run.totals.costUsd)}</span>}
      </span>
      {run.stages.length > 0 && (
        <span className="chat-run-stages">
          {runSegments(run.stages).map((seg) => (
            <span key={seg.key} className="chat-run-stage">
              <code>{seg.key}</code>
              <span className="chat-run-bars">
                {seg.parts.map((p) => (
                  <i
                    key={p.id}
                    data-tone={statusTone(p.status)}
                    title={`${p.stageKey}: ${p.status.toLowerCase()}`}
                  />
                ))}
              </span>
            </span>
          ))}
        </span>
      )}
    </Link>
  )
}

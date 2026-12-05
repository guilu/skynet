import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { api, type ApprovalSummary } from '../../api'
import { usePendingApprovals } from '../approval/usePendingApprovals'
import { Button } from '../ui/Button'
import { Icon } from '../icons/Icon'
import { sayOnScouter } from './scouter'

const RISK: Record<ApprovalSummary['risk'], string> = {
  LOW: 'Riesgo bajo',
  MEDIUM: 'Riesgo medio',
  HIGH: 'Riesgo alto',
}

/**
 * Aprobar desde Skyny: al tocar el Skyny flotante mientras algo espera tu aprobación, sale este
 * panel junto a él con lo que se pide, su riesgo y dos botones: «Aprobar» (si es de riesgo alto,
 * pide confirmarlo) y «Ver», que abre la aprobación con su evidencia. Para rechazar o pedir
 * cambios hace falta un comentario: eso se hace en la página de la aprobación.
 */
export function SkynyApproval({
  side,
  above,
  onClose,
}: {
  side: 'left' | 'right'
  above: boolean
  onClose: () => void
}) {
  const pending = usePendingApprovals()
  const list = pending.data ?? []
  const [index, setIndex] = useState(0)
  const [confirming, setConfirming] = useState(false)
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const approval = list[Math.min(index, list.length - 1)]
  const approve = useMutation({
    mutationFn: (id: string) => api.decideApproval(id, 'APPROVE'),
    onSuccess: (_view, id) => {
      sayOnScouter('¡Gracias! Sigo con ello.', undefined, 'celebrate')
      setConfirming(false)
      void queryClient.invalidateQueries({ queryKey: ['approvals'] })
      const decided = list.find((a) => a.id === id)
      if (decided) void queryClient.invalidateQueries({ queryKey: ['run', decided.workflowRunId] })
      if (list.length <= 1) onClose()
    },
  })
  if (!approval) return null

  const who = approval.origin.workItem.key
  const stage = approval.origin.stage.name ?? approval.origin.stage.key
  const high = approval.risk === 'HIGH'
  return (
    <section
      className="skyny-approval"
      data-side={side}
      data-above={above || undefined}
      aria-label="Aprobación pendiente"
    >
      <header>
        <strong>
          {who} · {stage}
        </strong>
        <button
          type="button"
          className="skyny-approval-close"
          aria-label="Cerrar"
          onClick={onClose}
        >
          <Icon name="close" size={14} />
        </button>
      </header>
      <p className="skyny-approval-action">{approval.action}</p>
      <p className="skyny-approval-meta">
        <span data-risk={approval.risk}>{RISK[approval.risk]}</span>
        {list.length > 1 && (
          <span>
            {index + 1} de {list.length}
            <button
              type="button"
              className="skyny-approval-next"
              aria-label="Siguiente aprobación"
              onClick={() => {
                setIndex((i) => (i + 1) % list.length)
                setConfirming(false)
              }}
            >
              <Icon name="chevron-right" size={14} />
            </button>
          </span>
        )}
      </p>
      {approve.isError && <p className="skyny-approval-error">No se ha podido aprobar.</p>}
      <div className="skyny-approval-actions">
        <Button
          size="sm"
          variant={confirming ? 'danger' : 'success'}
          disabled={approve.isPending}
          onClick={() => {
            if (high && !confirming) setConfirming(true)
            else approve.mutate(approval.id)
          }}
        >
          {confirming ? 'Sí, aprobar' : 'Aprobar'}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => {
            onClose()
            void navigate(`/approvals/${approval.id}`)
          }}
        >
          Ver
        </Button>
      </div>
      {confirming && <p className="skyny-approval-hint">Es de riesgo alto: confírmalo.</p>}
    </section>
  )
}

import { useEffect, useState, type CSSProperties } from 'react'
import { useNavigate } from 'react-router'
import type { Run } from '../../api'
import { Companion } from './Companion'
import type { Notice } from './notices'
import { runKey } from './runWatch'
import { COMPANION_STATES, runExpression, type CompanionState } from './state'

/** Como mucho tantos mini Skyny a la vez: con más, el último dice cuántos faltan. */
const MAX_MINIS = 6
/** Lo que tarda en irse un mini Skyny cuando su ejecución termina (cae o salta y se va). */
const LEAVE_MS = 2_400
const MINI_SIZE = 52
/** Separación entre mini Skyny, en grados, a lo largo del arco. */
const STEP_DEG = 34

interface Leaving {
  id: string
  key: string
  state: CompanionState
  until: number
}

const label = (state: CompanionState) =>
  COMPANION_STATES.find((s) => s.state === state)?.label ?? ''

/**
 * Los mini Skyny que orbitan alrededor del flotante: uno por cada ejecución en marcha que no es
 * la que sigue él, con la cara y el color de su estado. Van en un arco del lado que mira al centro
 * de la pantalla (`toward`, en grados), para no salirse por los bordes, y se mecen despacio. Tocarlo abre su ejecución. Cuando una
 * termina, su mini Skyny se despide: si falla, se pone rojo y cae; si sale bien, salta y se va.
 */
export function SkynyOrbit({
  runs,
  notices,
  now,
  toward = 180,
}: {
  runs: Run[]
  notices: Notice[]
  now: number
  /** Hacia dónde abre el arco (0 = derecha, 90 = abajo, 180 = izquierda, 270 = arriba). */
  toward?: number
}) {
  const navigate = useNavigate()
  // Las que estaban y ya no: se despiden con la cara de cómo terminaron (lo dice su aviso).
  const ids = runs.map((r) => r.id).join(',')
  const [shown, setShown] = useState<{ ids: string; runs: Run[] }>({ ids, runs })
  const [leaving, setLeaving] = useState<Leaving[]>([])
  if (shown.ids !== ids) {
    const gone = shown.runs.filter((r) => !runs.some((n) => n.id === r.id))
    setShown({ ids, runs })
    if (gone.length > 0) {
      const at = now
      setLeaving((list) => [
        ...list.filter((l) => l.until > at),
        ...gone.map((r) => {
          const kind = notices.find((n) => n.runId === r.id)?.kind
          const state: CompanionState =
            kind === 'error' ? 'error' : kind === 'success' ? 'success' : 'cancelled'
          return { id: r.id, key: runKey(r), state, until: at + LEAVE_MS }
        }),
      ])
    }
  }
  useEffect(() => {
    if (leaving.length === 0) return
    const timer = window.setTimeout(
      () => setLeaving((list) => list.filter((l) => l.until > Date.now())),
      LEAVE_MS,
    )
    return () => window.clearTimeout(timer)
  }, [leaving])

  const minis = [
    ...runs.map((r) => ({
      id: r.id,
      key: runKey(r),
      state: runExpression(r, r.stages, now),
      leaving: false,
    })),
    ...leaving.map((l) => ({ id: l.id, key: l.key, state: l.state, leaving: true })),
  ]
  if (minis.length === 0) return null
  const extra = minis.length > MAX_MINIS ? minis.length - (MAX_MINIS - 1) : 0
  const visible = extra ? minis.slice(0, MAX_MINIS - 1) : minis
  const count = visible.length + (extra ? 1 : 0)
  const angle = (i: number) => `${toward + (i - (count - 1) / 2) * STEP_DEG}deg`

  return (
    <div className="skyny-orbit" aria-label="Otras ejecuciones en marcha" role="group">
      {visible.map((m, i) => (
        <button
          key={m.id}
          type="button"
          className="skyny-mini"
          data-leaving={m.leaving ? m.state : undefined}
          style={{ '--i': i, '--angle': angle(i) } as CSSProperties}
          aria-label={`${m.key}: ${label(m.state)}`}
          title={`${m.key} · ${label(m.state)}`}
          onClick={() => void navigate(`/runs/${m.id}`)}
        >
          <span className="skyny-mini-body">
            <Companion state={m.state} size={MINI_SIZE} still />
          </span>
        </button>
      ))}
      {extra > 0 && (
        <button
          type="button"
          className="skyny-mini skyny-mini-more"
          style={{ '--i': count - 1, '--angle': angle(count - 1) } as CSSProperties}
          aria-label={`${extra} ejecuciones más`}
          title={`${extra} más`}
          onClick={() => void navigate('/runs')}
        >
          <span className="skyny-mini-body">+{extra}</span>
        </button>
      )}
    </div>
  )
}

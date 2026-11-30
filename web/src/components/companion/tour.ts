// Modo paseo del Skyny flotante: con todo tranquilo un rato, va enseñando sus estados uno a uno
// (sin repetir hasta haberlos enseñado todos) y dice en el scouter cuál es y para qué sirve, para
// que se lea como una demostración y no como algo que está pasando de verdad.
import { useEffect, useState } from 'react'
import { STATES_META, type SkynyState } from './three/states'

/** Lo que tiene que estar todo tranquilo antes de empezar el paseo. */
export const TOUR_IDLE_MS = 20_000
/** Lo que se queda en cada estado del paseo. */
export const TOUR_STEP_MS = 7_000

export interface TourStop {
  state: SkynyState
  label: string
  when: string
}

/** Los estados que enseña: todos menos el reposo, que es donde ya está. */
export const TOUR_STOPS: TourStop[] = STATES_META.filter((m) => m.state !== 'calm').map(
  ({ state, label, when }) => ({ state, label, when }),
)

/**
 * Un mazo barajado (Fisher-Yates) con todos los estados. Si `last` es el primero, lo manda al
 * final: al empezar un mazo nuevo no repite el último del anterior.
 */
export function shuffledDeck(
  stops: TourStop[] = TOUR_STOPS,
  last: SkynyState | null = null,
  random: () => number = Math.random,
): TourStop[] {
  const deck = [...stops]
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[deck[i], deck[j]] = [deck[j], deck[i]]
  }
  if (deck.length > 1 && deck[0].state === last) deck.push(deck.shift()!)
  return deck
}

/**
 * La parada del paseo en la que está Skyny, o null si no hay paseo. Arranca cuando `enabled`
 * lleva `idleMs` seguido a true y cambia cada `stepMs`. Se corta en cuanto `enabled` pasa a
 * false (llega un evento de verdad, lo tocas…) y cualquier cambio de `resetKey` vuelve a
 * empezar la espera.
 */
export function useStateTour(
  enabled: boolean,
  resetKey: unknown = 0,
  idleMs = TOUR_IDLE_MS,
  stepMs = TOUR_STEP_MS,
): TourStop | null {
  const [stop, setStop] = useState<TourStop | null>(null)
  const [run, setRun] = useState({ enabled, resetKey })
  if (run.enabled !== enabled || run.resetKey !== resetKey) {
    setRun({ enabled, resetKey })
    setStop(null)
  }
  useEffect(() => {
    if (!enabled) return
    let deck: TourStop[] = []
    let last: SkynyState | null = null
    let timer: ReturnType<typeof setTimeout>
    const next = () => {
      if (deck.length === 0) deck = shuffledDeck(TOUR_STOPS, last)
      const shown = deck.shift()!
      last = shown.state
      setStop(shown)
      timer = setTimeout(next, stepMs)
    }
    timer = setTimeout(next, idleMs)
    return () => clearTimeout(timer)
  }, [enabled, resetKey, idleMs, stepMs])
  return enabled ? stop : null
}

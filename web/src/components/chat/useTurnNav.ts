import { useCallback, useEffect, useState, type RefObject } from 'react'
import type { ChatFolds } from './ChatMessages'

/** Lo que tiene que subir una pregunta para contar como la que se está leyendo. */
const READING_TOP = 80

/** A partir de cuánto por debajo se ofrece «Ir a la última». */
const FAR_FROM_END = 320

/**
 * Moverse por una conversación larga (CV-A): qué intercambio se está leyendo, ir a uno (y
 * desplegarlo), saltar con Alt+↑/↓ y saber si se está lejos del final.
 */
export function useTurnNav(
  container: RefObject<HTMLElement | null>,
  turnIds: string[],
  folds: ChatFolds,
  enabled: boolean,
) {
  const [current, setCurrent] = useState(0)
  const [far, setFar] = useState(false)
  const key = turnIds.join(',')

  const measure = useCallback(() => {
    const box = container.current
    if (!box) return
    const top = box.getBoundingClientRect().top
    let reading = 0
    box.querySelectorAll<HTMLElement>('[data-turn]').forEach((el, i) => {
      if (el.getBoundingClientRect().top - top <= READING_TOP) reading = i
    })
    setCurrent(reading)
    setFar(box.scrollHeight - box.scrollTop - box.clientHeight > FAR_FROM_END)
  }, [container])

  useEffect(() => {
    const box = container.current
    if (!enabled || !box) return
    measure()
    box.addEventListener('scroll', measure, { passive: true })
    return () => box.removeEventListener('scroll', measure)
  }, [container, enabled, measure, key])

  const go = useCallback(
    (index: number) => {
      const id = turnIds[index]
      const box = container.current
      if (!id || !box) return
      folds.set(id, false)
      // Después de desplegarlo, para que el salto cuente con su alto de verdad.
      requestAnimationFrame(() => {
        box
          .querySelector(`[data-turn="${CSS.escape(id)}"]`)
          ?.scrollIntoView?.({ block: 'start', behavior: 'smooth' })
      })
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [container, key, folds],
  )

  const last = () => {
    const box = container.current
    box?.scrollTo?.({ top: box.scrollHeight, behavior: 'smooth' })
  }

  useEffect(() => {
    if (!enabled) return
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return
      e.preventDefault()
      go(Math.max(0, Math.min(turnIds.length - 1, current + (e.key === 'ArrowUp' ? -1 : 1))))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, current, go, key])

  return { current, far, go, last }
}

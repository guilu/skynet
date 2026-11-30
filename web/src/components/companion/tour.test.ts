import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { shuffledDeck, TOUR_IDLE_MS, TOUR_STEP_MS, TOUR_STOPS, useStateTour } from './tour'

describe('mazo del modo paseo', () => {
  it('tiene todos los estados menos el reposo, sin repetir', () => {
    const deck = shuffledDeck()
    expect(deck).toHaveLength(TOUR_STOPS.length)
    expect(new Set(deck.map((s) => s.state)).size).toBe(TOUR_STOPS.length)
    expect(deck.some((s) => s.state === 'calm')).toBe(false)
    expect(TOUR_STOPS.every((s) => s.label && s.when)).toBe(true)
  })

  it('un mazo nuevo no empieza por el último del anterior', () => {
    // Con random = 0.999… el barajado deja el orden de partida: el primero sería el último.
    const first = shuffledDeck(TOUR_STOPS, null, () => 0.9999)[0]
    const deck = shuffledDeck(TOUR_STOPS, first.state, () => 0.9999)
    expect(deck[0].state).not.toBe(first.state)
    expect(deck.at(-1)!.state).toBe(first.state)
  })
})

describe('useStateTour', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('espera a que todo esté tranquilo, cambia cada poco y enseña todos antes de repetir', () => {
    const { result } = renderHook(() => useStateTour(true))
    act(() => void vi.advanceTimersByTime(TOUR_IDLE_MS - 1))
    expect(result.current).toBeNull()
    act(() => void vi.advanceTimersByTime(1))
    const seen = [result.current!.state]
    for (let i = 1; i < TOUR_STOPS.length; i++) {
      act(() => void vi.advanceTimersByTime(TOUR_STEP_MS))
      seen.push(result.current!.state)
    }
    expect(new Set(seen).size).toBe(TOUR_STOPS.length)
  })

  it('se corta al momento con un evento de verdad y vuelve a esperar', () => {
    const { result, rerender } = renderHook(({ on }) => useStateTour(on), {
      initialProps: { on: true },
    })
    act(() => void vi.advanceTimersByTime(TOUR_IDLE_MS))
    expect(result.current).not.toBeNull()
    rerender({ on: false })
    expect(result.current).toBeNull()
    rerender({ on: true })
    expect(result.current).toBeNull()
    act(() => void vi.advanceTimersByTime(TOUR_IDLE_MS))
    expect(result.current).not.toBeNull()
  })

  it('tocarlo (otra resetKey) lo corta y vuelve a contar la espera', () => {
    const { result, rerender } = renderHook(({ key }) => useStateTour(true, key), {
      initialProps: { key: 0 },
    })
    act(() => void vi.advanceTimersByTime(TOUR_IDLE_MS))
    expect(result.current).not.toBeNull()
    rerender({ key: 1 })
    expect(result.current).toBeNull()
    act(() => void vi.advanceTimersByTime(TOUR_IDLE_MS - 1))
    expect(result.current).toBeNull()
  })
})

import { beforeEach, describe, expect, it } from 'vitest'
import { SKYNY_QUIPS, resetQuips } from './gesture'
import { MOOD_QUIPS, YAWN_MS, moodOf, resetMoodQuips, takeMoodQuip } from './mood'

// 2026-12-07 es lunes; el 11, viernes; el 12, sábado.
const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 30)

describe('el humor de Skyny según la hora', () => {
  beforeEach(() => {
    resetMoodQuips()
    resetQuips()
  })

  it('mañana, tarde, noche, madrugada, viernes por la tarde y fin de semana', () => {
    expect(moodOf(at(7, 9))).toBe('morning')
    expect(moodOf(at(7, 16))).toBe('afternoon')
    expect(moodOf(at(7, 22))).toBe('evening')
    expect(moodOf(at(7, 3))).toBe('night')
    expect(moodOf(at(11, 11))).toBe('morning')
    expect(moodOf(at(11, 17))).toBe('friday')
    expect(moodOf(at(12, 12))).toBe('weekend')
    expect(moodOf(at(12, 2))).toBe('night')
  })

  it('de noche bosteza más a menudo que por la mañana', () => {
    expect(YAWN_MS.night).toBeLessThan(YAWN_MS.afternoon)
    expect(YAWN_MS.afternoon).toBeLessThan(YAWN_MS.morning)
  })

  it('al tocarlo alterna una frase de su humor y un truco de la web', () => {
    const morning = at(7, 9)
    expect(takeMoodQuip(morning)).toBe(MOOD_QUIPS.morning[0])
    expect(takeMoodQuip(morning)).toBe(SKYNY_QUIPS[0])
    expect(takeMoodQuip(morning)).toBe(MOOD_QUIPS.morning[1])
    expect(takeMoodQuip(at(7, 3))).toBe(SKYNY_QUIPS[1])
    expect(takeMoodQuip(at(7, 3))).toBe(MOOD_QUIPS.night[2])
  })
})

import { describe, expect, it } from 'vitest'
import { dayOf, daySummaryLine, greeting } from './daySummary'

describe('resumen del día de Skyny', () => {
  it('saluda según la hora', () => {
    expect(greeting(9)).toBe('¡Buenos días!')
    expect(greeting(16)).toBe('¡Buenas tardes!')
    expect(greeting(22)).toBe('¡Buenas noches!')
    expect(greeting(3)).toBe('¡Buenas noches!')
  })

  it('cuenta las últimas 24 h, lo que gastó y lo que hay ahora', () => {
    expect(
      daySummaryLine({
        hour: 9,
        metrics: { succeeded: 5, failed: 1, costUsd: 0.84 },
        pending: 2,
        active: 1,
      }),
    ).toBe('¡Buenos días! En 24 h: 5 terminadas, 1 fallida, 0,84 US$. Te esperan 2, 1 en marcha.')
    expect(
      daySummaryLine({
        hour: 16,
        metrics: { succeeded: 1, failed: 0, costUsd: null },
        pending: 1,
        active: 0,
      }),
    ).toBe('¡Buenas tardes! En 24 h: 1 terminada. Te espera 1.')
    expect(
      daySummaryLine({
        hour: 16,
        metrics: { succeeded: 0, failed: 0, costUsd: 0 },
        pending: 0,
        active: 3,
      }),
    ).toBe('¡Buenas tardes! 3 en marcha.')
  })

  it('sin nada que contar (o sin métricas), todo tranquilo', () => {
    expect(daySummaryLine({ hour: 22, metrics: null, pending: 0, active: 0 })).toBe(
      '¡Buenas noches! Todo tranquilo.',
    )
  })

  it('el día va en la hora local', () => {
    expect(dayOf(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05')
  })
})

import { describe, expect, it } from 'vitest'
import type { ChatProvider, UsageWindows } from '../../api'
import { answeredBy, choiceLabel } from './chatContext'
import { quotaLine, unavailable } from './modelFormat'

const provider = (over: Partial<ChatProvider> = {}): ChatProvider => ({
  id: 'claude-code',
  name: 'Claude Code',
  available: true,
  pause: null,
  defaultModel: 'haiku',
  models: [{ id: 'haiku', name: 'Haiku' }],
  ...over,
})

describe('El selector del modelo', () => {
  it('dice el proveedor corto y el modelo', () => {
    expect(choiceLabel('claude-code', 'sonnet')).toBe('Claude · Sonnet')
    expect(choiceLabel('codex', 'gpt-5.5')).toBe('Codex · gpt-5.5')
    expect(choiceLabel('codex', 'default')).toBe('Codex · Por defecto')
  })

  it('una respuesta dice su modelo, y el proveedor si no es Claude', () => {
    expect(answeredBy({ provider: 'claude-code', model: 'opus' }, 'haiku')).toBe('Opus')
    expect(answeredBy({ provider: 'codex', model: 'gpt-5.5' })).toBe('Codex · gpt-5.5')
    // Las de antes de CV-C no lo guardan: el de la conversación.
    expect(answeredBy({}, 'sonnet')).toBe('Sonnet')
  })

  it('lo gastado: el runner que más lleva en cada ventana, sin datos viejos', () => {
    const w = (runner: string, window: string, usedFraction: number, stale = false) =>
      ({ provider: 'claude-code', window, usedFraction, stale, runner }) as never
    const windows = {
      runners: [
        { id: 'a', name: 'a', windows: [w('a', 'five_hour', 0.3), w('a', 'seven_day', 0.9, true)] },
        { id: 'b', name: 'b', windows: [w('b', 'five_hour', 0.42), w('b', 'seven_day', 0.18)] },
      ],
    } as UsageWindows
    expect(quotaLine(windows, 'claude-code')).toBe('5 h 42 % · semana 18 %')
    expect(quotaLine(windows, 'codex')).toBeNull()
    expect(quotaLine(undefined, 'claude-code')).toBeNull()
  })

  it('no deja elegir un proveedor en pausa o sin runner, y dice por qué', () => {
    const now = Date.parse('2026-12-06T10:00:00Z')
    expect(unavailable(provider(), now)).toBeNull()
    expect(unavailable(provider({ available: false }), now)).toBe('Sin runner del chat en línea')
    expect(
      unavailable(
        provider({ pause: { window: 'five_hour', resetsAt: '2026-12-06T12:40:00Z' } }),
        now,
      ),
    ).toMatch(/^En pausa hasta las \d\d:40 \(ventana de 5 h\)$/)
    expect(unavailable(provider({ pause: { window: 'seven_day', resetsAt: null } }), now)).toBe(
      'En pausa: cuota agotada (semana)',
    )
  })
})

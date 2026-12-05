import { describe, expect, it } from 'vitest'
import type { ChatMessage } from '../../api'
import { countLines, firstLine, isLong, splitTurns, statusWordTone } from './chatFormat'

const m = (id: string, author: ChatMessage['author'], body = id) =>
  ({ id, author, body, cards: [] }) as unknown as ChatMessage

describe('El formato de la conversación', () => {
  it('agrupa los mensajes en intercambios: cada pregunta abre uno', () => {
    const turns = splitTurns([
      m('s0', 'SKYNY'),
      m('u1', 'USER'),
      m('s1', 'SKYNY'),
      m('s2', 'SKYNY'),
      m('u2', 'USER'),
    ])
    expect(turns.map((t) => [t.id, t.question?.id ?? null, t.answers.map((a) => a.id)])).toEqual([
      ['s0', null, ['s0']],
      ['u1', 'u1', ['s1', 's2']],
      ['u2', 'u2', []],
    ])
  })

  it('la primera línea, sin marcas de markdown', () => {
    expect(firstLine('\n### Qué **pasó** con [AKA-4](/runs/1)\nmás')).toBe('Qué pasó con AKA-4')
    expect(firstLine('- `revisar` falló')).toBe('revisar falló')
  })

  it('una respuesta es larga por líneas o por texto', () => {
    expect(countLines('a\n\nb\n')).toBe(2)
    expect(isLong(Array.from({ length: 15 }, (_, i) => `línea ${i}`).join('\n'))).toBe(true)
    expect(isLong('x'.repeat(1500))).toBe(true)
    expect(isLong('corta')).toBe(false)
  })

  it('reconoce las palabras de estado sueltas', () => {
    expect(statusWordTone('FALLÓ')).toBe('bad')
    expect(statusWordTone('FAILED')).toBe('bad')
    expect(statusWordTone(' completado ')).toBe('ok')
    expect(statusWordTone('en marcha')).toBe('active')
    expect(statusWordTone('cancelada')).toBe('neutral')
    expect(statusWordTone('Revisión de seguridad')).toBeNull()
  })
})

import { describe, expect, it } from 'vitest'
import type { ChatMessage } from '../../api'
import type { StageRun } from '../../api'
import {
  countLines,
  firstLine,
  isLong,
  linkedRuns,
  runSegments,
  splitLead,
  splitTurns,
  statusWordTone,
  when,
} from './chatFormat'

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

  it('saca las ejecuciones enlazadas, sin repetir y como mucho dos', () => {
    const a = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    const b = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
    const c = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
    expect(
      linkedRuns(
        `[AKA-4](/runs/${a}), [otra](/runs/${a}?main=detail), [b](/runs/${b}) y [c](/runs/${c})`,
      ),
    ).toEqual([a, b])
    expect(linkedRuns('sin enlaces /runs/x')).toEqual([])
  })

  it('agrupa las fases hijas de una paralela en un tramo', () => {
    const stage = (stageKey: string, children: string[] = []) =>
      ({ id: stageKey, stageKey, children, status: 'SUCCEEDED' }) as unknown as StageRun
    const segments = runSegments([
      stage('revisar', ['seguridad', 'tests']),
      stage('seguridad'),
      stage('tests'),
      stage('informe'),
    ])
    expect(segments.map((s) => [s.key, s.parts.map((p) => p.stageKey)])).toEqual([
      ['revisar', ['seguridad', 'tests']],
      ['informe', ['informe']],
    ])
  })

  it('dice cuándo con «hoy» y «ayer»', () => {
    const now = new Date(2026, 11, 5, 14, 0)
    expect(when(new Date(2026, 11, 5, 9, 5).toISOString(), now)).toBe('hoy, 9:05')
    expect(when(new Date(2026, 11, 4, 23, 42).toISOString(), now)).toBe('ayer, 23:42')
    expect(when(new Date(2026, 11, 1, 10, 0).toISOString(), now)).toMatch(/^1 dic, 10:00$/)
  })

  it('separa el primer bloque del resto', () => {
    expect(splitLead('Falló.\n\n### Qué pasó\n- algo')).toEqual(['Falló.', '### Qué pasó\n- algo'])
    expect(splitLead('Solo una.')).toEqual(['Solo una.', ''])
  })
})

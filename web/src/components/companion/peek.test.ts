import { describe, expect, it } from 'vitest'
import runPage from '../../../../fixtures/contracts/run-page.json'
import type { Run, StageRun } from '../../api'
import { groupExpression, peekText } from './peek'

const NOW = Date.parse('2026-10-05T10:00:00Z')
const running = runPage.items[0] as unknown as Run

function run(more: Partial<Run> = {}): Run {
  return { ...running, ...more }
}

function withStage(more: Partial<StageRun>): Run {
  return run({ stages: [{ ...running.stages[0], ...more }] })
}

describe('Bocadillo de la mascota', () => {
  it('cuenta las aprobaciones cuando espera', () => {
    expect(peekText('waiting', 1)).toBe('1 aprobación te espera')
    expect(peekText('waiting', 3)).toBe('3 aprobaciones te esperan')
    expect(peekText('waiting', 0)).toBe('Te necesito')
  })

  it('anima cuando hay trabajo y avisa de los fallos', () => {
    expect(peekText('running', 0)).toBe('¡Todo en marcha! 🚀')
    expect(peekText('thinking', 0)).toBe('¡Todo en marcha! 🚀')
    expect(peekText('error', 0)).toBe('Algo ha fallado')
    expect(peekText('calm', 0)).toBe('Todo al día')
    expect(peekText('ready', 0)).toBe('En cola')
  })
})

describe('Cara de un grupo de ejecuciones', () => {
  it('sin ejecuciones está en reposo', () => {
    expect(groupExpression([], NOW)).toBe('calm')
  })

  it('toma la cara más fuerte', () => {
    const waiting = withStage({ status: 'WAITING_FOR_APPROVAL', agents: [] })
    expect(groupExpression([running], NOW)).toBe('running')
    expect(groupExpression([running, waiting], NOW)).toBe('waiting')
  })
})

import { describe, expect, it } from 'vitest'
import type { Run, StageRun } from '../../api'
import type { Notice } from './notices'
import { awaySummary, focusRun, noticeLine, phaseLine, runFill } from './runWatch'

const stage = (id: string, status: StageRun['status'], extra: Partial<StageRun> = {}) =>
  ({ id, stageKey: id, name: null, status, startedAt: null, ...extra }) as StageRun

const run = (id: string, extra: Partial<Run> = {}) =>
  ({
    id,
    workItemKey: null,
    status: 'RUNNING',
    createdAt: '2026-12-01T10:00:00Z',
    startedAt: '2026-12-01T10:00:00Z',
    currentStageRunId: null,
    stages: [],
    ...extra,
  }) as Run

const notice = (kind: Notice['kind'], at = 0) =>
  ({ id: `${kind}${at}`, kind, runKey: 'DEMO-9', at }) as Notice

describe('ejecución que sigue Skyny', () => {
  it('la última que arrancó de las que están en marcha; sin ninguna, nada', () => {
    const older = run('a', { startedAt: '2026-12-01T09:00:00Z' })
    const newer = run('b', { startedAt: '2026-12-01T11:00:00Z' })
    const pending = run('c', {
      status: 'PENDING',
      startedAt: null,
      createdAt: '2026-12-01T12:00:00Z',
    })
    expect(focusRun([older, newer, pending])?.id).toBe('b')
    expect(focusRun([pending])?.id).toBe('c')
    expect(focusRun([])).toBeNull()
  })

  it('el tubo cuenta las fases hechas y avanza en la actual sin llegar a la siguiente', () => {
    const start = Date.parse('2026-12-01T10:00:00Z')
    const r = run('a', {
      currentStageRunId: 's2',
      stages: [
        stage('s1', 'SUCCEEDED'),
        stage('s2', 'RUNNING', { startedAt: '2026-12-01T10:00:00Z' }),
        stage('s3', 'PENDING'),
        stage('s4', 'PENDING'),
      ],
    })
    expect(runFill(r, start)).toBe(0.25)
    const later = runFill(r, start + 60_000)
    expect(later).toBeGreaterThan(0.25)
    expect(runFill(r, start + 10 * 3_600_000)).toBeLessThan(0.5)
    expect(runFill(run('x'), start)).toBe(0)
  })

  it('al cambiar de fase dice cuál es y por dónde va', () => {
    const r = run('abcdef123456', {
      workItemKey: 'DEMO-9',
      currentStageRunId: 's2',
      stages: [stage('s1', 'SUCCEEDED'), stage('s2', 'RUNNING', { name: 'Tests' })],
    })
    expect(phaseLine(r)).toBe('DEMO-9 FASE 2 DE 2: TESTS')
    expect(phaseLine({ ...r, workItemKey: null, stages: [r.stages[1]] })).toBe('ABCDEF12: TESTS')
    expect(phaseLine({ ...r, currentStageRunId: null })).toBeNull()
  })

  it('cuenta los avisos con un gesto, y resume lo que pasó mientras no estabas', () => {
    expect(noticeLine(notice('approval'))).toEqual({
      text: '¡Te necesito! DEMO-9 espera tu aprobación',
      micro: 'wave',
    })
    expect(noticeLine(notice('success'))?.micro).toBe('celebrate')
    expect(noticeLine(notice('error'))?.micro).toBe('sigh')
    expect(noticeLine(notice('limit'))).toBeNull()
    const list = [
      notice('success', 5),
      notice('success', 6),
      notice('error', 7),
      notice('approval', 8),
      notice('success', 1),
    ]
    expect(awaySummary(list, 5)).toBe('Mientras no estabas: 2 terminadas, 1 fallida, 1 te espera')
    expect(awaySummary(list, 100)).toBeNull()
  })
})

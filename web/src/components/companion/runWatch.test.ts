import { describe, expect, it } from 'vitest'
import type { QuotaWarning, Run, StageRun } from '../../api'
import type { Notice } from './notices'
import {
  awaySummary,
  costStep,
  focusRun,
  noticeLine,
  phaseLine,
  quotaLine,
  runFill,
  tightestQuota,
} from './runWatch'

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

  it('sin fase en curso marcada usa la que ha empezado; con agentes en paralelo, los terminados', () => {
    const start = Date.parse('2026-12-01T10:00:00Z')
    const agent = (finishedAt: string | null) => ({ finishedAt })
    const r = run('a', {
      currentStageRunId: null,
      stages: [
        stage('s1', 'RUNNING', {
          startedAt: '2026-12-01T10:00:00Z',
          agents: [agent('x'), agent('y'), agent(null)] as StageRun['agents'],
        }),
        stage('s2', 'PENDING'),
      ],
    })
    // 2 de 3 agentes: 0,85 × 2/3 de la primera de dos fases.
    expect(runFill(r, start + 1_000)).toBeCloseTo((0.85 * 2) / 3 / 2, 3)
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
    expect(noticeLine({ ...notice('success'), spent: '0,42 US$ · 14 % de 5 h' })?.text).toBe(
      '¡DEMO-9 listo! Ha gastado 0,42 US$ · 14 % de 5 h',
    )
    expect(
      noticeLine({
        ...notice('limit'),
        title: 'Pausada por la cuota de Claude Code',
        body: 'DEMO-9 · sigue a las 16:04',
      }),
    ).toEqual({
      text: 'Pausada por la cuota de Claude Code: DEMO-9 · sigue a las 16:04',
      micro: 'sigh',
    })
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

describe('Skyny y la cuota', () => {
  const warning = (extra: Partial<QuotaWarning> = {}) =>
    ({
      runnerId: 'w1',
      provider: 'claude-code',
      bucket: 'default',
      label: null,
      window: 'five_hour',
      usedFraction: 0.92,
      pace: null,
      resetsAt: null,
      reason: 'limit',
      ...extra,
    }) as QuotaWarning

  it('dice cómo va una cuota justa y, si es hoy, a qué hora se renueva', () => {
    const now = Date.parse('2026-12-04T10:00:00Z')
    expect(quotaLine(warning(), now)).toBe('Claude va justo: 92 % de 5 h')
    const at = '2026-12-04T12:30:00Z'
    const clock = new Date(at).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })
    expect(quotaLine(warning({ resetsAt: at }), now)).toBe(
      `Claude va justo: 92 % de 5 h, se renueva a las ${clock}`,
    )
    expect(
      quotaLine(
        warning({ provider: 'codex', window: 'seven_day', reason: 'pace', usedFraction: 0.61 }),
        now,
      ),
    ).toBe('Codex va rápido: 61 % semanal')
    expect(quotaLine(warning({ resetsAt: '2026-12-06T10:00:00Z' }), now)).toBe(
      'Claude va justo: 92 % de 5 h',
    )
  })

  it('el gasto de una ejecución va por escalones: 1, 2, 5, 10… US$', () => {
    expect(costStep(null)).toBe(0)
    expect(costStep(0.99)).toBe(0)
    expect(costStep(1)).toBe(1)
    expect(costStep(4.2)).toBe(2)
    expect(costStep(12)).toBe(10)
    expect(costStep(500)).toBe(100)
  })

  it('la más apurada: antes las que están al límite que las que van rápido', () => {
    const pace = warning({ reason: 'pace', usedFraction: 0.99 })
    const limit = warning({ provider: 'codex', usedFraction: 0.91 })
    const worse = warning({ provider: 'antigravity', usedFraction: 0.97 })
    expect(tightestQuota([pace, limit, worse])).toBe(worse)
    expect(tightestQuota([pace])).toBe(pace)
    expect(tightestQuota([])).toBeNull()
  })
})

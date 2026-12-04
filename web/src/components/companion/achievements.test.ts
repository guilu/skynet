import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../api'
import {
  ACHIEVEMENT_DELAY_MS,
  achievementFor,
  isMilestone,
  nextTally,
  runOutcome,
  useAchievements,
} from './achievements'
import type { Notice } from './notices'
import { clearScouter, useScouterText } from './scouter'

const notice = (id: string, kind: Notice['kind'], href = `/runs/r${id}`) =>
  ({ id, kind, runKey: 'DEMO-9', runId: `r${id}`, href }) as Notice

describe('logros de Skyny', () => {
  it('celebra los números redondos de ejecuciones terminadas', () => {
    expect([10, 25, 50, 100, 250, 500, 1000, 3000].every(isMilestone)).toBe(true)
    expect([1, 11, 99, 101, 1500].some(isMilestone)).toBe(false)
  })

  it('la racha sube con las que terminan bien y vuelve a 0 con un fallo; hoy empieza cada día', () => {
    const start = { streak: 4, day: '2026-12-03', today: 7 }
    expect(nextTally(start, 'success', '2026-12-04')).toEqual({
      streak: 5,
      day: '2026-12-04',
      today: 1,
    })
    expect(nextTally(start, 'success', '2026-12-03').today).toBe(8)
    expect(nextTally(start, 'error', '2026-12-03')).toEqual({ ...start, streak: 0 })
  })

  it('dice el logro más gordo: número redondo, racha y, si no, la primera del día', () => {
    expect(achievementFor({ streak: 5, day: 'd', today: 1 }, 100)).toEqual({
      text: '¡100 ejecuciones terminadas!',
      big: true,
    })
    expect(achievementFor({ streak: 10, day: 'd', today: 1 }, 99)).toEqual({
      text: '¡Racha de 10 sin fallos!',
      big: true,
    })
    expect(achievementFor({ streak: 3, day: 'd', today: 1 }, null)).toEqual({
      text: '¡La primera del día!',
      big: false,
    })
    expect(achievementFor({ streak: 3, day: 'd', today: 2 }, 41)).toBeNull()
  })

  it('solo cuentan las ejecuciones que terminan, no los aprendizajes', () => {
    expect(runOutcome(notice('1', 'success'))).toBe('success')
    expect(runOutcome(notice('1', 'error'))).toBe('error')
    expect(runOutcome(notice('1', 'approval'))).toBeNull()
    expect(runOutcome({ ...notice('1', 'success', '/lessons'), runId: null })).toBeNull()
  })
})

describe('useAchievements', () => {
  beforeEach(() => {
    localStorage.clear()
    clearScouter()
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('con la ejecución número 100 lo dice y saca confeti; lo que había al cargar no cuenta', async () => {
    const list = vi.spyOn(api, 'listRuns').mockResolvedValue({
      items: [],
      page: 0,
      size: 1,
      total: 100,
    })
    const scouter = renderHook(() => useScouterText())
    const hook = renderHook(({ notices }) => useAchievements(notices, true), {
      initialProps: { notices: [notice('1', 'success')] },
    })
    expect(list).not.toHaveBeenCalled()
    hook.rerender({ notices: [notice('2', 'success'), notice('1', 'success')] })
    await act(async () => {})
    expect(list).toHaveBeenCalledTimes(1)
    expect(hook.result.current).toBe(0)
    act(() => void vi.advanceTimersByTime(ACHIEVEMENT_DELAY_MS))
    expect(scouter.result.current).toBe('¡100 ejecuciones terminadas!')
    expect(hook.result.current).toBe(1)
  })

  it('un fallo corta la racha y no pregunta nada a la API', async () => {
    localStorage.setItem(
      'skynet.skyny.tally',
      JSON.stringify({ streak: 4, day: '2000-01-01', today: 0 }),
    )
    const list = vi.spyOn(api, 'listRuns')
    const hook = renderHook(({ notices }) => useAchievements(notices, true), {
      initialProps: { notices: [] as Notice[] },
    })
    hook.rerender({ notices: [notice('3', 'error')] })
    await act(async () => {})
    expect(list).not.toHaveBeenCalled()
    expect(JSON.parse(localStorage.getItem('skynet.skyny.tally')!).streak).toBe(0)
  })
})

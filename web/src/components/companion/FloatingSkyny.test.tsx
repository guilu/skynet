import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { FloatingSkyny } from './FloatingSkyny'
import { floatGesture, orbitAfter } from './float'
import { resetCompanionPrefsCache } from './prefs'
import { clearScouter } from './scouter'
import { takePendingAsk } from '../chat/ask'

// Lo que recibe el Skyny 3D (sin three): la orientación y los «pop».
const seen = vi.hoisted(() => ({ props: {} as Record<string, unknown> }))
vi.mock('./load3d', () => ({
  Skyny3D: (props: Record<string, unknown>) => {
    seen.props = props
    return null
  },
}))
vi.mock('./look', () => ({ can3D: () => true }))
// El panel de aprobar (con su consulta y su navegación) va aparte: aquí solo si sale o no.
vi.mock('./SkynyOrbit', () => ({
  SkynyOrbit: ({ runs }: { runs: unknown[] }) => <p data-testid="orbit">{runs.length}</p>,
}))
vi.mock('./SkynyApproval', () => ({
  SkynyApproval: () => <section aria-label="Aprobación pendiente" />,
}))
// Lo que cuenta el companion global: sin nada en marcha salvo que el test diga otra cosa.
const companion = vi.hoisted(() => ({
  value: {
    expression: 'calm',
    activeRuns: [] as unknown[],
    notices: [] as unknown[],
    pendingApprovals: 0,
  },
}))
vi.mock('./context', () => ({ useCompanion: () => companion.value }))
const navigate = vi.hoisted(() => ({ fn: (() => {}) as (to: string) => void }))
vi.mock('react-router', () => ({ useNavigate: () => (to: string) => navigate.fn(to) }))
// El resumen del día pide métricas a la API: aquí lo dice el test.
const day = vi.hoisted(() => ({ line: null as string | null, done: () => {} }))
vi.mock('./daySummary', () => ({ useDaySummary: () => day }))
// Los logros también: aquí solo se ve que el confeti sale y se va.
const achievements = vi.hoisted(() => ({ confetti: 0 }))
vi.mock('./achievements', () => ({
  CONFETTI_MS: 2_400,
  useAchievements: () => achievements.confetti,
}))

let coarse = false
beforeAll(() => {
  // jsdom no trae PointerEvent ni la captura del puntero.
  class FakePointerEvent extends MouseEvent {
    pointerId: number
    pointerType: string
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init)
      this.pointerId = init.pointerId ?? 1
      this.pointerType = init.pointerType ?? 'mouse'
    }
  }
  globalThis.PointerEvent ??= FakePointerEvent as unknown as typeof PointerEvent
  Element.prototype.setPointerCapture ??= function () {}
  Element.prototype.releasePointerCapture ??= function () {}
  Element.prototype.hasPointerCapture ??= () => false
})
beforeEach(() => {
  companion.value = { expression: 'calm', activeRuns: [], notices: [], pendingApprovals: 0 }
  day.line = null
  day.done = () => {}
  achievements.confetti = 0
  coarse = false
  window.matchMedia = ((query: string) => ({
    matches: query === '(pointer: coarse)' ? coarse : false,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia
  seen.props = {}
  localStorage.clear()
  resetCompanionPrefsCache()
})
afterEach(() => vi.useRealTimers())

const hit = () => document.querySelector('.floating-skyny-hit')!
const box = () => document.querySelector<HTMLElement>('.floating-skyny')!
const pointer = (type: string, x: number, y: number, init: PointerEventInit = {}) =>
  fireEvent(
    hit(),
    new PointerEvent(type, {
      bubbles: true,
      clientX: x,
      clientY: y,
      button: 0,
      pointerType: 'mouse',
      ...init,
    }),
  )

async function mount() {
  render(<FloatingSkyny />)
  // El Skyny 3D va en un Suspense: se espera a que lo pinte.
  await act(async () => {})
}

describe('gestos de Skyny flotando', () => {
  it('con ratón el izquierdo gira y el derecho mueve; con el dedo, según «Girar»', () => {
    expect(floatGesture('mouse', 0, false)).toBe('rotate')
    expect(floatGesture('mouse', 2, false)).toBe('move')
    expect(floatGesture('mouse', 1, false)).toBeNull()
    expect(floatGesture('touch', 0, false)).toBe('move')
    expect(floatGesture('touch', 0, true)).toBe('rotate')
  })

  it('en horizontal gira sobre Y y en vertical se inclina sobre X, con un tope', () => {
    expect(orbitAfter({ yaw: 0, pitch: 0 }, 100, 0)).toEqual({ yaw: -1.2, pitch: 0 })
    expect(orbitAfter({ yaw: 0, pitch: 0 }, 0, 50).pitch).toBeCloseTo(0.6)
    expect(orbitAfter({ yaw: 0, pitch: 0 }, 0, 5000).pitch).toBe(1.1)
  })
})

describe('Skyny flotando', () => {
  it('arrastrar con el botón izquierdo lo gira sin moverlo ni hacer «pop»', async () => {
    await mount()
    const where = box().style.cssText
    pointer('pointerdown', 100, 100)
    pointer('pointermove', 160, 130)
    pointer('pointerup', 160, 130)
    expect(seen.props.orbit).toEqual(orbitAfter({ yaw: 0, pitch: 0 }, 60, 30))
    expect(box().style.cssText).toBe(where)
    expect(seen.props.boop).toBe(0)
  })

  it('arrastrar con el botón derecho lo mueve, conserva el giro y no saca el menú', async () => {
    await mount()
    pointer('pointerdown', 100, 100)
    pointer('pointermove', 140, 100)
    pointer('pointerup', 140, 100)
    const turned = seen.props.orbit
    const left = box().style.left

    pointer('pointerdown', 100, 100, { button: 2 })
    const menu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    hit().dispatchEvent(menu)
    expect(menu.defaultPrevented).toBe(true)
    pointer('pointermove', 40, 60, { button: 2 })
    expect(box().style.left).not.toBe(left)
    // Suelta fuera de Skyny: el gesto acaba igual (tiene el puntero capturado).
    fireEvent(document.body, new PointerEvent('pointerup', { bubbles: true }))
    pointer('pointerup', 40, 60, { button: 2 })
    expect(box()).not.toHaveAttribute('data-dragging')
    expect(seen.props.orbit).toEqual(turned)
    expect(seen.props.boop).toBe(0)
  })

  it('un clic izquierdo sin arrastrar hace «pop» una vez; el derecho, no', async () => {
    await mount()
    pointer('pointerdown', 100, 100)
    pointer('pointerup', 102, 101)
    expect(seen.props.boop).toBe(1)
    pointer('pointerdown', 100, 100, { button: 2 })
    pointer('pointerup', 100, 100, { button: 2 })
    expect(seen.props.boop).toBe(1)
  })

  it('con algo esperando tu aprobación, tocarlo abre el panel para aprobar', async () => {
    companion.value = { ...companion.value, expression: 'waiting', pendingApprovals: 1 }
    await mount()
    expect(screen.queryByRole('region', { name: 'Aprobación pendiente' })).toBeNull()
    pointer('pointerdown', 100, 100)
    pointer('pointerup', 100, 100)
    expect(screen.getByRole('region', { name: 'Aprobación pendiente' })).toBeInTheDocument()
    pointer('pointerdown', 100, 100)
    pointer('pointerup', 100, 100)
    expect(screen.queryByRole('region', { name: 'Aprobación pendiente' })).toBeNull()
  })

  it('cancelar el gesto lo limpia sin «pop»', async () => {
    await mount()
    pointer('pointerdown', 100, 100, { button: 2 })
    pointer('pointermove', 50, 50, { button: 2 })
    expect(box()).toHaveAttribute('data-dragging')
    pointer('pointercancel', 50, 50, { button: 2 })
    expect(box()).not.toHaveAttribute('data-dragging')
    expect(seen.props.boop).toBe(0)
  })

  it('con el dedo lo mueve; con «Girar» activado lo gira, y un toque sigue haciendo «pop»', async () => {
    coarse = true
    await mount()
    const touch = { pointerType: 'touch' }
    // Escondido hasta que lo tocas o lo arrastras; entonces sale solo el icono.
    expect(screen.queryByRole('button', { name: 'Girar' })).toBeNull()

    const left = box().style.left
    pointer('pointerdown', 100, 100, touch)
    pointer('pointermove', 40, 100, touch)
    pointer('pointerup', 40, 100, touch)
    expect(box().style.left).not.toBe(left)
    expect(seen.props.orbit).toEqual({ yaw: 0, pitch: 0 })

    const turn = screen.getByRole('button', { name: 'Girar' })
    expect(turn).toHaveAttribute('aria-pressed', 'false')
    expect(turn).toHaveTextContent('')
    fireEvent.click(turn)
    expect(turn).toHaveAttribute('aria-pressed', 'true')
    const moved = box().style.left
    pointer('pointerdown', 100, 100, touch)
    pointer('pointermove', 150, 100, touch)
    pointer('pointerup', 150, 100, touch)
    expect(box().style.left).toBe(moved)
    expect(seen.props.orbit).toEqual(orbitAfter({ yaw: 0, pitch: 0 }, 50, 0))

    pointer('pointerdown', 100, 100, touch)
    pointer('pointerup', 100, 100, touch)
    expect(seen.props.boop).toBe(1)
  })

  it('«Girar» se vuelve a esconder a los pocos segundos', async () => {
    coarse = true
    vi.useFakeTimers()
    await mount()
    pointer('pointerdown', 100, 100, { pointerType: 'touch' })
    pointer('pointerup', 100, 100, { pointerType: 'touch' })
    expect(screen.getByRole('button', { name: 'Girar' })).toBeInTheDocument()
    act(() => void vi.advanceTimersByTime(3_000))
    expect(screen.queryByRole('button', { name: 'Girar' })).toBeNull()
  })

  it('sin pantalla táctil no enseña «Girar»', async () => {
    await mount()
    expect(screen.queryByRole('button', { name: 'Girar' })).toBeNull()
  })
})

describe('Skyny vuela a la campana', () => {
  it('con un aviso importante vuela hasta ella, la menea y vuelve', async () => {
    vi.useFakeTimers()
    const bell = document.createElement('button')
    bell.className = 'bell-btn'
    bell.getBoundingClientRect = () => ({ left: 900, bottom: 60, width: 40 }) as DOMRect
    document.body.append(bell)
    const view = render(<FloatingSkyny />)
    await act(async () => {})
    expect(box()).not.toHaveAttribute('data-flying')
    companion.value = {
      ...companion.value,
      notices: [{ id: 'n1', kind: 'success', runKey: 'DEMO-1', runId: 'r1' }],
    }
    view.rerender(<FloatingSkyny />)
    act(() => void vi.advanceTimersByTime(10))
    expect(box()).toHaveAttribute('data-flying')
    expect(bell).toHaveAttribute('data-skyny')
    act(() => void vi.advanceTimersByTime(3_000))
    expect(box()).not.toHaveAttribute('data-flying')
    expect(bell).not.toHaveAttribute('data-skyny')
    bell.remove()
  })
})

describe('atajos de teclado de Skyny', () => {
  it('«S» lo manda fuera y lo trae; «.» dice por dónde va', async () => {
    act(() => clearScouter())
    companion.value = { ...companion.value, pendingApprovals: 2 }
    await mount()
    expect(box()).not.toHaveAttribute('data-away')
    fireEvent.keyDown(window, { key: 's' })
    expect(box()).toHaveAttribute('data-away')
    fireEvent.keyDown(window, { key: 's' })
    expect(box()).not.toHaveAttribute('data-away')
    fireEvent.keyDown(window, { key: '.' })
    await act(async () => {})
    expect((seen.props.say as { text: string }).text).toBe('TE ESPERAN 2 APROBACIONES')
    expect(seen.props.boop).toBe(1)
  })

  it('escribiendo en un campo no hace nada', async () => {
    await mount()
    const input = document.createElement('input')
    document.body.append(input)
    fireEvent.keyDown(input, { key: 's' })
    expect(box()).not.toHaveAttribute('data-away')
    input.remove()
  })
})

describe('logros de Skyny', () => {
  it('con un logro grande sale confeti a pantalla completa un momento', async () => {
    vi.useFakeTimers()
    const view = render(<FloatingSkyny />)
    await act(async () => {})
    expect(document.querySelector('.celebration')).toBeNull()
    achievements.confetti = 1
    view.rerender(<FloatingSkyny />)
    act(() => void vi.advanceTimersByTime(10))
    expect(document.querySelector('.celebration')).not.toBeNull()
    act(() => void vi.advanceTimersByTime(2_400))
    expect(document.querySelector('.celebration')).toBeNull()
  })
})

describe('comandos de Skyny', () => {
  it('«/» o doble clic abren la línea de órdenes; Enter hace la elegida', async () => {
    const went: string[] = []
    navigate.fn = (to) => went.push(to)
    await mount()
    expect(screen.queryByRole('combobox', { name: 'Orden para Skyny' })).toBeNull()
    fireEvent.keyDown(window, { key: '/' })
    const line = screen.getByRole('combobox', { name: 'Orden para Skyny' })
    fireEvent.change(line, { target: { value: 'ir a work' } })
    fireEvent.keyDown(line, { key: 'Enter' })
    expect(went).toEqual(['/workflows'])
    expect(screen.queryByRole('combobox', { name: 'Orden para Skyny' })).toBeNull()
    fireEvent.doubleClick(hit())
    expect(screen.getByRole('combobox', { name: 'Orden para Skyny' })).toBeInTheDocument()
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' })
    expect(screen.queryByRole('combobox', { name: 'Orden para Skyny' })).toBeNull()
  })

  it('lo que no entiende se lo pregunta al chat', async () => {
    const asked = vi.fn()
    window.addEventListener('skyny-ask', asked)
    await mount()
    fireEvent.keyDown(window, { key: '/' })
    const line = screen.getByRole('combobox', { name: 'Orden para Skyny' })
    fireEvent.change(line, { target: { value: '¿qué falló ayer?' } })
    fireEvent.keyDown(line, { key: 'Enter' })
    expect(asked).toHaveBeenCalledTimes(1)
    expect(takePendingAsk()).toBe('¿qué falló ayer?')
    window.removeEventListener('skyny-ask', asked)
  })
})

describe('Skyny resume el día', () => {
  it('al llegar dice el resumen con un saludo y lo da por dicho', async () => {
    vi.useFakeTimers()
    act(() => clearScouter())
    const done = vi.fn()
    day.line = '¡Buenos días! Todo tranquilo.'
    day.done = done
    await mount()
    expect(done).not.toHaveBeenCalled()
    act(() => void vi.advanceTimersByTime(5_000))
    expect(done).toHaveBeenCalledTimes(1)
    expect((seen.props.say as { text: string }).text).toBe('¡BUENOS DÍAS! TODO TRANQUILO.')
  })
})

describe('Skyny habla de la cuota', () => {
  const said = () => String((seen.props.say as { text?: string } | null)?.text ?? '')
  it('si la ejecución que sigue pasa de un escalón de gasto, lo dice', async () => {
    act(() => clearScouter())
    const run = (cost: number) => ({
      id: 'r1',
      workItemKey: 'DEMO-9',
      status: 'RUNNING',
      createdAt: '2026-12-01T10:00:00Z',
      startedAt: '2026-12-01T10:00:00Z',
      currentStageRunId: null,
      stages: [],
      totals: { costUsd: cost, quota: [] },
    })
    companion.value = { ...companion.value, expression: 'running', activeRuns: [run(1.5)] }
    const view = render(<FloatingSkyny />)
    await act(async () => {})
    expect(said()).toBe('')
    companion.value = { ...companion.value, activeRuns: [run(1.8)] }
    view.rerender(<FloatingSkyny />)
    await act(async () => {})
    expect(said()).toBe('')
    companion.value = { ...companion.value, activeRuns: [run(2.1)] }
    view.rerender(<FloatingSkyny />)
    await act(async () => {})
    expect(said()).toBe('DEMO-9 VA POR 2 US$')
  })

  const warning = {
    runnerId: 'w1',
    runnerName: 'omarchy',
    provider: 'claude-code',
    providerName: 'Claude Code',
    bucket: 'default',
    label: null,
    window: 'five_hour',
    usedFraction: 0.92,
    pace: null,
    resetsAt: null,
    reason: 'limit',
  }

  it('cuando una cuota empieza a ir justa lo dice; la que ya iba al cargar, no', async () => {
    act(() => clearScouter())
    companion.value = { ...companion.value, quotaWarnings: [warning] } as typeof companion.value
    const view = render(<FloatingSkyny />)
    await act(async () => {})
    expect(said()).toBe('')
    companion.value = {
      ...companion.value,
      quotaWarnings: [warning, { ...warning, provider: 'codex', usedFraction: 0.95 }],
    } as typeof companion.value
    view.rerender(<FloatingSkyny />)
    await act(async () => {})
    expect(said()).toBe('CODEX VA JUSTO: 95 % DE 5 H')
  })

  it('al tocarlo sin nada en marcha cuenta cómo va la cuota más apurada', async () => {
    act(() => clearScouter())
    companion.value = { ...companion.value, quotaWarnings: [warning] } as typeof companion.value
    await mount()
    pointer('pointerdown', 100, 100)
    pointer('pointerup', 100, 100)
    await act(async () => {})
    expect(said()).toBe('CLAUDE VA JUSTO: 92 % DE 5 H')
  })
})

describe('Skyny flotando con un workflow en marcha', () => {
  it('hace lo que hace su fase y lleva el tubo con lo que lleva', async () => {
    companion.value = {
      expression: 'running',
      notices: [],
      pendingApprovals: 0,
      activeRuns: [
        {
          id: 'r1',
          workItemKey: 'DEMO-9',
          status: 'RUNNING',
          createdAt: '2026-12-01T10:00:00Z',
          startedAt: '2026-12-01T10:00:00Z',
          currentStageRunId: 's2',
          stages: [
            { id: 's1', stageKey: 'plan', name: null, status: 'SUCCEEDED', startedAt: null },
            { id: 's2', stageKey: 'tests', name: 'Tests', status: 'RUNNING', startedAt: null },
          ],
        },
      ],
    }
    await mount()
    expect(seen.props.state).toBe('testing')
    // La que sigue él no orbita: solo las demás.
    expect(screen.getByTestId('orbit')).toHaveTextContent('0')
    expect(seen.props.tube).toEqual({ value: 0.5, steps: 2 })
  })

  it('sin nada en marcha no hay tubo', async () => {
    await mount()
    expect(seen.props.tube).toBeNull()
  })
})

import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useParams } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Run } from '../../api'
import type { Notice } from './notices'
import { SkynyOrbit } from './SkynyOrbit'

const run = (id: string, key: string) =>
  ({ id, workItemKey: key, status: 'RUNNING', stages: [] }) as unknown as Run

function RunRoute() {
  return <p>Ejecución {useParams().runId}</p>
}

function mount(runs: Run[], notices: Notice[] = []) {
  const ui = (r: Run[], n: Notice[]) => (
    <MemoryRouter>
      <Routes>
        <Route path="/" element={<SkynyOrbit runs={r} notices={n} now={0} />} />
        <Route path="/runs/:runId" element={<RunRoute />} />
      </Routes>
    </MemoryRouter>
  )
  const view = render(ui(runs, notices))
  return (r: Run[], n: Notice[] = []) => view.rerender(ui(r, n))
}

afterEach(() => vi.useRealTimers())

describe('mini Skyny alrededor del flotante', () => {
  it('uno por ejecución, con su clave y su estado; tocarlo abre su ejecución', () => {
    mount([run('a', 'DEMO-1'), run('b', 'DEMO-2')])
    const minis = screen.getAllByRole('button')
    expect(minis).toHaveLength(2)
    expect(minis[0]).toHaveAccessibleName(/^DEMO-1: /)
    fireEvent.click(minis[1])
    expect(screen.getByText('Ejecución b')).toBeInTheDocument()
  })

  it('sin ninguna no pinta nada', () => {
    const { container } = render(
      <MemoryRouter>
        <SkynyOrbit runs={[]} notices={[]} now={0} />
      </MemoryRouter>,
    )
    expect(container).toBeEmptyDOMElement()
  })

  it('la que falla se despide en rojo y luego se va', () => {
    vi.useFakeTimers()
    const update = mount([run('a', 'DEMO-1'), run('b', 'DEMO-2')])
    update([run('a', 'DEMO-1')], [{ id: 'n', kind: 'error', runId: 'b' } as Notice])
    const leaving = screen.getByRole('button', { name: 'DEMO-2: Error' })
    expect(leaving).toHaveAttribute('data-leaving', 'error')
    act(() => void vi.advanceTimersByTime(2_500))
    expect(screen.queryByRole('button', { name: /DEMO-2/ })).toBeNull()
  })

  it('con muchas, el último dice cuántas faltan', () => {
    mount(Array.from({ length: 8 }, (_, i) => run(`r${i}`, `DEMO-${i}`)))
    expect(screen.getAllByRole('button')).toHaveLength(6)
    expect(screen.getByRole('button', { name: '3 ejecuciones más' })).toBeInTheDocument()
  })
})

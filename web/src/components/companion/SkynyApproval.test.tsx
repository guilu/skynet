import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApprovalSummary } from '../../api'
import { SkynyApproval } from './SkynyApproval'

const mocks = vi.hoisted(() => ({
  list: [] as Partial<ApprovalSummary>[],
  decide: vi.fn(),
  say: vi.fn(),
}))
vi.mock('../approval/usePendingApprovals', () => ({
  usePendingApprovals: () => ({ data: mocks.list }),
}))
vi.mock('../../api', () => ({ api: { decideApproval: mocks.decide } }))
vi.mock('./scouter', () => ({ sayOnScouter: mocks.say }))

const approval = (id: string, risk: ApprovalSummary['risk']) => ({
  id,
  workflowRunId: `run-${id}`,
  action: `Desplegar ${id} a producción`,
  risk,
  origin: {
    workItem: { key: `DEMO-${id}` },
    stage: { key: 'gate', name: 'Puerta' },
  } as ApprovalSummary['origin'],
})

function mount(onClose = vi.fn()) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <SkynyApproval side="right" above={false} onClose={onClose} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return onClose
}

beforeEach(() => {
  mocks.decide.mockReset().mockResolvedValue({})
  mocks.say.mockReset()
})

describe('aprobar desde Skyny', () => {
  it('enseña qué se pide y lo aprueba; con la última, se cierra y Skyny da las gracias', async () => {
    mocks.list = [approval('1', 'LOW')]
    const onClose = mount()
    expect(screen.getByText('DEMO-1 · Puerta')).toBeInTheDocument()
    expect(screen.getByText('Desplegar 1 a producción')).toBeInTheDocument()
    expect(screen.getByText('Riesgo bajo')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Aprobar' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(mocks.decide).toHaveBeenCalledWith('1', 'APPROVE')
    expect(mocks.say).toHaveBeenCalledWith('¡Gracias! Sigo con ello.', undefined, 'celebrate')
  })

  it('una de riesgo alto pide confirmarlo antes de aprobar', async () => {
    mocks.list = [approval('2', 'HIGH')]
    mount()
    fireEvent.click(screen.getByRole('button', { name: 'Aprobar' }))
    expect(mocks.decide).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Sí, aprobar' }))
    await waitFor(() => expect(mocks.decide).toHaveBeenCalledWith('2', 'APPROVE'))
  })

  it('con varias, pasa de una a otra', () => {
    mocks.list = [approval('1', 'LOW'), approval('2', 'MEDIUM')]
    mount()
    expect(screen.getByText('1 de 2')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Siguiente aprobación' }))
    expect(screen.getByText('DEMO-2 · Puerta')).toBeInTheDocument()
  })
})

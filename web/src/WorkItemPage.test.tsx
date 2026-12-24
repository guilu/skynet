import { fireEvent, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import approval from '../../fixtures/contracts/approval.json'
import approvals from '../../fixtures/contracts/approvals.json'
import runView from '../../fixtures/contracts/run-view.json'
import summaries from '../../fixtures/contracts/work-item-summaries.json'
import App from './App'
import { mockFetch, renderAt } from './test/render'

const id = runView.workItemId
const item = {
  id,
  projectId: 'p1',
  key: 'TKM-1',
  title: 'Add model pricing importer',
  description: 'Importar los precios de los modelos.',
  type: 'FEATURE',
  externalRef: null,
  status: 'OPEN',
  repositoryId: null,
  phase: 'WAITING',
  createdAt: '2026-10-05T08:00:00Z',
  archivedAt: null,
}
// El primer intento falló en la fase «agent»; el segundo espera una aprobación.
const first = {
  ...runView,
  id: 'run-1',
  status: 'FAILED',
  createdAt: '2026-10-05T08:00:00Z',
  totals: { ...runView.totals, costUsd: 1.12 },
  stages: runView.stages.map((s) => ({ ...s, name: 'Verificación', status: 'FAILED' })),
}
const second = {
  ...runView,
  id: 'run-2',
  status: 'RUNNING',
  finishedAt: null,
  totals: { ...runView.totals, costUsd: 0.41 },
  stages: runView.stages.map((s) => ({ ...s, name: 'Plan', status: 'WAITING_FOR_APPROVAL' })),
}

function stubApi(runs: unknown[] = [second, first]) {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      mockFetch({
        '/actuator/health': { status: 'UP' },
        '/api/auth/session': { username: 'admin' },
        [`/api/work-items/${id}`]: item,
        [`/api/work-items/${id}/summary`]: { ...summaries[0], id, costUsd: 1.53 },
        [`/api/work-items/${id}/runs`]: runs,
        '/api/projects/p1': { id: 'p1', key: 'TKM', name: 'TokenMeter', archivedAt: null },
        '/api/projects/p1/repositories': [],
        '/api/approvals?status=PENDING': approvals,
        [`/api/approvals/${approvals[0].id}`]: approval,
        [`/api/workflow-runs/run-2`]: second,
      }),
    ),
  )
}

describe('Página del trabajo (FS-E)', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('cuenta qué, cómo y ejecuciones, con el resultado y lo que ha costado', async () => {
    stubApi()
    renderAt(`/work-items/${id}`, <App />)
    expect(await screen.findByRole('heading', { level: 1, name: /TKM-1 Add model pricing/ }))
    expect(await screen.findByText('Te necesita')).toBeVisible()
    expect(
      screen.getByRole('heading', { name: 'Qué: el trabajo' }).nextElementSibling,
    ).toHaveTextContent('Importar los precios de los modelos.')
    expect(
      await screen.findByText('2 ejecuciones. La actual espera tu aprobación.'),
    ).toBeInTheDocument()
    const list = screen.getByRole('list', { name: 'Ejecuciones del trabajo' })
    const rows = within(list).getAllByRole('listitem')
    expect(rows[0]).toHaveTextContent(/Ejecución 2.*actual.*Esperando aprobación.*0,41 US\$/)
    expect(rows[1]).toHaveTextContent(/Ejecución 1.*Fallido en Verificación.*1,12 US\$/)
    expect(within(rows[1]).getByRole('link', { name: 'Ejecución 1' })).toHaveAttribute(
      'href',
      '/runs/run-1',
    )
    const flow = screen.getByRole('list', { name: 'Fases de la ejecución actual' })
    expect(flow).toHaveTextContent('Plan: Esperando aprobación')
    const result = screen.getByRole('region', { name: 'Resultado' })
    expect(within(result).getByRole('link', { name: 'PR #44' })).toBeVisible()
    const cost = screen.getByRole('region', { name: 'Lo que ha costado' })
    expect(cost).toHaveTextContent('1,53 US$')
    expect(cost).toHaveTextContent('1,12 US$ en ejecuciones sin resultado')
  })

  it('una fase reintentada sale una vez, con sus intentos, y los chips llevan a su página', async () => {
    const stage = runView.stages[0]
    // Reintentar «corregir» repite también las fases que dependen de ella: cada una, tres veces.
    const tries = (stageKey: string, name: string, last: string) =>
      [1, 2, 3].map((attempt) => ({
        ...stage,
        id: `${stageKey}-${attempt}`,
        stageKey,
        name,
        attempt,
        agents: [],
        status: attempt === 3 ? last : 'FAILED',
      }))
    const retried = {
      ...first,
      stages: [
        { ...stage, id: 'rep', stageKey: 'reproducir', name: 'reproducir', status: 'SUCCEEDED' },
        ...tries('corregir', 'corregir', 'FAILED'),
        // «juzgar» arrancó dos veces; la tercera se canceló sin arrancar.
        ...tries('juzgar', 'juzgar', 'CANCELLED').map((s) => ({
          ...s,
          status: 'CANCELLED',
          startedAt: s.attempt === 3 ? null : s.startedAt,
        })),
      ],
    }
    stubApi([retried])
    renderAt(`/work-items/${id}`, <App />)
    const flow = await screen.findByRole('list', { name: 'Fases de la ejecución actual' })
    const steps = within(flow).getAllByRole('listitem')
    expect(steps.map((s) => s.textContent)).toEqual([
      'reproducir: Completada',
      'corregir: Fallida3 intentos',
      'juzgar: Cancelada2 intentos',
    ])
    expect(within(steps[1]).getByRole('link')).toHaveAttribute('href', `/runs/${first.id}`)
    expect(
      screen.getByRole('heading', { name: 'Cuántas: las ejecuciones' }).nextElementSibling,
    ).toHaveTextContent(
      '1 ejecución. La actual espera tu aprobación. 3 intentos en corregir y 2 en juzgar.',
    )
    const list = screen.getByRole('list', { name: 'Ejecuciones del trabajo' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(1)
    expect(list).toHaveTextContent('3 intentos en corregir y 2 en juzgar')
    const meta = screen.getByRole('heading', { level: 1 }).parentElement!
    expect(
      within(meta).getByRole('link', { name: new RegExp(runView.workflow!.key) }),
    ).toHaveAttribute('href', `/workflows/${encodeURIComponent(runView.workflow!.key)}`)
  })

  it('revisa la aprobación en una hoja, sin salir del trabajo', async () => {
    stubApi()
    renderAt(`/work-items/${id}`, <App />)
    const buttons = await screen.findAllByRole('button', { name: 'Revisar la aprobación' })
    fireEvent.click(buttons[0])
    const sheet = await screen.findByRole('dialog', { name: 'Revisar la aprobación' })
    expect(await within(sheet).findByText('Pueden arrancar: implement.')).toBeVisible()
    expect(within(sheet).getByText('Esta ejecución').nextElementSibling).toHaveTextContent(
      '0,42 US$',
    )
    expect(
      within(sheet).getByText('El trabajo, con todas sus ejecuciones').nextElementSibling,
    ).toHaveTextContent('1,53 US$')
    expect(within(sheet).getByRole('button', { name: /Aprobar/ })).toBeVisible()
    expect(within(sheet).getByRole('link', { name: 'Ver toda la evidencia' })).toHaveAttribute(
      'href',
      `/approvals/${approval.id}`,
    )
  })

  it('la ejecución se presenta como el intento de su trabajo', async () => {
    stubApi()
    vi.stubGlobal(
      'EventSource',
      class {
        onopen = null
        onerror = null
        onmessage = null
        close() {}
      },
    )
    renderAt('/runs/run-2', <App />)
    expect(await screen.findByText('Ejecución 2 de')).toBeInTheDocument()
    const crumbs = screen.getByRole('navigation', { name: 'Migas' })
    expect(within(crumbs).getByText('Ejecución 2')).toHaveAttribute('aria-current', 'page')
    expect(within(crumbs).getByRole('link', { name: 'TKM-1' })).toHaveAttribute(
      'href',
      `/work-items/${id}`,
    )
  })
})

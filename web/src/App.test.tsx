import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import agentRunDetail from '../../fixtures/contracts/agent-run-detail.json'
import conversation from '../../fixtures/contracts/conversation.json'
import dashboardMetrics from '../../fixtures/contracts/dashboard-metrics.json'
import dashboardSummary from '../../fixtures/contracts/dashboard-summary.json'
import changes from '../../fixtures/contracts/changes.json'
import projectOverview from '../../fixtures/contracts/project-overview.json'
import runPage from '../../fixtures/contracts/run-page.json'
import workSummaries from '../../fixtures/contracts/work-item-summaries.json'
import runView from '../../fixtures/contracts/run-view.json'
import providers from '../../fixtures/contracts/providers.json'
import runners from '../../fixtures/contracts/runners.json'
import storedEvent from '../../fixtures/contracts/stored-event.json'
import type { StoredEvent } from './api'
import App from './App'
import { mockFetch, renderAt } from './test/render'

class FakeEventSource {
  static last: FakeEventSource | null = null
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  onmessage: ((m: MessageEvent) => void) | null = null
  constructor(url: string) {
    // El stream global del companion (solo lo nuevo) no es el de la página que se prueba.
    if (!url.includes('after=latest')) FakeEventSource.last = this
  }
  close() {}
  /** Entrega eventos como si llegaran por el stream. */
  emit(...events: StoredEvent[]) {
    act(() => {
      for (const e of events) this.onmessage?.({ data: JSON.stringify(e) } as MessageEvent)
    })
  }
}

// Las vistas de ejemplo son las mismas que valida ContractIT en el backend.
const runningRun = runPage.items[0]
const agentId = runningRun.stages[0].agents[0].id
const project = {
  id: projectOverview.projectId,
  key: 'DEMO',
  name: 'Analizador de texto',
  description: null,
  createdAt: '2026-10-05T09:00:00Z',
  archivedAt: null,
}

function stubApi(routes: Record<string, unknown>) {
  const fetch = vi.fn(
    mockFetch({
      '/actuator/health': { status: 'UP' },
      '/api/auth/session': { username: 'admin' },
      ...routes,
    }),
  )
  vi.stubGlobal('fetch', fetch)
  return fetch
}

const workItem = {
  id: 'w1',
  projectId: 'p1',
  key: 'TKM-7',
  title: 'Arreglar la suma',
  description: null,
  type: 'BUG',
  externalRef: null,
  status: 'OPEN',
  createdAt: '',
}

/** Un workflow publicado con su versión leída, como los devuelve la API. */
function publishedWorkflow(
  key: string,
  versionId: string,
  definition: {
    name: string | null
    inputs: unknown[]
    agents?: unknown[]
    stages: unknown[]
  },
) {
  const version = {
    id: versionId,
    version: 1,
    status: 'PUBLISHED',
    createdAt: '',
    updatedAt: '',
    publishedAt: '',
  }
  return {
    summary: {
      id: `wf-${key}`,
      key,
      name: definition.name,
      description: null,
      published: version,
      draft: null,
      createdAt: '',
      archivedAt: null,
    },
    detail: {
      ...version,
      workflowId: `wf-${key}`,
      key,
      sourceYaml: '',
      revision: 1,
      archivedAt: null,
      validation: { valid: true, publishable: true, problems: [] },
      definition: { key, description: null, agents: [], ...definition },
    },
  }
}

const stage = (id: string, agent: string | null, dependsOn: string[] = []) => ({
  id,
  name: null,
  type: 'agent',
  agent,
  prompt: null,
  dependsOn: dependsOn.map((d) => ({ stage: d, optional: false })),
  workspace: 'INHERIT',
  workspaceFrom: null,
})

const adhoc = publishedWorkflow('adhoc', 'v-adhoc', {
  name: 'Agente suelto',
  inputs: [
    {
      name: 'prompt',
      type: 'text',
      required: true,
      defaultValue: null,
      description: 'Qué tiene que hacer el agente.',
    },
  ],
  stages: [stage('agent', null)],
})

describe('App', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    document.documentElement.removeAttribute('data-theme')
  })

  it('lista los proyectos y muestra el control plane disponible', async () => {
    stubApi({
      '/api/projects': [
        { id: 'p1', key: 'TKM', name: 'TokenMeter', description: null, createdAt: '' },
      ],
    })
    renderAt('/projects', <App />)
    expect(await screen.findByText('TokenMeter')).toBeInTheDocument()
    expect(await screen.findByText('disponible')).toBeInTheDocument()
  })

  it('cada proyecto es una tarjeta con su resumen en etiquetas', async () => {
    stubApi({
      '/api/projects': [
        {
          id: 'p1',
          key: 'TKM',
          name: 'TokenMeter',
          description: 'Mide tokens',
          createdAt: '2026-11-07T19:09:06Z',
        },
      ],
      '/api/projects/p1/overview': {
        projectId: 'p1',
        since: '2026-10-21T00:00:00Z',
        openWorkItems: 4,
        activeRuns: 1,
        openPullRequests: 2,
        mergedPullRequests: 3,
        pendingApprovals: 1,
        costUsd: 18.3,
        repositories: [{ id: 'r1' }],
        workItems: [],
      },
    })
    renderAt('/projects', <App />)
    const card = await screen.findByRole('article', { name: 'TKM · TokenMeter' })
    expect(within(card).getByRole('link', { name: 'TKM TokenMeter' })).toHaveAttribute(
      'href',
      '/projects/p1',
    )
    const bullets = await within(card).findByRole('list', { name: 'Resumen' })
    expect(
      within(bullets)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([
      '1 repositorio',
      '4 trabajos abiertos',
      '1 ejecución en marcha',
      '2 PRs abiertas · 3 fusionadas',
      '1 aprobación pendiente',
    ])
    expect(card).toHaveTextContent('18,30 US$ en 30 días')
    expect(card).toHaveTextContent('Creado el 07/11/2026')
  })

  it('«Nuevo proyecto» abre el formulario en un panel lateral y lo cierra al crear', async () => {
    const project = { id: 'p2', key: 'NEW', name: 'Nuevo', description: null, createdAt: '' }
    const fetch = stubApi({ '/api/projects': [], 'POST /api/projects': project })
    renderAt('/projects', <App />)
    expect(screen.queryByLabelText('Clave')).toBeNull()
    fireEvent.click(await screen.findByRole('button', { name: 'Nuevo proyecto' }))
    const sheet = await screen.findByRole('dialog', { name: 'Nuevo proyecto' })
    fireEvent.change(within(sheet).getByLabelText('Clave'), { target: { value: 'new' } })
    fireEvent.change(within(sheet).getByLabelText('Nombre'), { target: { value: 'Nuevo' } })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Crear proyecto' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const post = fetch.mock.calls.find(([, init]) => init?.method === 'POST')!
    expect(JSON.parse(String(post[1]!.body))).toMatchObject({ key: 'NEW', name: 'Nuevo' })
  })

  it('muestra el control plane no disponible si la petición falla', async () => {
    const api = mockFetch({ '/api/auth/session': { username: 'admin' }, '/api/projects': [] })
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
        String(input) === '/actuator/health'
          ? Promise.reject(new TypeError('network'))
          : api(input, init),
      ),
    )
    renderAt('/projects', <App />)
    expect(await screen.findByText('no disponible')).toBeInTheDocument()
  })

  it('ofrece la navegación global y marca la sección actual', async () => {
    stubApi({ '/api/runners': runners, '/api/runners?archived=all': runners })
    renderAt('/runners', <App />)
    const nav = await screen.findByRole('navigation', { name: 'Navegación principal' })
    for (const [area, links] of [
      ['Espacio de trabajo', ['Inicio', 'Proyectos', 'Trabajos', 'Actividad']],
      ['Fábrica', ['En curso', 'Workflows', 'Memoria']],
      ['Administración', ['Agentes', 'Ajustes', 'Mantenimiento']],
    ] as const) {
      const group = within(nav).getByRole('group', { name: area })
      for (const name of links) {
        expect(within(group).getByRole('link', { name })).toBeInTheDocument()
      }
    }
    // Runners es una pestaña de «Agentes»: la entrada de la barra queda marcada.
    expect(within(nav).getByRole('link', { name: 'Agentes' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    const tabs = screen.getByRole('navigation', { name: 'Agentes' })
    expect(within(tabs).getByRole('link', { name: 'Runners' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(within(tabs).getByRole('link', { name: 'Proveedores' })).toHaveAttribute(
      'href',
      '/providers',
    )
    expect(within(tabs).getByRole('link', { name: 'Consumo' })).toHaveAttribute('href', '/usage')
    expect(screen.getByRole('button', { name: 'Pregúntale a Skyny' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Saltar al contenido' })).toHaveAttribute(
      'href',
      '#main',
    )
  })

  it('Inicio saluda y lista lo que necesita intervención, con su contexto', async () => {
    const stuck = {
      ...workSummaries[0],
      id: 'w-stuck',
      key: 'WEB-7',
      title: 'Pago con Bizum',
      phase: 'STUCK',
      attempts: 2,
      costUsd: 1.92,
    }
    stubApi({
      '/api/dashboard': dashboardSummary,
      '/api/runners': runners,
      '/api/workflow-runs?size=5': runPage,
      '/api/projects': [project],
      [`/api/projects/${project.id}/overview`]: projectOverview,
      '/api/work-items': [...workSummaries, stuck],
      '/api/results': changes,
    })
    renderAt('/', <App />)
    expect(await screen.findByRole('heading', { level: 1, name: /^Buen.*, admin$/ })).toBeVisible()
    const attention = await screen.findByRole('region', { name: 'Necesita tu intervención (5)' })
    // El trabajo atascado, con su proyecto, repositorio y lo gastado sin resultado.
    expect(
      within(attention).getByRole('link', {
        name: /WEB-7 · Pago con Bizum: la última ejecución falló.*Analizador de texto › demo-repo · 2 ejecuciones · 1,92 US\$ gastados sin resultado.*Ver ejecuciones/,
      }),
    ).toHaveAttribute('href', '/work-items/w-stuck')
    const agent = dashboardSummary.unresponsiveAgents[0]
    expect(within(attention).getByRole('link', { name: /TKM-1/ })).toHaveAttribute(
      'href',
      `/runs/${agent.workflowRunId}?agent=${agent.agentRunId}`,
    )
    expect(within(attention).getByRole('link', { name: /Runner «runner-02»/ })).toHaveAttribute(
      'href',
      '/runners',
    )
    expect(
      within(attention).getByRole('link', {
        name: /Antigravity CLI.*2 agentes esperan: ningún runner en línea tiene Antigravity CLI/,
      }),
    ).toHaveAttribute('href', '/runners')
    expect(
      within(attention).getByRole('link', { name: /Claude Code al 78 % de la semana/ }),
    ).toHaveAttribute('href', '/usage')
    expect(
      await screen.findByText(
        /^1 agente trabaja en 1 proyecto · 5 cosas necesitan tu intervención/,
      ),
    ).toBeInTheDocument()
    // El proyecto, con sus repositorios y lo que espera revisión.
    const card = await screen.findByRole('article', { name: 'Analizador de texto' })
    expect(
      within(card).getByRole('row', { name: /demo-repo main 2 en marcha 1 abierta 14,10 US\$/ }),
    ).toBeVisible()
    expect(
      within(card).getByText('2 ejecuciones en marcha · 1 PR por revisar · 18,30 US$ en 30 días'),
    ).toBeVisible()
    // Los pendientes, primero lo que te necesita.
    const pending = screen.getByRole('region', { name: 'Trabajos pendientes' })
    const rows = within(pending).getAllByRole('listitem')
    expect(rows[0]).toHaveTextContent(/DEMO-4.*Te necesita.*3 ejecuciones · 2,14 US\$/)
    expect(rows[1]).toHaveTextContent(/WEB-7.*Atascado/)
    expect(within(pending).getByRole('link', { name: /Ver los 2/ })).toHaveAttribute(
      'href',
      '/work',
    )
    fireEvent.click(within(pending).getByRole('button', { name: 'Atascado (1)' }))
    expect(within(pending).getAllByRole('listitem')).toHaveLength(1)
    // La actividad, contada como resultados.
    const activity = screen.getByRole('region', { name: 'Actividad reciente' })
    expect(
      await within(activity).findByRole('link', { name: 'DEMO-6 abrió la PR #44 en demo-repo' }),
    ).toHaveAttribute('href', `/work-items/${changes[0].workItemId}`)
    expect(screen.getByRole('link', { name: 'Administración › Consumo' })).toHaveAttribute(
      'href',
      '/usage',
    )
    // «Nuevo trabajo» pide el proyecto.
    fireEvent.click(screen.getByRole('button', { name: 'Nuevo trabajo' }))
    const sheet = await screen.findByRole('dialog', { name: 'Nuevo trabajo' })
    expect(within(sheet).getByRole('combobox', { name: 'Proyecto' })).toHaveValue(project.id)
  })

  it('Inicio sin avisos no muestra la sección de intervención', async () => {
    stubApi({
      '/api/dashboard': {
        activeRuns: [],
        activeRunsTotal: 0,
        recentFailures: [],
        unresponsiveAgents: [],
        staleRunners: [],
        providerShortages: [],
        quotaWarnings: [],
        generatedAt: '2026-10-05T09:10:00Z',
      },
      '/api/runners': [],
      '/api/projects': [],
      '/api/work-items': [],
    })
    renderAt('/', <App />)
    expect(
      await screen.findByText('Ningún agente trabajando · nada necesita tu intervención'),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('heading', { name: /Necesita tu intervención/ }),
    ).not.toBeInTheDocument()
    expect(await screen.findByText(/Aún no hay proyectos/)).toBeInTheDocument()
    expect(
      screen.getByText('Nada pendiente: todos los trabajos están entregados.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Nuevo trabajo' })).toHaveAttribute('href', '/projects')
  })

  it('Trabajos filtra por fase y proyecto desde la URL', async () => {
    const fetch = stubApi({
      '/api/projects': [project],
      [`/api/work-items?phase=STUCK&projectId=${project.id}`]: [],
      '/api/work-items?phase=DONE': workSummaries,
    })
    renderAt(`/work?phase=STUCK&project=${project.id}`, <App />)
    expect(await screen.findByRole('heading', { level: 1, name: 'Trabajos' })).toBeVisible()
    expect(await screen.findByText('Ningún trabajo con estos filtros.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Atascado' })).toHaveAttribute('aria-pressed', 'true')
    const nav = screen.getByRole('navigation', { name: 'Navegación principal' })
    expect(within(nav).getByRole('link', { name: 'Trabajos' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    fireEvent.change(screen.getByRole('combobox', { name: 'Proyecto' }), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Entregado' }))
    expect(await screen.findByRole('link', { name: /DEMO-4/ })).toHaveAttribute(
      'href',
      `/work-items/${workSummaries[0].id}`,
    )
    expect(fetch).toHaveBeenCalledWith('/api/work-items?phase=DONE', expect.anything())
  })

  it('Consumo lleva las métricas del periodo, enlazadas a la lista filtrada', async () => {
    const tz = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)
    const fetch = stubApi({
      '/api/dashboard': dashboardSummary,
      [`/api/dashboard/metrics?period=7d&tz=${tz}`]: { ...dashboardMetrics, bucket: 'day' },
      [`/api/dashboard/metrics?period=24h&tz=${tz}`]: dashboardMetrics,
    })
    renderAt('/usage', <App />)
    const metrics = await screen.findByRole('region', { name: 'Resumen (últimos 7 días)' })
    await within(metrics).findByText('Fallidas', { selector: 'dt' })
    expect(
      within(metrics)
        .getByText('Fallidas', { selector: 'dt' })
        .nextElementSibling?.querySelector('a'),
    ).toHaveAttribute(
      'href',
      `/runs?status=FAILED&since=${encodeURIComponent(dashboardMetrics.since)}`,
    )
    expect(
      within(metrics).getByText('Coste', { selector: 'dt' }).nextElementSibling,
    ).toHaveTextContent('0,1234 US$')
    expect(within(metrics).getByText('Duración mediana').nextElementSibling).toHaveTextContent(
      '1 min 35 s',
    )
    expect(within(metrics).getByRole('link', { name: 'Ver más detalles' })).toHaveAttribute(
      'href',
      `/runs?since=${encodeURIComponent(dashboardMetrics.since)}`,
    )
    const chart = screen.getByRole('img', { name: /Ejecuciones por día: 3 en total/ })
    // La misma información, en tabla.
    expect(within(chart.closest('figure')!).getAllByRole('row')).toHaveLength(3)

    fireEvent.click(screen.getByRole('button', { name: '24 horas' }))
    expect(
      await screen.findByRole('region', { name: 'Resumen (últimas 24 horas)' }),
    ).toBeInTheDocument()
    expect(await screen.findByRole('img', { name: /Ejecuciones por hora/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '24 horas' })).toHaveAttribute('aria-pressed', 'true')
    expect(fetch).toHaveBeenCalledWith(
      `/api/dashboard/metrics?period=24h&tz=${tz}`,
      expect.anything(),
    )
  })

  it('la lista de ejecuciones filtra por fecha de creación y se puede quitar', async () => {
    const since = '2026-10-04T09:00:00Z'
    const fetch = stubApi({
      [`/api/workflow-runs?status=FAILED&since=${encodeURIComponent(since)}&page=0&size=25`]: {
        ...runPage,
        items: [],
      },
      '/api/workflow-runs?status=FAILED&page=0&size=25': runPage,
    })
    renderAt(`/runs?status=FAILED&since=${since}`, <App />)
    expect(await screen.findByText(/Creadas desde/)).toBeInTheDocument()
    expect(await screen.findByText('Ninguna ejecución con estos filtros.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Quitar el filtro de fecha' }))
    await waitFor(() => expect(screen.queryByText(/Creadas desde/)).toBeNull())
    expect(fetch).toHaveBeenCalledWith(
      '/api/workflow-runs?status=FAILED&page=0&size=25',
      expect.anything(),
    )
  })

  it('la lista de ejecuciones lee el filtro de la URL', async () => {
    const fetch = stubApi({
      '/api/workflow-runs?status=FAILED&page=0&size=25': { ...runPage, items: [] },
    })
    renderAt('/runs?status=FAILED', <App />)
    expect(await screen.findByText('Ninguna ejecución con estos filtros.')).toBeInTheDocument()
    const chips = screen.getByRole('group', { name: 'Estado' })
    expect(within(chips).getByRole('button', { name: 'Fallidas' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(within(chips).getByRole('button', { name: 'En curso' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    expect(fetch).toHaveBeenCalledWith(
      '/api/workflow-runs?status=FAILED&page=0&size=25',
      expect.anything(),
    )
  })

  it('la lista de ejecuciones combina chips de estado y búsqueda en la URL', async () => {
    const fetch = stubApi({
      '/api/workflow-runs?page=0&size=25': runPage,
      '/api/workflow-runs?status=RUNNING&page=0&size=25': runPage,
      '/api/workflow-runs?status=RUNNING&q=TKM&page=0&size=25': runPage,
    })
    renderAt('/runs?view=history', <App />)
    await screen.findByRole('link', { name: /TKM-1/ })
    fireEvent.click(screen.getByRole('button', { name: 'En curso' }))
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        '/api/workflow-runs?status=RUNNING&page=0&size=25',
        expect.anything(),
      ),
    )
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'TKM' } })
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        '/api/workflow-runs?status=RUNNING&q=TKM&page=0&size=25',
        expect.anything(),
      ),
    )
  })

  it('la lista de ejecuciones oculta columnas y lo recuerda', async () => {
    stubApi({ '/api/workflow-runs?page=0&size=25': runPage })
    const { unmount } = renderAt('/runs?view=history', <App />)
    const table = await screen.findByRole('table', { name: 'Ejecuciones' })
    expect(within(table).getByRole('columnheader', { name: 'Coste' })).toBeInTheDocument()
    fireEvent.keyDown(screen.getByRole('button', { name: 'Columnas' }), { key: 'Enter' })
    fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Coste' }))
    await waitFor(() =>
      expect(within(table).queryByRole('columnheader', { name: 'Coste' })).toBeNull(),
    )
    unmount()
    renderAt('/runs?view=history', <App />)
    const again = await screen.findByRole('table', { name: 'Ejecuciones' })
    expect(within(again).queryByRole('columnheader', { name: 'Coste' })).toBeNull()
  })

  it('la lista de ejecuciones muestra trabajo, estado, agente y herramienta', async () => {
    stubApi({ '/api/workflow-runs?page=0&size=25': runPage })
    renderAt('/runs?view=history', <App />)
    const row = (await screen.findByRole('link', { name: /TKM-1/ })).closest('tr')!
    expect(within(row).getByText('En curso')).toBeInTheDocument()
    expect(within(row).getByText('Ejecutando')).toBeInTheDocument()
    expect(within(row).getByText('Read')).toBeInTheDocument()
  })

  it('la página de runners filtra por estado con chips', async () => {
    stubApi({ '/api/runners': runners, '/api/runners?archived=all': runners })
    renderAt('/runners', <App />)
    await screen.findByText('runner-02')
    fireEvent.click(screen.getByRole('button', { name: 'Sin latido' }))
    await waitFor(() => expect(screen.queryByText('runner-01')).toBeNull())
    expect(screen.getByText('runner-02')).toBeInTheDocument()
  })

  it('la página de runners distingue los que no envían latidos', async () => {
    stubApi({ '/api/runners': runners, '/api/runners?archived=all': runners })
    renderAt('/runners', <App />)
    const list = await screen.findByRole('list', { name: 'Runners' })
    const stale = within(list).getByRole('article', { name: 'runner-02' })
    expect(within(stale).getByText('Sin latido')).toBeInTheDocument()
    expect(
      within(within(list).getByRole('article', { name: 'runner-01' })).getByText('1 / 2'),
    ).toBeInTheDocument()
  })

  it('cada runner es una tarjeta con sus versiones en chips', async () => {
    stubApi({ '/api/runners': runners, '/api/runners?archived=all': runners })
    renderAt('/runners', <App />)
    const card = await screen.findByRole('article', { name: 'runner-01' })
    expect(screen.queryByRole('table', { name: 'Runners' })).toBeNull()
    const versions = within(within(card).getByRole('list', { name: 'Versiones' })).getAllByRole(
      'listitem',
    )
    expect(versions.map((v) => v.textContent)).toEqual([
      'runner 0.1.0',
      'Claude Code 2.1.288',
      'Codex',
    ])
    expect(within(card).getByText('Último latido')).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: 'Revocar token…' })).toBeInTheDocument()
  })

  it('la cabecera de una ejecución en curso muestra estado, runner, tokens y conexión', async () => {
    vi.stubGlobal('EventSource', FakeEventSource)
    stubApi({
      [`/api/workflow-runs/${runningRun.id}`]: runningRun,
      [`/api/agent-runs/${agentId}`]: {
        agent: runningRun.stages[0].agents[0],
        workflowRunId: runningRun.id,
        prompts: [],
      },
      '/api/runners': runners,
      '/api/runners?archived=all': runners,
      [`POST /api/agent-runs/${agentId}/cancel`]: {
        agent: {},
        workflowRunId: runningRun.id,
        prompts: [],
      },
    })
    renderAt(`/runs/${runningRun.id}`, <App />)

    const title = await screen.findByRole('heading', {
      level: 1,
      name: /Add model pricing importer/,
    })
    const header = within(title.closest('header')!)
    expect(await header.findByText('runner-01')).toBeInTheDocument()
    expect(header.getByText('4 entrada · 32 salida', { exact: false })).toBeInTheDocument()
    expect(header.getByText(/caché 28\.437 \/ 4256/)).toBeInTheDocument()
    expect(header.getByText('Llega al terminar')).toBeInTheDocument()
    expect(header.getByText('Conectando…')).toBeInTheDocument()

    // Interrumpir pide una confirmación sencilla.
    fireEvent.click(header.getByRole('button', { name: 'Cancelar agente' }))
    expect(header.getByText(/¿Cancelar el agente\?/)).toBeInTheDocument()
    fireEvent.click(header.getByRole('button', { name: 'No' }))
    fireEvent.click(header.getByRole('button', { name: 'Cancelar agente' }))
    fireEvent.click(header.getByRole('button', { name: 'Sí, cancelar' }))
    expect(await header.findByText(/Cancelación solicitada/)).toBeInTheDocument()
  })

  it('una ejecución terminada muestra el coste y no ofrece cancelar', async () => {
    vi.stubGlobal('EventSource', FakeEventSource)
    stubApi({
      [`/api/workflow-runs/${runView.id}`]: runView,
      [`/api/agent-runs/${agentId}`]: {
        agent: runView.stages[0].agents[0],
        workflowRunId: runView.id,
        prompts: [],
      },
      '/api/runners': runners,
      '/api/runners?archived=all': runners,
    })
    renderAt(`/runs/${runView.id}`, <App />)
    expect((await screen.findAllByText('Completada')).length).toBeGreaterThan(0)
    expect(screen.getAllByText('0,0574 US$').length).toBeGreaterThan(0)
    expect(screen.getByText('42 s')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cancelar agente' })).not.toBeInTheDocument()
    // La cuota que se atribuye a la ejecución: la ventana de 5 h y, debajo, cada CLI.
    const quota = screen.getByText('Cuota', { selector: 'dt' }).parentElement!
    expect(quota).toHaveTextContent('2 % de 5 h')
    expect(quota).toHaveTextContent('Claude: 2 % de 5 h · 0,4 % semanal')
  })

  it('el formulario de lanzar envía solo los límites rellenados', async () => {
    // Tras lanzar, navega a la ejecución, que abre el stream de eventos.
    vi.stubGlobal('EventSource', FakeEventSource)
    const fetch = stubApi({
      '/api/work-items/w1': {
        id: 'w1',
        projectId: 'p1',
        key: 'TKM-1',
        title: 'T',
        description: null,
        type: 'BUG',
        externalRef: null,
        status: 'OPEN',
        createdAt: '',
      },
      '/api/projects/p1/repositories': [
        {
          id: 'repo1',
          projectId: 'p1',
          name: 'demo',
          localPath: '/r',
          remoteUrl: null,
          defaultBranch: 'main',
          validationCommand: null,
          testReportPaths: [],
          protectedPaths: [],
          agentPolicy: {
            allowedTools: ['Read', 'Bash(git:*)'],
            permissionMode: 'dontAsk',
            environment: null,
            maxTurns: null,
            maxBudgetUsd: 1.5,
            timeoutMinutes: 10,
          },
          agentPolicyCustom: true,
          createdAt: '',
        },
      ],
      'GET /api/work-items/w1/runs': [],
      'POST /api/work-items/w1/runs': runningRun,
      [`/api/workflow-runs/${runningRun.id}`]: runningRun,
      '/api/workflows': [adhoc.summary],
      '/api/workflow-versions/v-adhoc': adhoc.detail,
      '/api/providers': providers,
    })
    renderAt('/work-items/w1', <App />)
    const open = await screen.findByRole('button', { name: 'Nueva ejecución' })
    await waitFor(() => expect(open).toBeEnabled())
    fireEvent.click(open)
    fireEvent.change(await screen.findByLabelText('Prompt'), { target: { value: 'Haz X' } })
    fireEvent.change(screen.getByLabelText('Turnos máximos'), { target: { value: '7' } })
    // Los proveedores sin runners en línea no se pueden elegir.
    const provider = screen.getByLabelText('Proveedor')
    await waitFor(() =>
      expect(within(provider).getByRole('option', { name: /Antigravity CLI/ })).toBeDisabled(),
    )
    expect(within(provider).getByRole('option', { name: 'Codex' })).toBeEnabled()
    fireEvent.change(provider, { target: { value: 'codex' } })
    expect(screen.getByLabelText('Modelo')).toHaveAttribute(
      'placeholder',
      'el predeterminado de Codex',
    )
    fireEvent.change(screen.getByLabelText('Modelo'), { target: { value: 'gpt-5.5' } })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Lanzar' })).toBeEnabled())
    // Se ve la política del repositorio y sus máximos.
    expect(
      screen.getByText(
        (_, el) => el?.tagName === 'P' && !!el.textContent?.startsWith('Política del repositorio:'),
      ),
    ).toHaveTextContent(
      'Política del repositorio: herramientas Read, Bash(git:*), modo dontAsk, entorno el que' +
        ' permite el runner.',
    )
    expect(screen.getByLabelText('Presupuesto (US$) (hasta 1.5)')).toHaveAttribute('max', '1.5')
    fireEvent.click(screen.getByRole('button', { name: 'Lanzar' }))

    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        '/api/work-items/w1/runs',
        expect.objectContaining({ method: 'POST' }),
      ),
    )
    const call = fetch.mock.calls.find(([, init]) => init?.method === 'POST')!
    expect(JSON.parse(call[1]!.body as string)).toEqual({
      repositoryId: 'repo1',
      definitionId: 'v-adhoc',
      inputs: { prompt: 'Haz X' },
      maxTurns: 7,
      provider: 'codex',
      model: 'gpt-5.5',
    })
    // Termina en la página de la ejecución lanzada.
    expect(
      await screen.findByRole('heading', { level: 1, name: /Add model pricing importer/ }),
    ).toBeInTheDocument()
  })

  it('lanzar otro workflow pide sus datos y enseña la política de cada fase', async () => {
    vi.stubGlobal('EventSource', FakeEventSource)
    const review = publishedWorkflow('review', 'v-review', {
      name: 'Revisión',
      inputs: [
        { name: 'issue', type: 'string', required: true, defaultValue: null, description: null },
        { name: 'rondas', type: 'number', required: false, defaultValue: 2, description: null },
        {
          name: 'borrador',
          type: 'boolean',
          required: false,
          defaultValue: false,
          description: null,
        },
      ],
      stages: [stage('plan', null), stage('fix', 'fixer', ['plan'])],
    })
    const fetch = stubApi({
      '/api/work-items/w1': workItem,
      '/api/projects/p1/repositories': [
        {
          id: 'repo1',
          projectId: 'p1',
          name: 'demo',
          localPath: '/r',
          remoteUrl: null,
          defaultBranch: 'main',
          validationCommand: null,
          testReportPaths: [],
          protectedPaths: [],
          agentPolicy: {
            allowedTools: ['Read', 'Edit'],
            permissionMode: 'acceptEdits',
            environment: [],
            maxTurns: null,
            maxBudgetUsd: null,
            timeoutMinutes: null,
          },
          agentPolicyCustom: false,
          createdAt: '',
        },
      ],
      'GET /api/work-items/w1/runs': [],
      'POST /api/work-items/w1/runs': runningRun,
      [`/api/workflow-runs/${runningRun.id}`]: runningRun,
      '/api/workflows': [review.summary, adhoc.summary],
      '/api/workflow-versions/v-adhoc': adhoc.detail,
      '/api/workflow-versions/v-review': review.detail,
      '/api/workflow-versions/v-review/effective-policy?repositoryId=repo1': [
        {
          stage: 'plan',
          name: null,
          agent: null,
          allowedTools: ['Read', 'Edit'],
          permissionMode: 'acceptEdits',
          environment: [],
          maxTurns: null,
          maxBudgetUsd: null,
          timeoutMinutes: null,
        },
        {
          stage: 'fix',
          name: null,
          agent: 'fixer',
          allowedTools: ['Read'],
          permissionMode: 'plan',
          environment: [],
          maxTurns: 10,
          maxBudgetUsd: null,
          timeoutMinutes: null,
        },
      ],
    })
    renderAt('/work-items/w1', <App />)
    fireEvent.click(await screen.findByRole('button', { name: 'Nueva ejecución' }))
    // adhoc sale el primero y es el que se elige por defecto.
    const select = await screen.findByLabelText('Workflow')
    await waitFor(() => expect(select).toHaveValue('adhoc'))
    expect(
      within(select)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Agente suelto · v1', 'Revisión · v1'])
    fireEvent.change(select, { target: { value: 'review' } })

    fireEvent.change(await screen.findByLabelText('Issue'), { target: { value: '#42' } })
    expect(screen.getByLabelText('Rondas')).toHaveValue(2)
    fireEvent.click(screen.getByLabelText('Borrador'))
    const policies = await screen.findByRole('region', { name: 'Política de cada fase' })
    expect(
      await within(policies).findByText(
        (_, el) => el?.tagName === 'LI' && /^fix/.test(el.textContent ?? ''),
      ),
    ).toHaveTextContent('fix · agente fixer: herramientas Read; modo plan; 10 turnos')
    expect(
      within(policies).getByText(
        (_, el) => el?.tagName === 'LI' && /^plan/.test(el.textContent ?? ''),
      ),
    ).toHaveTextContent('plan: herramientas Read, Edit; modo acceptEdits; límites del lanzamiento')

    await waitFor(() => expect(screen.getByRole('button', { name: 'Lanzar' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Lanzar' }))
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        '/api/work-items/w1/runs',
        expect.objectContaining({ method: 'POST' }),
      ),
    )
    const call = fetch.mock.calls.find(([, init]) => init?.method === 'POST')!
    expect(JSON.parse(call[1]!.body as string)).toEqual({
      repositoryId: 'repo1',
      definitionId: 'v-review',
      inputs: { issue: '#42', rondas: 2, borrador: true },
    })
  })

  it('la vista de la ejecución enseña las fases que esperan y las omitidas', async () => {
    vi.stubGlobal('EventSource', FakeEventSource)
    const base = runningRun.stages[0]
    const pendingStage = (id: string, stageKey: string, status: string, dependsOn: string[]) => ({
      ...base,
      id,
      stageKey,
      status,
      startedAt: null,
      finishedAt: null,
      agent: null,
      dependsOn: dependsOn.map((d) => ({ stage: d, optional: false })),
      agents: [],
    })
    const run = {
      ...runningRun,
      workflow: { key: 'dag', version: 3, name: 'Tres fases' },
      stages: [
        { ...base, stageKey: 'plan' },
        pendingStage('s-fix', 'fix', 'PENDING', ['plan']),
        pendingStage('s-gate', 'gate', 'SKIPPED', []),
        pendingStage('s-ship', 'ship', 'SKIPPED', ['gate']),
      ],
    }
    stubApi({
      [`/api/workflow-runs/${run.id}`]: run,
      [`/api/agent-runs/${agentId}`]: agentRunDetail,
      [`/api/events?workflowRunId=${run.id}&limit=500`]: [],
    })
    renderAt(`/runs/${run.id}`, <App />)
    const tree = await screen.findByRole('navigation', { name: 'Fases y agentes' })
    // Por defecto, el grafo (en su propio trozo): las mismas notas en cada caja.
    const graph = await within(tree).findByRole('group', { name: 'Fases de la ejecución' })
    expect(within(graph).getByText('Espera a plan')).toBeInTheDocument()
    expect(within(graph).getByText('Omitida porque se omitió gate')).toBeInTheDocument()
    expect(within(graph).getByRole('button', { name: '2. fix: Pendiente' })).toBeInTheDocument()
    // plan→fix y gate→ship; la que sale de una fase omitida va apagada.
    expect(graph.querySelectorAll('.react-flow__edge')).toHaveLength(2)
    expect(graph.querySelectorAll('.graph-edge-dim')).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: 'Lista' }))
    expect(within(tree).queryByRole('group', { name: 'Fases de la ejecución' })).toBeNull()
    expect(within(tree).getByText('Espera a plan')).toBeInTheDocument()
    expect(within(tree).getByText('Omitida porque se omitió gate')).toBeInTheDocument()
    expect(within(tree).getByText('Pendiente')).toBeInTheDocument()
    expect(localStorage.getItem('skynet.runProgress.view')).toBe('list')
    localStorage.removeItem('skynet.runProgress.view')
    expect(screen.getByRole('link', { name: /Tres fases v3/ })).toHaveAttribute(
      'href',
      '/workflows/dag',
    )
  })

  it('el menú de tema fija data-theme en el documento', async () => {
    stubApi({ '/api/runners': runners, '/api/runners?archived=all': runners })
    renderAt('/runners', <App />)
    fireEvent.keyDown(await screen.findByRole('button', { name: 'Tema: Sistema' }), {
      key: 'Enter',
    })
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Oscuro' }))
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark')
    fireEvent.keyDown(await screen.findByRole('button', { name: 'Tema: Oscuro' }), {
      key: 'Enter',
    })
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Sistema' }))
    expect(document.documentElement).not.toHaveAttribute('data-theme')
  })

  it('la barra lateral se pliega, lo recuerda y los enlaces conservan su nombre', async () => {
    stubApi({ '/api/runners': runners, '/api/runners?archived=all': runners })
    renderAt('/runners', <App />)
    fireEvent.click(await screen.findByRole('button', { name: 'Plegar la barra lateral' }))
    expect(screen.getByRole('button', { name: 'Desplegar la barra lateral' })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    expect(localStorage.getItem('skynet.sidebar.collapsed')).toBe('1')
    const nav = screen.getByRole('navigation', { name: 'Navegación principal' })
    expect(within(nav).getByRole('link', { name: 'Proyectos' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Desplegar la barra lateral' }))
    expect(localStorage.getItem('skynet.sidebar.collapsed')).toBe('0')
  })

  it('las migas nombran el proyecto y el trabajo', async () => {
    stubApi({
      '/api/work-items/w1': workItem,
      '/api/projects/p1': {
        id: 'p1',
        key: 'TKM',
        name: 'TokenMeter',
        description: null,
        createdAt: '',
      },
      '/api/work-items/w1/runs': [],
      '/api/projects/p1/repositories': [],
    })
    renderAt('/work-items/w1', <App />)
    const crumbs = await screen.findByRole('navigation', { name: 'Migas' })
    expect(await within(crumbs).findByRole('link', { name: 'TokenMeter' })).toHaveAttribute(
      'href',
      '/projects/p1',
    )
    expect(within(crumbs).getByText('TKM-7')).toHaveAttribute('aria-current', 'page')
    expect(within(crumbs).getByText('Espacio de trabajo')).toBeInTheDocument()
    // En el móvil solo se ve «‹ padre».
    expect(within(crumbs).getByRole('link', { name: 'Volver a TokenMeter' })).toHaveAttribute(
      'href',
      '/projects/p1',
    )
  })

  it('las migas de una sección empiezan por su área', async () => {
    stubApi({ '/api/runners': runners, '/api/runners?archived=all': runners })
    renderAt('/runners', <App />)
    const crumbs = await screen.findByRole('navigation', { name: 'Migas' })
    expect(within(crumbs).getByText('Administración')).toBeInTheDocument()
    expect(within(crumbs).getByText('Agentes')).toHaveAttribute('aria-current', 'page')
    expect(within(crumbs).queryByRole('link', { name: /^Volver a/ })).toBeNull()
  })

  it('el móvil lleva Inicio, Proyectos, Fábrica, Aprobar y Más, con todo agrupado en Más', async () => {
    stubApi({ '/api/runners': runners, '/api/runners?archived=all': runners })
    renderAt('/runners', <App />)
    const mobile = await screen.findByRole('navigation', { name: 'Navegación móvil' })
    expect(within(mobile).getByRole('link', { name: 'Fábrica' })).toHaveAttribute('href', '/runs')
    expect(within(mobile).getByRole('link', { name: 'Aprobar' })).toHaveAttribute(
      'href',
      '/approvals',
    )
    fireEvent.click(within(mobile).getByRole('button', { name: 'Más' }))
    const all = await screen.findByRole('navigation', { name: 'Todas las secciones' })
    const admin = within(all).getByRole('group', { name: 'Administración' })
    expect(within(admin).getByRole('link', { name: 'Agentes' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(within(all).getByRole('link', { name: /^Memoria/ })).toHaveAttribute(
      'href',
      '/approvals',
    )
  })

  it('⌘K busca un trabajo por su clave y lo abre', async () => {
    stubApi({
      '/api/projects': [
        { id: 'p1', key: 'TKM', name: 'TokenMeter', description: null, createdAt: '' },
      ],
      '/api/projects/p1/work-items': [workItem],
      '/api/workflow-runs?size=30': runPage,
      '/api/runners': runners,
      '/api/runners?archived=all': runners,
      '/api/work-items/w1': workItem,
      '/api/work-items/w1/runs': [],
      '/api/projects/p1/repositories': [],
    })
    renderAt('/runners', <App />)
    await screen.findByRole('heading', { level: 1, name: 'Runners' })
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    const input = await screen.findByPlaceholderText(/Buscar ejecución/)
    fireEvent.change(input, { target: { value: 'TKM-7' } })
    fireEvent.click(await screen.findByRole('option', { name: /Arreglar la suma/ }))
    expect(
      await screen.findByRole('heading', { level: 1, name: /Arreglar la suma/ }),
    ).toBeInTheDocument()
  })
  describe('inspector de la ejecución', () => {
    /** Pestaña del inspector (la principal «Resumen» de la ejecución se llama igual). */
    const agentTab = (name: string) =>
      within(screen.getByRole('tablist', { name: 'Detalle del agente' })).getByRole('tab', { name })
    const findAgentTab = async (name: string) =>
      within(await screen.findByRole('tablist', { name: 'Detalle del agente' })).getByRole('tab', {
        name,
      })

    const runId = runView.id
    const agent = runView.stages[0].agents[0]
    const toolStarted = storedEvent as StoredEvent
    const at = (sequence: number, type: string, payload: Record<string, unknown>) => ({
      ...toolStarted,
      sequence,
      eventId: `e${sequence}`,
      type,
      payload,
    })
    const toolCompleted = at(1043, 'agent.tool.completed', {
      toolUseId: 'toolu_01A',
      name: 'Read',
      isError: false,
      output: 'x'.repeat(2500),
    })
    const message = at(1044, 'agent.message.received', { text: '<img src=x onerror=alert(1)>' })

    function openRun(query = '', routes: Record<string, unknown> = {}) {
      vi.stubGlobal('EventSource', FakeEventSource)
      const fetch = stubApi({
        [`/api/workflow-runs/${runId}`]: runView,
        [`/api/agent-runs/${agent.id}`]: agentRunDetail,
        '/api/runners': runners,
        '/api/runners?archived=all': runners,
        [`/api/events/${toolCompleted.sequence}`]: toolCompleted,
        [`/api/events/${toolStarted.sequence}`]: toolStarted,
        ...routes,
      })
      // Casi todas miran el detalle (paneles e inspector); las del progreso piden `main=summary`.
      const main = query.includes('main=') ? '' : `${query ? '&' : '?'}main=detail`
      renderAt(`/runs/${runId}${query}${main}`, <App />)
      return fetch
    }

    /** Llamadas a la API con ese método y ruta, con su cuerpo. */
    function calls(fetch: ReturnType<typeof vi.fn>, method: string, path: string) {
      return fetch.mock.calls
        .filter(([url, init]) => String(url).endsWith(path) && init?.method === method)
        .map(([, init]) => (init?.body ? JSON.parse(String(init.body)) : null))
    }

    const resumed = conversation.turns[1].agent

    it('la conversación encadena las invocaciones y continúa desde la última', async () => {
      const fetch = openRun('?tab=conversation', {
        [`/api/agent-runs/${agent.id}/conversation`]: conversation,
        [`POST /api/agent-runs/${resumed.id}/messages`]: { ...runView, id: 'nueva' },
        '/api/workflow-runs/nueva': { ...runView, id: 'nueva' },
      })
      const panel = await screen.findByRole('tabpanel', { name: 'Conversación' })
      expect(
        await within(panel).findByText('Implementa el importador de precios de modelos'),
      ).toBeInTheDocument()
      expect(
        within(panel).getByText('He añadido `PricingImporter` y sus tests.'),
      ).toBeInTheDocument()
      expect(within(panel).getByText('Reanudación')).toBeInTheDocument()
      expect(within(panel).getByRole('link', { name: 'Ver invocación' })).toHaveAttribute(
        'href',
        `/runs/${conversation.turns[1].workflowRunId}?agent=${resumed.id}`,
      )

      // Continúa desde la última invocación de la sesión, y dice dónde.
      const composer = within(panel).getByRole('form', { name: 'Continuar la conversación' })
      expect(within(composer).getByText(resumed.workspace!.path)).toBeInTheDocument()
      expect(await within(composer).findByText(/runner-01/)).toBeInTheDocument()
      fireEvent.change(within(composer).getByLabelText('Mensaje'), {
        target: { value: 'Añade un test' },
      })
      fireEvent.click(within(composer).getByRole('button', { name: 'Enviar' }))
      await waitFor(() =>
        expect(calls(fetch, 'POST', `/api/agent-runs/${resumed.id}/messages`)).toEqual([
          { text: 'Añade un test' },
        ]),
      )
      // Y lleva a la ejecución nueva.
      await waitFor(() =>
        expect(calls(fetch, 'GET', '/api/workflow-runs/nueva').length).toBeGreaterThan(0),
      )
    })

    it('la caja de mensaje espera a que termine la invocación en curso', async () => {
      const running = { ...resumed, status: 'THINKING', finishedAt: null }
      openRun('?tab=conversation', {
        [`/api/agent-runs/${agent.id}/conversation`]: {
          turns: [conversation.turns[0], { ...conversation.turns[1], agent: running }],
        },
      })
      expect(
        await screen.findByText('Podrás escribir cuando termine la invocación en curso.'),
      ).toBeInTheDocument()
      expect(screen.getByLabelText('Mensaje')).toBeDisabled()
    })

    it('reintentar y bifurcar explican su alcance antes de confirmar', async () => {
      const fetch = openRun('', {
        [`POST /api/agent-runs/${agent.id}/retry`]: { ...runView, id: 'reintento' },
        [`POST /api/agent-runs/${agent.id}/fork`]: { ...runView, id: 'fork' },
        // Cada acción lleva a la ejecución nueva.
        '/api/workflow-runs/reintento': { ...runView, id: 'reintento' },
        '/api/workflow-runs/fork': { ...runView, id: 'fork' },
      })
      fireEvent.click(await screen.findByRole('button', { name: 'Reintentar…' }))
      expect(screen.getByText(/mismo prompt y los mismos límites/)).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
      await waitFor(() =>
        expect(calls(fetch, 'POST', `/api/agent-runs/${agent.id}/retry`)).toHaveLength(1),
      )
      // La ejecución nueva se abre en la misma página, que se vuelve a pintar sin el panel.
      await waitFor(() => expect(screen.queryByText('Reintentar el agente')).toBeNull())

      fireEvent.click(await screen.findByRole('button', { name: 'Bifurcar…' }))
      expect(screen.getByText(/cambios sin confirmar incluidos/)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Bifurcar' })).toBeDisabled()
      fireEvent.change(screen.getByLabelText('Mensaje para el fork'), {
        target: { value: 'Prueba otra cosa' },
      })
      fireEvent.click(screen.getByRole('button', { name: 'Bifurcar' }))
      await waitFor(() =>
        expect(calls(fetch, 'POST', `/api/agent-runs/${agent.id}/fork`)).toEqual([
          { text: 'Prueba otra cosa' },
        ]),
      )
      await waitFor(() =>
        expect(calls(fetch, 'GET', '/api/workflow-runs/fork').length).toBeGreaterThan(0),
      )
    })

    it('eliminar el worktree explica qué se pierde antes de confirmar', async () => {
      const fetch = openRun('', {
        [`POST /api/agent-runs/${agent.id}/workspace/cleanup`]: agentRunDetail,
      })
      fireEvent.click(await screen.findByRole('button', { name: 'Eliminar worktree…' }))
      expect(screen.getByText(/se conservan en el repositorio/)).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Eliminar' }))
      await waitFor(() =>
        expect(calls(fetch, 'POST', `/api/agent-runs/${agent.id}/workspace/cleanup`)).toHaveLength(
          1,
        ),
      )
      await waitFor(() => expect(screen.queryByText('Eliminar el worktree')).toBeNull())
    })

    it('con el worktree eliminado no deja continuar, bifurcar ni verificar', async () => {
      const removed = {
        ...agent,
        workspace: { ...agent.workspace!, removedAt: '2026-10-07T10:00:00Z' },
      }
      openRun('?tab=conversation', {
        [`/api/workflow-runs/${runId}`]: {
          ...runView,
          stages: [{ ...runView.stages[0], agents: [removed] }],
        },
        [`/api/agent-runs/${agent.id}/conversation`]: {
          turns: [{ ...conversation.turns[0], agent: removed }],
        },
      })
      expect(await screen.findByText(/Worktree eliminado el/)).toBeInTheDocument()
      expect(
        await screen.findByText('El worktree de esta sesión se eliminó: no se puede continuar.'),
      ).toBeInTheDocument()
      expect(screen.getByLabelText('Mensaje')).toBeDisabled()
      expect(screen.queryByRole('button', { name: 'Bifurcar…' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Eliminar worktree…' })).toBeNull()
    })

    it('una reanudación enlaza con el agente del que parte y no ofrece reintentar', async () => {
      const child = {
        ...agent,
        kind: 'RESUME',
        parentAgentRunId: 'a1b2c3d4-0000-4000-8000-000000000000',
      }
      openRun('?main=summary', {
        [`/api/workflow-runs/${runId}`]: {
          ...runView,
          stages: [{ ...runView.stages[0], agents: [child] }],
        },
      })
      const nav = await screen.findByRole('navigation', { name: 'Fases y agentes' })
      expect(within(nav).getByText(/reanudación del/)).toBeInTheDocument()
      expect(within(nav).getByRole('link', { name: 'agente a1b2c3d4' })).toHaveAttribute(
        'href',
        '/agent-runs/a1b2c3d4-0000-4000-8000-000000000000',
      )
      expect(screen.getByRole('button', { name: 'Bifurcar…' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Reintentar…' })).toBeNull()
    })

    it('elige por defecto el agente de la cabecera y muestra su resumen', async () => {
      openRun('?main=summary')
      const nav = await screen.findByRole('navigation', { name: 'Fases y agentes' })
      expect(within(nav).getByRole('button', { name: /claude-code/ })).toHaveAttribute(
        'aria-current',
        'true',
      )
      fireEvent.click(screen.getByRole('tab', { name: 'Detalle' }))
      expect(agentTab('Resumen')).toHaveAttribute('aria-selected', 'true')
      const inspector = within(screen.getByRole('region', { name: 'Inspector del agente' }))
      expect(inspector.getByText('claude-opus-5-5')).toBeInTheDocument()
    })

    it('abre la pestaña de la URL y empareja cada herramienta con su resultado', async () => {
      openRun(`?agent=${agent.id}&tab=tools`)
      expect(await screen.findByRole('tab', { name: 'Herramientas' })).toHaveAttribute(
        'aria-selected',
        'true',
      )
      FakeEventSource.last!.emit(toolStarted, toolCompleted)
      const inspector = within(screen.getByRole('region', { name: 'Inspector del agente' }))
      expect(await inspector.findByText('Read')).toBeInTheDocument()
      expect(inspector.getByText(': /w/README.md')).toBeInTheDocument()
      expect(inspector.getByText('Hecha')).toBeInTheDocument()

      // La salida larga sale recortada hasta pedirla entera.
      expect(inspector.getByText(/x{2000}…/)).toBeInTheDocument()
      fireEvent.click(inspector.getByRole('button', { name: /Ver completo/ }))
      expect(inspector.getByText('x'.repeat(2500))).toBeInTheDocument()

      // El evento original se lee de la API.
      fireEvent.click(inspector.getByRole('button', { name: 'Evento de resultado #1043' }))
      expect(agentTab('Evento original')).toHaveAttribute('aria-selected', 'true')
      expect(await screen.findByText('“agent.tool.completed”')).toBeInTheDocument()
    })

    it('la pestaña Coste enseña la cuota atribuida al agente', async () => {
      openRun(`?agent=${agent.id}&tab=cost`)
      const inspector = within(await screen.findByRole('region', { name: 'Inspector del agente' }))
      expect(await inspector.findByRole('heading', { name: 'Cuota' })).toBeInTheDocument()
      expect(
        inspector.getByText('Claude Code · Ventana de 5 h').nextElementSibling,
      ).toHaveTextContent('2 % (medido)')
      expect(inspector.getByText('Claude Code · Semana').nextElementSibling).toHaveTextContent(
        '0,4 % (medido)',
      )
    })

    it('el progreso abre los agentes de la fase y elige uno', async () => {
      openRun('?main=summary')
      const progress = await screen.findByRole('navigation', { name: 'Fases y agentes' })
      const step = within(progress).getByRole('button', { name: /^1\. / })
      expect(step).toHaveAttribute('aria-pressed', 'true')
      fireEvent.click(step)
      const agentButton = within(progress).getByRole('button', { name: /claude-code START/ })
      fireEvent.click(agentButton)
      expect(agentButton).toHaveAttribute('aria-current', 'true')
      expect(agentTab('Resumen')).toHaveAttribute('aria-selected', 'true')
    })

    it('la cascada pone agentes y herramientas en el mismo eje y abre la barra elegida', async () => {
      openRun('?view=waterfall')
      await findAgentTab('Resumen')
      FakeEventSource.last!.emit(toolStarted, toolCompleted)
      const panel = within(screen.getByRole('tabpanel', { name: 'Cascada' }))
      expect(panel.getByRole('button', { name: /^claude-code START: 40 s$/ })).toBeInTheDocument()
      const bar = panel.getByRole('button', { name: 'Read /w/README.md: 0 s, hecha' })
      fireEvent.click(bar)
      expect(bar).toHaveAttribute('aria-current', 'true')
      expect(screen.getByRole('tab', { name: 'Herramientas' })).toHaveAttribute(
        'aria-selected',
        'true',
      )
    })

    it('la conversación intercala las herramientas, plegadas', async () => {
      openRun()
      await findAgentTab('Resumen')
      FakeEventSource.last!.emit(toolStarted, toolCompleted, message)
      const panel = within(screen.getByRole('tabpanel', { name: 'Conversación' }))
      const card = (await panel.findByText('Read')).closest('details')!
      expect(card).not.toHaveAttribute('open')
      expect(within(card).getByText('/w/README.md')).toBeInTheDocument()
      expect(within(card).getByText('Hecha')).toBeInTheDocument()
      // Primero la herramienta (#1042) y después el mensaje (#1044), en orden de llegada.
      const order = [...document.querySelectorAll('.run-activity .tool-card, .run-activity .msg')]
      expect(order.map((el) => el.className)).toEqual(['tool-card', 'msg'])
    })

    it('pinta los mensajes del agente como texto, nunca como HTML', async () => {
      // ?tab=messages es el enlace antiguo a la pestaña del inspector; ahora Conversación es la
      // vista por defecto de la actividad.
      openRun('?tab=messages')
      expect(await screen.findByRole('tab', { name: 'Conversación' })).toHaveAttribute(
        'aria-selected',
        'true',
      )
      expect(agentTab('Resumen')).toHaveAttribute('aria-selected', 'true')
      FakeEventSource.last!.emit(message)
      expect(await screen.findByText('<img src=x onerror=alert(1)>')).toBeInTheDocument()
      expect(document.querySelector('.run-activity img')).toBeNull()
    })

    it('muestra el prompt con el que se lanzó el agente', async () => {
      openRun('?tab=prompt')
      expect(
        await screen.findByText('Implementa el importador de precios de modelos'),
      ).toBeInTheDocument()
    })

    it('las flechas recorren las pestañas', async () => {
      openRun()
      const summary = await findAgentTab('Resumen')
      fireEvent.keyDown(summary, { key: 'ArrowRight' })
      expect(agentTab('Prompt')).toHaveAttribute('aria-selected', 'true')
      expect(agentTab('Prompt')).toHaveFocus()
      fireEvent.keyDown(agentTab('Prompt'), { key: 'End' })
      expect(agentTab('Evento original')).toHaveAttribute('aria-selected', 'true')
      fireEvent.keyDown(agentTab('Evento original'), {
        key: 'ArrowRight',
      })
      expect(agentTab('Resumen')).toHaveAttribute('aria-selected', 'true')
    })

    it('elegir una entrada del timeline la abre y enseña sus eventos originales', async () => {
      openRun('?view=events')
      await findAgentTab('Resumen')
      FakeEventSource.last!.emit(toolStarted, toolCompleted)
      const timeline = within(screen.getByRole('tabpanel', { name: /^Eventos/ }))
      // Inicio y fin de la herramienta forman una sola entrada.
      const entry = timeline.getByRole('button', {
        name: /agent\.tool\.started.*Read: \/w\/README\.md/,
      })
      expect(timeline.queryByRole('button', { name: /#1043/ })).not.toBeInTheDocument()
      fireEvent.click(entry)
      expect(await screen.findByText('“agent.tool.started”')).toBeInTheDocument()

      // La entrada elegida se abre: cada evento original se puede abrir por separado.
      expect(timeline.getByRole('button', { name: /Abrir|Cerrar/ })).toHaveAttribute(
        'aria-expanded',
        'true',
      )
      const completed = timeline.getByRole('button', { name: /#1043/ })
      fireEvent.click(completed)
      expect(completed).toHaveAttribute('aria-current', 'true')
      expect(await screen.findByText('“agent.tool.completed”')).toBeInTheDocument()
    })

    it('el timeline se recorre con el teclado', async () => {
      openRun('?view=events')
      await findAgentTab('Resumen')
      FakeEventSource.last!.emit(message, toolStarted, toolCompleted)
      const timeline = within(screen.getByRole('tabpanel', { name: /^Eventos/ }))
      const first = timeline.getByRole('button', { name: /Mensaje: / })
      first.focus()
      fireEvent.keyDown(first, { key: 'ArrowDown' })
      const tool = timeline.getByRole('button', { name: /agent\.tool\.started.*Read: / })
      await waitFor(() => expect(tool).toHaveFocus())

      fireEvent.keyDown(tool, { key: 'ArrowRight' })
      expect(timeline.getByRole('button', { name: /Cerrar: Read/ })).toHaveAttribute(
        'aria-expanded',
        'true',
      )
      fireEvent.keyDown(tool, { key: 'ArrowLeft' })
      expect(timeline.queryByRole('button', { name: /#1043/ })).not.toBeInTheDocument()
    })

    it('los filtros salen de la URL y avisan si ocultan el evento elegido', async () => {
      openRun(`?view=events&tab=event&seq=${toolCompleted.sequence}&f.kind=message`)
      await screen.findByRole('tab', { name: 'Evento original' })
      FakeEventSource.last!.emit(toolStarted, toolCompleted, message)
      const timeline = within(screen.getByRole('tabpanel', { name: /^Eventos/ }))
      expect(timeline.getByLabelText('Tipo')).toHaveDisplayValue('Mensajes')
      expect(timeline.getByRole('button', { name: /Mensaje: <img/ })).toBeInTheDocument()
      expect(timeline.queryByRole('button', { name: /Read: / })).not.toBeInTheDocument()
      expect(timeline.getByText(/no se ve con estos filtros/)).toBeInTheDocument()

      fireEvent.click(timeline.getByRole('button', { name: 'Quitar filtros' }))
      expect(timeline.getByLabelText('Tipo')).toHaveDisplayValue('Todos')
      expect(timeline.getByRole('button', { name: /#1043/ })).toHaveAttribute(
        'aria-current',
        'true',
      )
    })
  })

  it('aplica los eventos en vivo a la cabecera sin volver a pedir la ejecución', async () => {
    vi.stubGlobal('EventSource', FakeEventSource)
    const fetch = stubApi({
      [`/api/workflow-runs/${runningRun.id}`]: runningRun,
      [`/api/agent-runs/${agentId}`]: agentRunDetail,
      '/api/runners': runners,
      '/api/runners?archived=all': runners,
    })
    renderAt(`/runs/${runningRun.id}`, <App />)
    await screen.findByRole('heading', { level: 1, name: /Add model pricing/ })
    FakeEventSource.last!.emit({
      ...(storedEvent as StoredEvent),
      workflowRunId: runningRun.id,
      aggregateId: agentId,
      sequence: 2000,
      payload: { toolUseId: 'g', name: 'Grep', input: { pattern: 'price' } },
    })
    // La herramienta en curso sale bajo su fase, en el progreso.
    const progress = screen.getByRole('navigation', { name: 'Fases y agentes' })
    expect(await within(progress).findByText('Grep')).toBeInTheDocument()
    const runFetches = fetch.mock.calls.filter(
      ([url]) => url === `/api/workflow-runs/${runningRun.id}`,
    )
    expect(runFetches).toHaveLength(1)
  })

  it('la actividad pinta lo último arriba, de 50 en 50, con día y hora', async () => {
    vi.stubGlobal('EventSource', FakeEventSource)
    stubApi({})
    renderAt('/activity', <App />)
    await screen.findByRole('heading', { name: /Actividad/ })
    FakeEventSource.last!.emit(
      ...Array.from({ length: 120 }, (_, i) => ({
        ...(storedEvent as StoredEvent),
        sequence: i + 1,
        type: 'agent.message.received',
        payload: { text: `mensaje ${i + 1}` },
      })),
    )
    const table = await screen.findByRole('table')
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual(['Fecha y hora', 'Origen', 'Tipo', 'Descripción'])
    const rows = () => within(table).getAllByRole('row').slice(1)
    expect(rows()).toHaveLength(50)
    expect(rows()[0]).toHaveTextContent('Mensaje: mensaje 120')
    expect(rows()[0]).toHaveTextContent(/\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}:\d{2}/)
    fireEvent.click(screen.getByRole('button', { name: 'Ver 50 más' }))
    expect(rows()).toHaveLength(100)
    fireEvent.click(screen.getByRole('button', { name: 'Ver 20 más' }))
    expect(rows()).toHaveLength(120)
    expect(screen.getByText('120 eventos')).toBeInTheDocument()
  })

  it('la actividad enlaza cada evento con el inspector de su ejecución', async () => {
    vi.stubGlobal('EventSource', FakeEventSource)
    stubApi({
      [`/api/workflow-runs/${runView.id}`]: runView,
      [`/api/agent-runs/${runView.stages[0].agents[0].id}`]: agentRunDetail,
      '/api/runners': runners,
      '/api/runners?archived=all': runners,
      [`/api/events/${storedEvent.sequence}`]: storedEvent,
    })
    renderAt('/activity', <App />)
    await screen.findByRole('heading', { name: /Actividad/ })
    FakeEventSource.last!.emit(storedEvent as StoredEvent)
    fireEvent.click(await screen.findByRole('link', { name: /Read: \/w\/README.md/ }))
    expect(await screen.findByRole('tab', { name: 'Evento original' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(await screen.findByText('Evento #1042')).toBeInTheDocument()
  })
})

import { fireEvent, screen, within } from '@testing-library/react'
import { Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Project } from '../api'
import { mockFetch, renderAt } from '../test/render'
import { WorkPage } from './WorkPage'

const project = (id: string, key: string, name: string): Project => ({
  id,
  key,
  name,
  description: null,
  createdAt: '2026-12-01T10:00:00Z',
  archivedAt: null,
})

const PROJECTS = [project('p1', 'DEMO', 'Demo'), project('p2', 'WEB', 'Web')]

describe('WorkPage', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('crea un trabajo eligiendo el proyecto, con el del filtro ya elegido', async () => {
    const fetchMock = vi.fn(
      mockFetch({
        '/api/projects': PROJECTS,
        '/api/work-items': [],
        '/api/work-items?projectId=p2': [],
        '/api/projects/p2/repositories': [],
        'POST /api/projects/p2/work-items': { id: 'w9', projectId: 'p2', title: 'Arreglar correo' },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)
    renderAt(
      '/work?project=p2',
      <Routes>
        <Route path="/work" element={<WorkPage />} />
        <Route path="/work-items/:id" element={<p>ficha del trabajo</p>} />
      </Routes>,
    )

    const open = await screen.findByRole('button', { name: 'Nuevo trabajo' })
    await vi.waitFor(() => expect(open).toBeEnabled())
    fireEvent.click(open)

    const sheet = await screen.findByRole('dialog', { name: 'Nuevo trabajo' })
    const labels = Array.from(sheet.querySelectorAll('label'), (l) => l.firstChild?.textContent)
    expect(labels).toEqual(['Título', 'Proyecto', 'Tipo', 'Descripción'])
    expect(within(sheet).getByLabelText('Proyecto')).toHaveValue('p2')

    fireEvent.change(within(sheet).getByLabelText('Título'), {
      target: { value: 'Arreglar correo' },
    })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Crear trabajo' }))

    expect(await screen.findByText('ficha del trabajo')).toBeInTheDocument()
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')!
    expect(post[0]).toContain('/api/projects/p2/work-items')
    expect(JSON.parse(post[1]!.body as string)).toMatchObject({
      title: 'Arreglar correo',
      type: 'FEATURE',
    })
  })
})

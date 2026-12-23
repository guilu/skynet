import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { api, WORK_ITEM_TYPES, type Project, type WorkItem, type WorkItemType } from '../../api'
import { ErrorMessage } from '../ErrorMessage'
import { Button } from '../ui/Button'
import { REACT } from '../companion/reactions'

/**
 * Crear un trabajo: lo que quieres conseguir. Desde un proyecto, en ese proyecto; desde Inicio
 * (FS-C) y desde Trabajos, se elige el proyecto bajo el título. Con varios repositorios se elige en cuál se trabaja
 * (FS-B); con uno solo, el servidor lo pone él, y sin elegir se quedará con el del primer
 * lanzamiento.
 */
export function NewWorkItemForm({
  projectId: fixedProject,
  projects = [],
  initialProjectId,
  onDone,
}: {
  /** El proyecto del trabajo; sin él, se elige entre `projects`. */
  projectId?: string
  projects?: Project[]
  /** El proyecto que sale elegido al abrir (p. ej. el del filtro de Trabajos). */
  initialProjectId?: string
  onDone: (item: WorkItem) => void
}) {
  const queryClient = useQueryClient()
  const [chosenProject, setChosenProject] = useState(
    projects.find((p) => p.id === initialProjectId)?.id ?? projects[0]?.id ?? '',
  )
  const projectId = fixedProject ?? chosenProject
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [type, setType] = useState<WorkItemType>('FEATURE')
  const [repositoryId, setRepositoryId] = useState('')
  const repos = useQuery({
    queryKey: ['repositories', projectId, undefined],
    queryFn: () => api.repositories(projectId),
    enabled: projectId !== '',
  })
  const active = (repos.data ?? []).filter((r) => r.archivedAt == null)
  const create = useMutation({
    meta: { skyny: REACT.workItemCreated },
    mutationFn: () =>
      api.createWorkItem(projectId, {
        title,
        description: description || undefined,
        type,
        repositoryId: repositoryId || undefined,
      }),
    onSuccess: async (item) => {
      await queryClient.invalidateQueries({ queryKey: ['work-items'] })
      onDone(item)
    },
  })
  const submit = (e: FormEvent) => {
    e.preventDefault()
    create.mutate()
  }

  return (
    <form className="form" onSubmit={submit}>
      <label>
        Título
        <input value={title} onChange={(e) => setTitle(e.target.value)} required />
      </label>
      {fixedProject == null && (
        <label>
          Proyecto
          <select
            value={chosenProject}
            onChange={(e) => {
              setChosenProject(e.target.value)
              setRepositoryId('')
            }}
            required
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.key} · {p.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        Tipo
        <select value={type} onChange={(e) => setType(e.target.value as WorkItemType)}>
          {WORK_ITEM_TYPES.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </select>
      </label>
      {active.length > 1 && (
        <label>
          Repositorio
          <select value={repositoryId} onChange={(e) => setRepositoryId(e.target.value)}>
            <option value="">Lo decido al lanzarlo</option>
            {active.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        Descripción
        <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={4} />
      </label>
      <div className="form-actions">
        <Button type="submit" disabled={create.isPending || projectId === ''}>
          {create.isPending ? 'Creando…' : 'Crear trabajo'}
        </Button>
      </div>
      <ErrorMessage error={create.error} />
    </form>
  )
}

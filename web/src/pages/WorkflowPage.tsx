import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { RISK_LABEL } from '../components/approval/approvalFormat'
import { FilePen, Rocket, Save, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import { api, ApiError, type DefinitionDetail, type VersionView } from '../api'
import { ArchivedBanner, ArchiveMenu } from '../components/archive/Archive'
import { ErrorMessage } from '../components/ErrorMessage'
import { Button } from '../components/ui/Button'
import { Sheet } from '../components/ui/Sheet'
import { LinesSkeleton } from '../components/ui/Skeleton'
import { DefinitionEditor } from '../components/workflow/DefinitionEditor'
import { ImportButton } from '../components/workflow/ImportButton'
import { SkynySays } from '../components/companion/SkynySays'
import { ProblemList } from '../components/workflow/ProblemList'
import { VersionPill } from '../components/workflow/status'
import { formatDateTime } from '../format'
import { ADHOC } from '../components/workflow/WorkflowCard'
import { REACT } from '../components/companion/reactions'

/**
 * Un workflow: sus versiones y, de la elegida (`?version=`; por defecto el borrador o la última
 * publicada), el YAML. Un borrador se edita, se guarda, se publica o se descarta; una versión
 * publicada solo se lee, y «Editar» abre el borrador de la siguiente.
 */
export function WorkflowPage() {
  const { key = '' } = useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [params, setParams] = useSearchParams()
  const workflow = useQuery({ queryKey: ['workflow', key], queryFn: () => api.workflow(key) })
  const versions = workflow.data?.versions ?? []
  const summary = workflow.data?.workflow
  const chosen =
    versions.find((v) => v.id === params.get('version')) ??
    versions.find((v) => v.status !== 'PUBLISHED') ??
    versions[0]
  const archivedAt = summary?.archivedAt ?? null

  const choose = (id: string) => setParams({ version: id }, { replace: true })
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['workflow', key] })
    void queryClient.invalidateQueries({ queryKey: ['workflows'] })
    void queryClient.invalidateQueries({ queryKey: ['workflow-definitions'] })
  }
  const edit = useMutation({
    mutationFn: () => api.draftWorkflow(key),
    onSuccess: (draft) => {
      queryClient.setQueryData(['workflow-version', draft.id], draft)
      refresh()
      choose(draft.id)
    },
  })
  const draft = versions.find((v) => v.status !== 'PUBLISHED')
  const hasDraft = draft != null

  return (
    <>
      <ErrorMessage error={workflow.error} />
      <div className="page-head">
        <div className="page-title">
          <h1>{summary?.name ?? key}</h1>
          <p className="muted small">
            <code>{key}</code>
            {summary?.published &&
              ` · versión publicada v${summary.published.version} desde el ${formatDateTime(summary.published.publishedAt)}`}
            {summary && !summary.published && ' · aún sin publicar'}
          </p>
          {summary?.description && <p>{summary.description}</p>}
        </div>
        <div className="page-actions">
          {summary && !hasDraft && archivedAt == null && (
            <Button onClick={() => edit.mutate()} disabled={edit.isPending}>
              <FilePen size={18} strokeWidth={2.5} aria-hidden="true" />
              Editar
            </Button>
          )}
          {summary && key !== ADHOC && (
            <ArchiveMenu
              target={{ kind: 'workflow', id: key }}
              name={summary.name ?? key}
              archivedAt={archivedAt}
            />
          )}
        </div>
      </div>
      <ErrorMessage error={edit.error} />
      {archivedAt && (
        <ArchivedBanner
          target={{ kind: 'workflow', id: key }}
          archivedAt={archivedAt}
          note="No sale al lanzar y su borrador no se puede editar."
        />
      )}
      {versions.length > 0 && (
        <VersionPicker versions={versions} chosen={chosen} onChoose={choose} />
      )}
      {draft && chosen && chosen.id !== draft.id && (
        <div className="draft-notice">
          <FilePen size={18} strokeWidth={2.25} aria-hidden="true" />
          <p>
            Hay un <strong>borrador v{draft.version}</strong>, guardado el{' '}
            {formatDateTime(draft.updatedAt)}.
          </p>
          <Button variant="secondary" size="sm" onClick={() => choose(draft.id)}>
            Ver borrador
          </Button>
        </div>
      )}
      {workflow.isPending && <LinesSkeleton label="el workflow" lines={8} />}
      {chosen && (
        <VersionPanel
          key={chosen.id}
          id={chosen.id}
          editable={chosen.status !== 'PUBLISHED' && archivedAt == null}
          onChanged={refresh}
          onDiscarded={(gone) => {
            refresh()
            if (gone) void navigate('/workflows')
            else setParams({}, { replace: true })
          }}
          onlyVersion={versions.length === 1}
        />
      )}
    </>
  )
}

/** Qué versión se ve, en un desplegable: de la más reciente a la más antigua (WF-E). */
function VersionPicker({
  versions,
  chosen,
  onChoose,
}: {
  versions: VersionView[]
  chosen: VersionView | undefined
  onChoose: (id: string) => void
}) {
  const label = (v: VersionView) =>
    `v${v.version} · ${STATUS_WORD[v.status]} el ${formatDateTime(v.publishedAt ?? v.updatedAt)}`
  return (
    <div className="version-picker">
      <label htmlFor="version-picker">Versión</label>
      <select
        id="version-picker"
        value={chosen?.id ?? ''}
        onChange={(e) => onChoose(e.target.value)}
      >
        {versions.map((v) => (
          <option key={v.id} value={v.id}>
            {label(v)}
          </option>
        ))}
      </select>
      {chosen && <VersionPill version={chosen} />}
    </div>
  )
}

const STATUS_WORD: Record<VersionView['status'], string> = {
  PUBLISHED: 'publicada',
  VALIDATED: 'borrador guardado',
  DRAFT: 'borrador guardado',
}

/** El YAML de una versión; si es un borrador editable, con guardar, publicar y descartar. */
function VersionPanel({
  id,
  editable,
  onChanged,
  onDiscarded,
  onlyVersion,
}: {
  id: string
  editable: boolean
  onChanged: () => void
  /** `gone`: era la única versión y el workflow ya no existe. */
  onDiscarded: (gone: boolean) => void
  onlyVersion: boolean
}) {
  const queryClient = useQueryClient()
  const detail = useQuery({
    queryKey: ['workflow-version', id],
    queryFn: () => api.workflowVersion(id),
  })
  // Lo escrito, ligado a la revisión sobre la que se escribió: al guardar (o si otro guarda) se
  // vuelve a partir del texto guardado.
  const [edited, setEdited] = useState<{ stamp: string; text: string } | null>(null)
  const [publishing, setPublishing] = useState(false)
  const [discarding, setDiscarding] = useState(false)
  // La versión que acabas de publicar aquí: Skyny lo celebra (SY-C).
  const [published, setPublished] = useState<string | null>(null)
  const saved = detail.data
  const stamp = saved ? `${saved.id}:${saved.revision}` : ''
  const text = edited?.stamp === stamp ? edited.text : (saved?.sourceYaml ?? null)
  const setText = (next: string) => setEdited({ stamp, text: next })

  const store = (next: DefinitionDetail) => {
    queryClient.setQueryData(['workflow-version', id], next)
    onChanged()
  }
  const save = useMutation({
    meta: { skyny: REACT.workflowSaved },
    mutationFn: () => api.saveWorkflowVersion(id, text ?? '', saved!.revision),
    onSuccess: store,
  })
  const publish = useMutation({
    mutationFn: () => api.publishWorkflowVersion(id, saved!.revision),
    onSuccess: (next) => {
      store(next)
      setPublishing(false)
      setPublished(next.id)
    },
  })
  const discard = useMutation({
    meta: { skyny: REACT.workflowDiscarded },
    mutationFn: () => api.discardWorkflowVersion(id),
    onSuccess: () => {
      setDiscarding(false)
      queryClient.removeQueries({ queryKey: ['workflow-version', id] })
      onDiscarded(onlyVersion)
    },
  })

  if (detail.error) return <ErrorMessage error={detail.error} />
  if (!saved || text == null) return <LinesSkeleton label="la versión" lines={8} />

  const dirty = text !== saved.sourceYaml
  const isDraft = saved.status !== 'PUBLISHED'
  const canPublish = editable && !dirty && saved.validation.publishable
  const stages = saved.definition?.stages ?? []
  // Los comandos de las fases `command` y de sus `checks`, con la fase que los ejecuta.
  const commands = stages.flatMap((s) => [
    ...(s.type === 'command' && s.command ? [{ stage: s.id, command: s.command }] : []),
    ...s.checks.filter((c) => c.command).map((c) => ({ stage: s.id, command: c.command! })),
  ])
  const testing = stages.filter((s) => s.checks.some((c) => c.name === 'tests')).map((s) => s.id)
  const gates = stages.filter((s) => s.approval)
  const publishHint = !isDraft
    ? null
    : dirty
      ? 'Guarda los cambios antes de publicar.'
      : !saved.validation.valid
        ? 'Corrige los errores para publicar.'
        : !saved.validation.publishable
          ? 'Usa algo que el motor aún no ejecuta: todavía no se puede publicar.'
          : null

  return (
    <>
      {published === saved.id && (
        <SkynySays
          gesture="hop"
          micro="celebrate"
          text={`¡Publicado! ${saved.key} v${saved.version} ya se puede lanzar.`}
        />
      )}
      {isDraft && (
        <div className="version-status">
          <span className="muted small" aria-live="polite">
            {dirty ? 'Cambios sin guardar' : `Guardado el ${formatDateTime(saved.updatedAt)}`}
          </span>
          {publishHint && <span className="muted small">{publishHint}</span>}
        </div>
      )}
      <DefinitionEditor
        text={text}
        onChange={editable ? setText : undefined}
        readOnly={!editable}
        saved={{
          text: saved.sourceYaml,
          validation: saved.validation,
          definition: saved.definition,
        }}
        validateAs={isDraft ? { key: saved.key, version: saved.version } : undefined}
        onSave={() => editable && dirty && save.mutate()}
        label={`YAML de ${saved.key} v${saved.version}`}
        fileName={`${saved.key}-v${saved.version}.yaml`}
        actions={
          editable && (
            <>
              <Button onClick={() => save.mutate()} disabled={!dirty || save.isPending}>
                <Save size={18} strokeWidth={2.5} aria-hidden="true" />
                Guardar
              </Button>
              <Button variant="success" onClick={() => setPublishing(true)} disabled={!canPublish}>
                <Rocket size={18} strokeWidth={2.5} aria-hidden="true" />
                Publicar…
              </Button>
            </>
          )
        }
        moreActions={
          editable && (
            <>
              <ImportButton onText={setText} />
              <Button variant="secondary-danger" onClick={() => setDiscarding(true)}>
                <Trash2 size={18} strokeWidth={2.5} aria-hidden="true" />
                Descartar borrador…
              </Button>
            </>
          )
        }
      />
      <ErrorMessage error={save.error} />

      <Sheet
        open={publishing}
        onOpenChange={setPublishing}
        title={`Publicar ${saved.key} v${saved.version}`}
        description="Una versión publicada ya no se puede cambiar ni borrar."
      >
        <div className="form">
          <p>
            A partir de ahora, las ejecuciones nuevas de <code>{saved.key}</code> usarán la versión{' '}
            {saved.version}. Las que ya corrieron siguen con la suya.
          </p>
          {commands.length > 0 && (
            <section aria-labelledby="publish-commands">
              <p id="publish-commands">
                Ejecuta {commands.length === 1 ? 'este comando' : 'estos comandos'} de shell en el
                worktree, con el entorno que el repositorio permite a sus agentes:
              </p>
              <ul className="definition-list">
                {commands.map((c) => (
                  <li key={`${c.stage}.${c.command}`}>
                    <code>{c.stage}</code> <code>{c.command}</code>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {testing.length > 0 && (
            <p>
              {testing.length === 1 ? 'La fase' : 'Las fases'}{' '}
              {testing.map((id, i) => (
                <span key={id}>
                  {i > 0 && ', '}
                  <code>{id}</code>
                </span>
              ))}{' '}
              {testing.length === 1 ? 'pasa' : 'pasan'} el comando de verificación del repositorio,
              que tiene que estar configurado.
            </p>
          )}
          {gates.length > 0 && (
            <section aria-labelledby="publish-gates">
              <p id="publish-gates">
                Se para {gates.length === 1 ? 'en esta puerta' : 'en estas puertas'} hasta que
                alguien decide en Aprobaciones:
              </p>
              <ul className="definition-list">
                {gates.map((g) => (
                  <li key={g.id}>
                    <code>{g.id}</code> {g.approval!.action}{' '}
                    <span className="muted small">· {RISK_LABEL[g.approval!.risk]}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {saved.validation.problems.length > 0 && (
            <>
              <p className="muted small">Tiene avisos, que no impiden publicarla:</p>
              <ProblemList problems={saved.validation.problems} />
            </>
          )}
          <div className="form-actions">
            <Button variant="success" onClick={() => publish.mutate()} disabled={publish.isPending}>
              <Rocket size={18} strokeWidth={2.5} aria-hidden="true" />
              Publicar v{saved.version}
            </Button>
            <Button variant="secondary" onClick={() => setPublishing(false)}>
              Cancelar
            </Button>
          </div>
          <ErrorMessage error={publish.error} />
          {publish.error instanceof ApiError && publish.error.problems.length > 0 && (
            <ProblemList problems={publish.error.problems} />
          )}
        </div>
      </Sheet>

      <Sheet
        open={discarding}
        onOpenChange={setDiscarding}
        title={`Descartar el borrador v${saved.version}`}
        description={saved.key}
      >
        <div className="form">
          <p>
            {onlyVersion
              ? 'Es la única versión: el workflow desaparece con ella.'
              : 'Se pierden sus cambios; las versiones publicadas no se tocan.'}
          </p>
          <div className="form-actions">
            <Button variant="danger" onClick={() => discard.mutate()} disabled={discard.isPending}>
              <Trash2 size={18} strokeWidth={2.5} aria-hidden="true" />
              Descartar
            </Button>
            <Button variant="secondary" onClick={() => setDiscarding(false)}>
              Cancelar
            </Button>
          </div>
          <ErrorMessage error={discard.error} />
        </div>
      </Sheet>
    </>
  )
}

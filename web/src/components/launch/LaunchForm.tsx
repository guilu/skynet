import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Play } from 'lucide-react'
import { Fragment, useState, type FormEvent, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import {
  api,
  ApiError,
  type AgentPolicy,
  type DoneMatch,
  type InputDefinition,
  type ProviderKind,
  type Repository,
  type StagePolicy,
  type WorkflowSummary,
  type WorkItemType,
} from '../../api'
import { providerName } from '../../format'
import { ErrorMessage } from '../ErrorMessage'
import { ignoredBy, useProviders } from '../providers'
import { Button } from '../ui/Button'
import { fitOf, groupByFit, mismatchText, preferredWorkflow } from './workflowFit'

/** El workflow que se lanza si no se elige otro. */
const ADHOC = 'adhoc'
/** El proveedor por defecto. */
const CLAUDE_CODE = 'claude-code'

type Value = string | boolean

/**
 * Lanzamiento de un workflow publicado sobre un trabajo: el workflow (de entrada, el primero que
 * es para el tipo del trabajo, TW-B; si no hay, `adhoc`), sus datos de entrada, el repositorio
 * (de entrada, el del trabajo) y los límites, con lo que se le permitirá a cada fase.
 */
export function LaunchForm({
  workItemId,
  workItemType,
  repositories,
  defaultRepositoryId,
}: {
  workItemId: string
  /** El tipo del trabajo: ordena los workflows y avisa si el elegido es para otro. */
  workItemType?: WorkItemType
  repositories: Repository[]
  /** El repositorio del trabajo (FS-B), elegido de entrada. */
  defaultRepositoryId?: string | null
}) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  // null: aún no se ha elegido, vale el recomendado.
  const [workflowKey, setWorkflowKey] = useState<string | null>(null)
  const [repositoryId, setRepositoryId] = useState(defaultRepositoryId ?? '')
  // Por versión y nombre: cambiar de workflow no arrastra lo escrito en otro.
  const [values, setValues] = useState<Record<string, Value>>({})
  const [maxTurns, setMaxTurns] = useState('')
  const [maxBudgetUsd, setMaxBudgetUsd] = useState('')
  const [timeoutMinutes, setTimeoutMinutes] = useState('')
  const [provider, setProvider] = useState(CLAUDE_CODE)
  const [agentModel, setAgentModel] = useState('')
  const providers = useProviders()

  const workflows = useQuery({ queryKey: ['workflows'], queryFn: () => api.workflows() })
  const launchable = launchableWorkflows(workflows.data ?? [])
  const chosenKey = workflowKey ?? preferredWorkflow(launchable, workItemType, ADHOC)
  const workflow = launchable.find((w) => w.key === chosenKey) ?? launchable[0]
  const groups = groupByFit(launchable, workItemType)
  const mismatch =
    workflow && workItemType && fitOf(workflow, workItemType) === 'other'
      ? mismatchText(workflow, workItemType)
      : null
  const versionId = workflow?.published?.id
  const version = useQuery({
    queryKey: ['workflow-version', versionId],
    queryFn: () => api.workflowVersion(versionId!),
    enabled: !!versionId,
    // Una versión publicada no cambia.
    staleTime: Infinity,
  })
  const model = version.data?.definition ?? null
  const repository = repositories.find((r) => r.id === repositoryId) ?? repositories[0]
  const policy = repository?.agentPolicy
  const namedAgents = model?.stages.some((s) => s.agent != null) ?? false
  // El proveedor y el modelo del lanzamiento son para las fases que no fijan su agente.
  const unnamedAgents = model?.stages.some((s) => s.type === 'agent' && s.agent == null) ?? false
  // Fases con su propia política o que no son un agente: se enseña qué hará cada una.
  const perStage = namedAgents || (model?.stages.some((s) => s.type !== 'agent') ?? false)
  const stagePolicies = useQuery({
    queryKey: ['effective-policy', versionId, repository?.id],
    queryFn: () => api.effectivePolicy(versionId!, repository!.id),
    enabled: !!versionId && !!repository && perStage,
  })

  const valueOf = (input: InputDefinition): Value =>
    values[`${versionId}:${input.name}`] ?? initialValue(input)
  const setValue = (input: InputDefinition, value: Value) =>
    setValues((prev) => ({ ...prev, [`${versionId}:${input.name}`]: value }))

  const launch = useMutation({
    mutationFn: (confirmDone: boolean) =>
      api.launchRun(workItemId, {
        repositoryId: repository!.id,
        definitionId: versionId,
        inputs: inputsOf(model?.inputs ?? [], valueOf),
        maxTurns: optionalNumber(maxTurns),
        maxBudgetUsd: optionalNumber(maxBudgetUsd),
        timeoutMinutes: optionalNumber(timeoutMinutes),
        provider: unnamedAgents && provider !== CLAUDE_CODE ? provider : undefined,
        model: unnamedAgents && agentModel.trim() ? agentModel.trim() : undefined,
        confirmDone: confirmDone || undefined,
      }),
    onSuccess: (run) => {
      void queryClient.invalidateQueries({ queryKey: ['runs', workItemId] })
      void navigate(`/runs/${run.id}`)
    },
  })
  const submit = (e: FormEvent) => {
    e.preventDefault()
    launch.mutate(false)
  }
  // MV-B: se parece mucho a algo ya entregado; se lanza solo si se confirma.
  const done =
    launch.error instanceof ApiError && launch.error.code === 'DONE_MATCH' ? launch.error : null

  return (
    <form className="form" onSubmit={submit}>
      <label>
        Workflow
        <select value={workflow?.key ?? ''} onChange={(e) => setWorkflowKey(e.target.value)}>
          {groups.length > 1
            ? groups.map((g) => (
                <optgroup key={g.fit} label={g.label}>
                  {g.workflows.map(workflowOption)}
                </optgroup>
              ))
            : launchable.map(workflowOption)}
        </select>
      </label>
      {mismatch && (
        <p className="hint workflow-mismatch" role="status">
          {mismatch}
        </p>
      )}
      <ErrorMessage error={workflows.error ?? version.error} />
      {workflows.data && launchable.length === 0 && (
        <p className="muted small">No hay workflows publicados.</p>
      )}
      {model?.description && <p className="hint">{model.description}</p>}
      {model && model.inputs.length === 0 && (
        <p className="hint">No pide datos: usa el título y la descripción del trabajo.</p>
      )}
      <label>
        Repositorio
        <select value={repository?.id ?? ''} onChange={(e) => setRepositoryId(e.target.value)}>
          {repositories.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </select>
      </label>
      {unnamedAgents && (
        <AgentFields
          providers={providers.data}
          provider={[provider, setProvider]}
          model={[agentModel, setAgentModel]}
          named={namedAgents}
        />
      )}
      {model?.inputs.map((input) => (
        <InputField
          key={`${versionId}:${input.name}`}
          input={input}
          value={valueOf(input)}
          onChange={(value) => setValue(input, value)}
        />
      ))}
      {policy && (
        <p className="small muted policy-note">
          Política {repository.agentPolicyCustom ? 'del repositorio' : 'global'}: herramientas{' '}
          {policy.allowedTools.length > 0 ? (
            <code>{policy.allowedTools.join(', ')}</code>
          ) : (
            'ninguna'
          )}
          , modo <code>{policy.permissionMode}</code>, entorno {environmentText(policy.environment)}
          .
        </p>
      )}
      {perStage && (
        <section aria-label="Política de cada fase" className="stage-policies small">
          <p className="muted">Los agentes del workflow solo pueden recortarla:</p>
          <ErrorMessage error={stagePolicies.error} />
          {stagePolicies.data && (
            <ul>
              {stagePolicies.data.map((p) => (
                <li key={p.stage}>
                  <strong>{p.name ?? p.stage}</strong>
                  {p.agent && <span className="muted"> · agente {p.agent}</span>}:{' '}
                  <PolicyText
                    policy={p}
                    provider={p.provider ?? (p.type === 'agent' ? provider : null)}
                    model={p.model ?? (p.provider == null ? agentModel.trim() || null : null)}
                  />
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      <LimitsFields
        policy={policy}
        namedAgents={namedAgents}
        maxTurns={[maxTurns, setMaxTurns]}
        maxBudgetUsd={[maxBudgetUsd, setMaxBudgetUsd]}
        timeoutMinutes={[timeoutMinutes, setTimeoutMinutes]}
      />
      <div className="form-actions">
        <Button type="submit" disabled={launch.isPending || !repository || !model || !!done}>
          <Play size={18} strokeWidth={2.75} aria-hidden="true" />
          {launch.isPending ? 'Lanzando…' : 'Lanzar'}
        </Button>
      </div>
      <p className="hint">Si no hay ningún runner conectado, mira «Runner local» en el README.</p>
      {done ? (
        <DoneNotice
          message={done.message}
          matches={done.doneMatches}
          pending={launch.isPending}
          onConfirm={() => launch.mutate(true)}
          onCancel={() => launch.reset()}
        />
      ) : (
        <ErrorMessage error={launch.error} />
      )}
    </form>
  )
}

/**
 * «¿Ya está hecho?» (MV-B): el trabajo se parece mucho a uno ya entregado. Se enseña con qué y su
 * PR, y se lanza solo si se confirma.
 */
function DoneNotice({
  message,
  matches,
  pending,
  onConfirm,
  onCancel,
}: {
  message: string
  matches: DoneMatch[]
  pending: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  const strong = matches.filter((m) => m.strong)
  return (
    <section role="alert" aria-label="Parece ya hecho" className="done-notice">
      <p>
        <strong>Esto parece ya hecho.</strong> Comprueba que no repites lo entregado antes de
        lanzarlo.
      </p>
      {strong.length > 0 ? (
        <ul>
          {strong.map((m) => (
            <li key={m.workItemId}>
              <strong>{m.key}</strong> «{m.title}»{m.self ? ', este mismo trabajo,' : ''} se entregó
              {m.pullRequestNumber != null && (
                <>
                  {' en la '}
                  {m.pullRequestUrl ? (
                    <a href={m.pullRequestUrl} target="_blank" rel="noreferrer">
                      PR #{m.pullRequestNumber}
                    </a>
                  ) : (
                    `PR #${m.pullRequestNumber}`
                  )}
                </>
              )}
              {!m.self && (
                <span className="muted"> (parecido {Math.round(m.similarity * 100)} %)</span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="small muted">{message}</p>
      )}
      <div className="form-actions">
        <Button variant="secondary" onClick={onConfirm} disabled={pending}>
          {pending ? 'Lanzando…' : 'Lanzar igualmente'}
        </Button>
        <Button variant="link" onClick={onCancel} disabled={pending}>
          No lanzar
        </Button>
      </div>
    </section>
  )
}

/**
 * Quién ejecuta las fases sin agente con nombre: el proveedor (los que no tiene ningún runner en
 * línea salen desactivados) y el modelo, vacío para el predeterminado de su CLI.
 */
function AgentFields({
  providers,
  provider: [provider, setProvider],
  model: [model, setModel],
  named,
}: {
  providers: ProviderKind[] | undefined
  provider: [string, (v: string) => void]
  model: [string, (v: string) => void]
  named: boolean
}) {
  const options = providers ?? [
    { id: CLAUDE_CODE, displayName: 'Claude Code', capabilities: [], onlineRunners: 1 },
  ]
  const chosen = options.find((p) => p.id === provider)
  return (
    <fieldset className="agent-fields">
      <legend>Agente{named && ' (para las fases sin agente con nombre)'}</legend>
      <label>
        Proveedor
        <select value={provider} onChange={(e) => setProvider(e.target.value)}>
          {options.map((p) => (
            <option key={p.id} value={p.id} disabled={p.onlineRunners === 0 && p.id !== provider}>
              {p.displayName}
              {p.onlineRunners === 0 && ' (ningún runner en línea)'}
            </option>
          ))}
        </select>
      </label>
      <label>
        Modelo
        <input
          value={model}
          onChange={(e) => setModel(e.target.value)}
          placeholder={
            provider === CLAUDE_CODE
              ? 'el de Skynet'
              : `el predeterminado de ${chosen?.displayName ?? provider}`
          }
          maxLength={100}
          spellCheck={false}
        />
      </label>
    </fieldset>
  )
}

/** Publicados y sin archivar, con `adhoc` el primero. */
const workflowOption = (w: WorkflowSummary) => (
  <option key={w.key} value={w.key}>
    {w.name ?? w.key} · v{w.published!.version}
  </option>
)

function launchableWorkflows(all: WorkflowSummary[]): WorkflowSummary[] {
  return all
    .filter((w) => w.published != null && w.archivedAt == null)
    .sort((a, b) => Number(b.key === ADHOC) - Number(a.key === ADHOC))
}

/** Un dato de entrada según su tipo; el nombre se muestra con mayúscula inicial. */
function InputField({
  input,
  value,
  onChange,
}: {
  input: InputDefinition
  value: Value
  onChange: (value: Value) => void
}) {
  const label = input.name.charAt(0).toUpperCase() + input.name.slice(1)
  const hintId = `input-${input.name}-hint`
  const describedBy = input.description ? hintId : undefined
  const hint = input.description && (
    <span id={hintId} className="hint">
      {input.description}
    </span>
  )
  if (input.type === 'boolean') {
    return (
      <div className="field">
        <label className="checkbox">
          <input
            type="checkbox"
            checked={value === true}
            onChange={(e) => onChange(e.target.checked)}
            aria-describedby={describedBy}
          />
          {label}
        </label>
        {hint}
      </div>
    )
  }
  const common = {
    value: String(value),
    required: input.required,
    'aria-describedby': describedBy,
  }
  return (
    <div className="field">
      <label>
        {label}
        {input.type === 'text' ? (
          <textarea {...common} rows={7} onChange={(e) => onChange(e.target.value)} />
        ) : (
          <input
            {...common}
            type={input.type === 'number' ? 'number' : 'text'}
            step={input.type === 'number' ? 'any' : undefined}
            onChange={(e) => onChange(e.target.value)}
          />
        )}
      </label>
      {hint}
    </div>
  )
}

function LimitsFields({
  policy,
  namedAgents,
  maxTurns: [maxTurns, setMaxTurns],
  maxBudgetUsd: [maxBudgetUsd, setMaxBudgetUsd],
  timeoutMinutes: [timeoutMinutes, setTimeoutMinutes],
}: {
  policy: AgentPolicy | undefined
  namedAgents: boolean
  maxTurns: [string, (v: string) => void]
  maxBudgetUsd: [string, (v: string) => void]
  timeoutMinutes: [string, (v: string) => void]
}) {
  return (
    <fieldset className="limits">
      <legend>
        Límites (opcionales; vacío = el máximo del repositorio
        {namedAgents && '; los agentes que fijan los suyos usan esos'})
      </legend>
      <label>
        Turnos máximos{policy?.maxTurns != null && ` (hasta ${policy.maxTurns})`}
        <input
          type="number"
          min={1}
          max={policy?.maxTurns ?? 1000}
          step={1}
          value={maxTurns}
          onChange={(e) => setMaxTurns(e.target.value)}
        />
      </label>
      <label>
        Presupuesto (US$){policy?.maxBudgetUsd != null && ` (hasta ${policy.maxBudgetUsd})`}
        <input
          type="number"
          min={0.01}
          max={policy?.maxBudgetUsd ?? 1000}
          step={0.01}
          value={maxBudgetUsd}
          onChange={(e) => setMaxBudgetUsd(e.target.value)}
        />
      </label>
      <label>
        Tiempo máximo (min)
        {policy?.timeoutMinutes != null && ` (hasta ${policy.timeoutMinutes})`}
        <input
          type="number"
          min={1}
          max={policy?.timeoutMinutes ?? 1440}
          step={1}
          value={timeoutMinutes}
          onChange={(e) => setTimeoutMinutes(e.target.value)}
        />
      </label>
    </fieldset>
  )
}

function initialValue(input: InputDefinition): Value {
  if (input.type === 'boolean') return input.defaultValue === true
  return input.defaultValue == null ? '' : String(input.defaultValue)
}

/** Lo rellenado, con su tipo; lo vacío no se envía y el servidor pone el valor por defecto. */
function inputsOf(
  inputs: InputDefinition[],
  valueOf: (input: InputDefinition) => Value,
): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {}
  for (const input of inputs) {
    const value = valueOf(input)
    if (typeof value === 'boolean') out[input.name] = value
    else if (value.trim() !== '') out[input.name] = input.type === 'number' ? Number(value) : value
  }
  return out
}

function environmentText(environment: string[] | null): string {
  if (environment === null) return 'el que permite el runner'
  return environment.length > 0 ? environment.join(', ') : 'sin variables extra'
}

/**
 * «Codex; herramientas Read, Edit; modo plan; 40 turnos, 2 US$, 30 min», o el comando que ejecuta.
 * Lo que el proveedor ignora sale tachado.
 */
function PolicyText({
  policy: p,
  provider,
  model,
}: {
  policy: StagePolicy
  provider: string | null
  model: string | null
}) {
  if (p.type === 'command') {
    return (
      <>
        ejecuta <code>{p.command}</code> en el worktree, entorno {environmentText(p.environment)}
      </>
    )
  }
  const ignored = new Set(p.unsupported)
  if (provider && provider !== CLAUDE_CODE && p.provider == null) {
    // Sin agente con nombre, lo que ignora el proveedor elegido al lanzar (Codex y Antigravity).
    ignored.add('allowedTools')
    ignored.add('maxTurns')
  }
  const ignore = (field: 'allowedTools' | 'maxTurns', text: string) =>
    ignored.has(field) && provider ? (
      <span>
        <s>{text}</s> ({ignoredBy(provider)})
      </span>
    ) : (
      text
    )
  const limits = [
    p.maxTurns != null && ignore('maxTurns', `${p.maxTurns} turnos`),
    p.maxBudgetUsd != null && `${p.maxBudgetUsd} US$`,
    p.timeoutMinutes != null && `${p.timeoutMinutes} min`,
  ].filter((part) => part !== false)
  const parts: ReactNode[] = [
    provider && provider !== CLAUDE_CODE ? providerName(provider) : null,
    ignore(
      'allowedTools',
      `herramientas ${p.allowedTools.length > 0 ? p.allowedTools.join(', ') : 'ninguna'}`,
    ),
    `modo ${p.permissionMode ?? 'el del runner'}`,
    limits.length > 0 ? joined(limits, ', ') : 'límites del lanzamiento',
    model ? `modelo ${model}` : null,
  ].filter((part) => part != null)
  return <>{joined(parts, '; ')}</>
}

/** Las partes separadas por `separator`, sin perder las que llevan marcado. */
function joined(parts: ReactNode[], separator: string): ReactNode {
  return parts.map((part, i) => (
    <Fragment key={i}>
      {i > 0 && separator}
      {part}
    </Fragment>
  ))
}

const optionalNumber = (value: string) => (value.trim() === '' ? undefined : Number(value))

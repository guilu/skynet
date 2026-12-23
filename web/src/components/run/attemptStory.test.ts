import { describe, expect, it } from 'vitest'
import type { AgentRun, StageRun, StoredEvent, VerificationResult } from '../../api'
import {
  attemptOrigin,
  attemptReason,
  attemptStory,
  attemptWhen,
  editsLabel,
  failedByConfig,
  isAuthError,
} from './attemptStory'

const agent = (id: string, status: AgentRun['status'], error: string | null = null) =>
  ({ id, status, error }) as AgentRun

function attempt(n: number, agents: AgentRun[], extra: Partial<StageRun> = {}): StageRun {
  return {
    id: `corregir-${n}`,
    stageKey: 'corregir',
    attempt: n,
    status: 'FAILED',
    agents,
    checks: [],
    verifications: [],
    judge: null,
    type: 'agent',
    retriedBy: null,
    startedAt: null,
    finishedAt: null,
    ...extra,
  } as StageRun
}

let seq = 0
function event(agentId: string, type: string, payload: Record<string, unknown>): StoredEvent {
  seq += 1
  return {
    sequence: seq,
    eventId: `e${seq}`,
    workflowRunId: 'run',
    aggregateType: 'agent_run',
    aggregateId: agentId,
    type,
    payload,
    occurredAt: '2026-12-22T17:03:00Z',
    recordedAt: '2026-12-22T17:03:00Z',
  }
}

function tool(
  agentId: string,
  id: string,
  name: string,
  input: unknown,
  output: string,
  isError = false,
) {
  return [
    event(agentId, 'agent.tool.started', { toolUseId: id, name, input }),
    event(agentId, 'agent.tool.completed', { toolUseId: id, isError, output }),
  ]
}

const DENIED =
  "Permission to use Bash has been denied because Claude Code is running in don't ask mode."

describe('attemptStory', () => {
  it('cuenta lo que hizo el agente y las herramientas denegadas', () => {
    const events = [
      ...tool('a2', 't1', 'Read', { file_path: 'a.ts' }, 'ok'),
      ...tool('a2', 't2', 'Edit', { file_path: 'a.ts' }, 'ok'),
      ...tool('a2', 't3', 'Edit', { file_path: 'a.ts' }, 'ok'),
      ...tool('a2', 't4', 'Write', { file_path: 'b.test.ts' }, 'ok'),
      ...tool('a2', 't5', 'Bash', { command: 'cd frontend && npx vitest run' }, DENIED, true),
      // De otro agente: no cuenta.
      ...tool('a1', 't6', 'Edit', { file_path: 'c.ts' }, 'ok'),
    ]
    const story = attemptStory(attempt(2, [agent('a2', 'COMPLETED')]), events)
    expect(story).toMatchObject({ tools: 5, edits: 3, files: 2, auth: false, error: null })
    expect(story.denied.map((c) => c.name)).toEqual(['Bash'])
    expect(editsLabel(story)).toBe('3 ediciones en 2 ficheros')
    expect(failedByConfig(story)).toBe(true)
    expect(attemptReason(attempt(2, []), story)).toBe('1 herramienta denegada')
  })

  it('reconoce un CLI sin sesión por el último mensaje del agente', () => {
    const events = [
      event('a1', 'agent.message.received', {
        text: 'Failed to authenticate: this login reached its time limit and cannot be renewed. Run `claude auth login` to sign in again',
      }),
    ]
    const first = attempt(1, [agent('a1', 'FAILED')])
    const story = attemptStory(first, events)
    expect(story.auth).toBe(true)
    expect(failedByConfig(story)).toBe(true)
    expect(attemptReason(first, story)).toBe('no pudo iniciar sesión')
  })

  it('un error que no es de sesión no se toma por configuración', () => {
    const story = attemptStory(attempt(1, [agent('a1', 'FAILED', 'exit code 1')]), [])
    expect(story).toMatchObject({ auth: false, error: 'exit code 1' })
    expect(failedByConfig(story)).toBe(false)
  })

  it('el check tests sin comando de verificación es de configuración', () => {
    const verification = {
      live: false,
      status: 'FAILED',
      checks: [
        { name: 'tests', passed: false, reason: 'El repositorio no tiene comando de verificación' },
      ],
    } as unknown as VerificationResult
    const stage = attempt(2, [agent('a2', 'COMPLETED')], {
      checks: [
        { name: 'tests', paths: [] },
        { name: 'diff', paths: [] },
      ] as unknown as StageRun['checks'],
      verifications: [verification],
    })
    const story = attemptStory(stage, [])
    expect(story.noTestCommand).toBe(true)
    expect(attemptReason(stage, story)).toBe('sin comando de verificación')
  })
})

describe('isAuthError', () => {
  it('distingue un login caducado de otros errores', () => {
    expect(isAuthError('Not logged in · Please run /login')).toBe(true)
    expect(isAuthError('Error: ENOENT')).toBe(false)
    expect(isAuthError(null)).toBe(false)
  })
})

describe('attemptOrigin y attemptWhen', () => {
  it('dice quién lanzó el intento', () => {
    expect(attemptOrigin(attempt(1, []))).toBe('al lanzar la ejecución')
    expect(attemptOrigin(attempt(2, [], { retriedBy: 'admin' }))).toBe('lo pidió admin')
    expect(attemptOrigin(attempt(2, []))).toBe('reintento automático')
  })

  it('da la franja y la duración', () => {
    const stage = attempt(2, [], {
      startedAt: '2026-12-22T17:02:53Z',
      finishedAt: '2026-12-22T17:04:44Z',
    })
    expect(attemptWhen(stage)).toMatch(/^\d\d:\d\d–\d\d:\d\d · 1 min 51 s$/)
    expect(attemptWhen(attempt(1, []))).toBeNull()
  })
})

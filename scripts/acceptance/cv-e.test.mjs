// Pruebas del driver de CV-E sin despliegue: la API es de mentira.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Blocked, Skip, runAcceptance } from './lib.mjs'
import { CODEX_CHAT, cleanupAll, codexRunners, prepare, scenarios } from './cv-e.mjs'

const codexRunner = (simulated) => ({
  status: 'ONLINE',
  archivedAt: null,
  providers: [{ id: CODEX_CHAT }, { id: 'codex', simulated }],
})
const claudeRunner = (simulated) => ({
  status: 'ONLINE',
  archivedAt: null,
  providers: [{ id: 'skyny-chat' }, { id: 'claude-code', simulated }],
})

const catalog = ({ codexPause = null, claude = true } = {}) => [
  {
    id: 'claude-code',
    available: claude,
    pause: null,
    defaultModel: 'haiku',
    models: [{ id: 'haiku' }, { id: 'sonnet' }, { id: 'opus' }],
  },
  {
    id: 'codex',
    available: true,
    pause: codexPause,
    defaultModel: 'default',
    models: [{ id: 'default', name: 'Por defecto' }],
  },
]

/**
 * Una API de mentira que se porta como CV-E: contesta en el acto con el proveedor de la
 * conversación y deja un `agent.spawned` por turno, que continúa el anterior si es del mismo
 * proveedor. `bug` estropea una cosa para ver que el driver lo nota.
 */
function fakeApi({
  runners = [codexRunner(true), claudeRunner(true)],
  models = catalog(),
  bug = null,
} = {}) {
  const calls = []
  const conversations = new Map()
  const events = []
  let seq = 41
  const turn = (c) => {
    const provider = bug === 'claude' ? 'claude-code' : c.conversation.provider
    const previous = events.filter(
      (e) => e.type === 'agent.spawned' && e.payload.conversationId === c.conversation.id,
    )
    const last = previous.at(-1)
    const resume = last && last.payload.provider === provider && bug !== 'fresh'
    events.push({
      sequence: ++seq,
      type: 'agent.spawned',
      aggregateId: `turno-${seq}`,
      payload: {
        conversationId: c.conversation.id,
        provider,
        model: c.conversation.model,
        ...(resume ? { parentAgentRunId: last.aggregateId } : {}),
      },
    })
    c.messages.push({
      author: 'SKYNY',
      body: bug === 'fails' ? 'No he podido contestar: el turno falló' : 'Hecho.',
      provider,
      model: c.conversation.model,
    })
  }
  const api = {
    calls,
    conversations,
    async get(path) {
      calls.push(['GET', path])
      if (path === '/api/runners') return runners
      if (path === '/api/chat/models') return models
      if (path.startsWith('/api/events?before=')) return [{ sequence: 41 }]
      if (path.startsWith('/api/events?types=agent.spawned'))
        return events.filter((e) => e.type === 'agent.spawned')
      return structuredClone(conversations.get(path.split('/')[3]))
    },
    async post(path, body) {
      calls.push(['POST', path])
      if (path === '/api/conversations') {
        const id = `c${conversations.size + 1}`
        const provider = body.provider ?? 'claude-code'
        const c = {
          conversation: {
            id,
            title: body.title,
            provider,
            model: provider === 'codex' ? 'default' : 'haiku',
            state: 'IDLE',
            archivedAt: null,
          },
          messages: [{ author: 'USER', body: body.message }],
        }
        conversations.set(id, c)
        if (models[1].pause)
          c.messages.push({ author: 'SKYNY', body: 'Codex está en pausa hasta las 18:40.' })
        else turn(c)
        return structuredClone(c)
      }
      const c = conversations.get(path.split('/')[3])
      if (path.endsWith('/messages')) {
        c.messages.push({ author: 'USER', body: body.body })
        turn(c)
      } else if (path.endsWith('/archive')) c.conversation.archivedAt = '2026-12-06T02:00:00Z'
      return structuredClone(c)
    },
    async patch(path, body) {
      calls.push(['PATCH', path])
      const c = conversations.get(path.split('/')[3])
      c.conversation.provider = body.provider
      c.conversation.model = body.provider === 'codex' ? 'default' : 'haiku'
      return structuredClone(c.conversation)
    },
  }
  return api
}

async function accept(api, paid = false) {
  return runAcceptance({
    fase: 'cv-e',
    prepare: () => prepare({ paid }, { api }),
    scenarios: () => scenarios({ api, timeoutMs: 50 }),
    cleanup: (ctx) => cleanupAll(ctx, { api }),
  })
}

const states = (run) => Object.fromEntries(run.result.escenarios.map((s) => [s.id, s.estado]))

test('éxito: contesta Codex, sigue su hilo y la vuelta a Claude empieza de cero', async () => {
  const api = fakeApi()
  const run = await accept(api)
  assert.equal(run.code, 0, JSON.stringify(run.result, null, 2))
  assert.deepEqual(states(run), {
    catalogo: 'pasa',
    'contesta-codex': 'pasa',
    'sigue-el-hilo': 'pasa',
    'vuelta-a-claude': 'pasa',
    pausa: 'omitido',
  })
  assert.equal(api.conversations.get('c1').conversation.archivedAt, '2026-12-06T02:00:00Z')
})

test('fallo: lo contesta Claude, falla el turno o no sigue el hilo', async () => {
  for (const [bug, id] of [
    ['claude', 'contesta-codex'],
    ['fails', 'contesta-codex'],
    ['fresh', 'sigue-el-hilo'],
  ]) {
    const run = await accept(fakeApi({ bug }))
    assert.equal(run.code, 1, bug)
    assert.equal(states(run)[id], 'falla', bug)
  }
})

test('sin runner del chat con Claude: la vuelta a Claude se omite y lo dice', async () => {
  const run = await accept(
    fakeApi({ runners: [codexRunner(true)], models: catalog({ claude: false }) }),
  )
  assert.equal(run.code, 0, JSON.stringify(run.result, null, 2))
  assert.equal(states(run)['vuelta-a-claude'], 'omitido')
})

test('con Codex en pausa: comprueba el aviso en el acto y omite los turnos', async () => {
  const api = fakeApi({ models: catalog({ codexPause: { window: 'five_hour' } }) })
  const run = await accept(api)
  assert.equal(run.code, 0, JSON.stringify(run.result, null, 2))
  assert.equal(states(run)['contesta-codex'], 'omitido')
  assert.equal(states(run).pausa, 'pasa')
  assert.equal(run.result.limpieza.pausa, 'c1')
  assert.ok(api.conversations.get('c1').conversation.archivedAt)
})

test('bloqueado: sin runner de Codex, o de pago sin permiso, no pregunta nada', async () => {
  for (const runners of [
    [claudeRunner(true)],
    [codexRunner(false)],
    [codexRunner(true), claudeRunner(false)],
  ]) {
    const api = fakeApi({ runners })
    await assert.rejects(prepare({ paid: false }, { api }), Blocked)
    const run = await accept(api)
    assert.equal(run.code, 2)
    assert.ok(!api.calls.some(([m]) => m === 'POST'))
  }
  assert.deepEqual(codexRunners([codexRunner(false)]), { count: 1, claude: 0, paid: true })
})

test('limpieza: archiva la conversación aunque falle el hilo', async () => {
  const api = fakeApi({ bug: 'fresh' })
  const run = await accept(api)
  assert.equal(run.code, 1)
  assert.equal(run.result.limpieza.ok, true)
  assert.equal(api.conversations.get('c1').conversation.archivedAt, '2026-12-06T02:00:00Z')
})

test('sin skip silencioso: si no hay turnos por pausa, lo dice', async () => {
  const api = fakeApi({ models: catalog({ codexPause: { window: 'seven_day' } }) })
  const ctx = await prepare({ paid: false }, { api })
  const s = scenarios({ api }).find((x) => x.id === 'contesta-codex')
  await assert.rejects(s.run(ctx), (e) => e instanceof Skip && /en pausa/.test(e.message))
})

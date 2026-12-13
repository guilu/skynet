// Pruebas del driver de CV-F sin despliegue: la API es de mentira y se porta como Antigravity.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Blocked, runAcceptance } from './lib.mjs'
import { AGY, cleanupAll, prepare, scenarios } from './cv-f.mjs'

const agyRunner = (simulated) => ({
  status: 'ONLINE',
  archivedAt: null,
  providers: [{ id: AGY.feature }, { id: 'antigravity', simulated }],
})
const claudeRunner = {
  status: 'ONLINE',
  archivedAt: null,
  providers: [{ id: 'skyny-chat' }, { id: 'claude-code', simulated: true }],
}

/** Contesta con el proveedor de la conversación y deja un `agent.spawned` por turno. */
function fakeApi({ runners = [agyRunner(true), claudeRunner], pause = null, bug = null } = {}) {
  const calls = []
  const conversations = new Map()
  const events = []
  let seq = 0
  const models = [
    { id: 'claude-code', available: true, pause: null, defaultModel: 'haiku', models: [] },
    {
      id: 'antigravity',
      available: true,
      pause,
      defaultModel: 'default',
      models: [{ id: 'default', name: 'Por defecto' }],
    },
  ]
  const turn = (c) => {
    const provider = bug === 'claude' ? 'claude-code' : c.conversation.provider
    const last = events.filter((e) => e.payload.conversationId === c.conversation.id).at(-1)
    events.push({
      sequence: ++seq,
      aggregateId: `turno-${seq}`,
      payload: {
        conversationId: c.conversation.id,
        provider,
        model: c.conversation.model,
        ...(last && last.payload.provider === provider
          ? { parentAgentRunId: last.aggregateId }
          : {}),
      },
    })
    c.messages.push({ author: 'SKYNY', body: 'Hecho.', provider, model: c.conversation.model })
  }
  return {
    calls,
    conversations,
    async get(path) {
      calls.push(['GET', path])
      if (path === '/api/runners') return runners
      if (path === '/api/chat/models') return models
      if (path.startsWith('/api/events?before=')) return [{ sequence: 0 }]
      if (path.startsWith('/api/events?types=agent.spawned')) return events
      return structuredClone(conversations.get(path.split('/')[3]))
    },
    async post(path, body) {
      calls.push(['POST', path])
      if (path === '/api/conversations') {
        const id = `c${conversations.size + 1}`
        const c = {
          conversation: { id, title: body.title, provider: body.provider, model: 'default' },
          messages: [{ author: 'USER', body: body.message }],
        }
        conversations.set(id, c)
        if (pause)
          c.messages.push({
            author: 'SKYNY',
            body: 'Antigravity CLI está en pausa hasta las 9:00.',
          })
        else turn(c)
        return structuredClone(c)
      }
      const c = conversations.get(path.split('/')[3])
      if (path.endsWith('/messages')) {
        c.messages.push({ author: 'USER', body: body.body })
        turn(c)
      } else if (path.endsWith('/archive')) c.conversation.archivedAt = 'ya'
      return structuredClone(c)
    },
    async patch(path, body) {
      const c = conversations.get(path.split('/')[3])
      c.conversation.provider = body.provider
      c.conversation.model = 'haiku'
      return structuredClone(c.conversation)
    },
  }
}

const accept = (api, paid = false) =>
  runAcceptance({
    fase: 'cv-f',
    prepare: () => prepare({ paid }, { api }),
    scenarios: () => scenarios({ api, timeoutMs: 50 }),
    cleanup: (ctx) => cleanupAll(ctx, { api }),
  })
const states = (run) => Object.fromEntries(run.result.escenarios.map((s) => [s.id, s.estado]))

test('éxito: contesta Antigravity con su título de prueba y sigue su conversación', async () => {
  const api = fakeApi()
  const run = await accept(api)
  assert.equal(run.code, 0, JSON.stringify(run.result, null, 2))
  assert.equal(states(run)['contesta-antigravity'], 'pasa')
  assert.equal(states(run)['vuelta-a-claude'], 'pasa')
  assert.equal(api.conversations.get('c1').conversation.title, AGY.title)
  assert.equal(api.conversations.get('c1').conversation.archivedAt, 'ya')
})

test('fallo: si lo contesta Claude, no pasa', async () => {
  const run = await accept(fakeApi({ bug: 'claude' }))
  assert.equal(run.code, 1)
  assert.equal(states(run)['contesta-antigravity'], 'falla')
})

test('en pausa: comprueba el aviso «Antigravity CLI está en pausa»', async () => {
  const run = await accept(fakeApi({ pause: { window: 'five_hour' } }))
  assert.equal(run.code, 0, JSON.stringify(run.result, null, 2))
  assert.equal(states(run).pausa, 'pasa')
})

test('bloqueado: sin runner de agy, o un agy de verdad sin permiso de pago', async () => {
  for (const runners of [[claudeRunner], [agyRunner(false)]]) {
    const api = fakeApi({ runners })
    await assert.rejects(prepare({ paid: false }, { api }), Blocked)
    const run = await accept(api)
    assert.equal(run.code, 2)
    assert.ok(!api.calls.some(([m]) => m === 'POST'))
  }
})

// Pruebas del driver de CV-C sin despliegue: la API es de mentira.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Blocked, Skip, runAcceptance } from './lib.mjs'
import { CLAUDE_MODELS, cleanupAll, prepare, scenarios } from './cv-c.mjs'

const runner = (simulated) => ({
  status: 'ONLINE',
  archivedAt: null,
  providers: [{ id: 'skyny-chat' }, { id: 'claude-code', simulated }],
})

const catalog = (over = {}) => [
  {
    id: 'claude-code',
    name: 'Claude Code',
    available: true,
    pause: null,
    defaultModel: 'haiku',
    models: CLAUDE_MODELS.map((id) => ({ id, name: id })),
    ...over,
  },
]

/**
 * Una API de mentira que se porta como CV-C: valida el modelo, contesta en el acto y deja un
 * `agent.spawned` por turno. `bug` estropea una cosa para ver que el driver lo nota.
 */
function fakeApi({ runners = [runner(true)], models = catalog(), bug = null } = {}) {
  const calls = []
  const conversations = new Map()
  const events = []
  let seq = 41
  const valid = (body) =>
    (body.provider == null || body.provider === 'claude-code') &&
    (body.model == null || CLAUDE_MODELS.includes(body.model))
  const turn = (c) => {
    const limits = { maxTurns: 30, timeoutMinutes: 5 }
    if (bug === 'budget') limits.maxBudgetUsd = 0.5
    const model = bug === 'model' ? 'haiku' : c.conversation.model
    events.push({
      sequence: ++seq,
      type: 'agent.spawned',
      aggregateId: `turno-${seq}`,
      payload: { conversationId: c.conversation.id, model, limits },
    })
    c.messages.push({ author: 'SKYNY', body: 'Hecho.', model: c.conversation.model })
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
      if (path.startsWith('/api/events?types=chat.conversation.updated'))
        return events.filter((e) => e.type === 'chat.conversation.updated')
      if (path.startsWith('/api/conversations?'))
        return [...conversations.values()].map((c) => c.conversation)
      return structuredClone(conversations.get(path.split('/')[3]))
    },
    async post(path, body) {
      calls.push(['POST', path])
      if (path === '/api/conversations') {
        const id = `c${conversations.size + 1}`
        const c = {
          conversation: {
            id,
            title: body.title,
            model: body.model ?? 'haiku',
            state: 'IDLE',
            archivedAt: null,
          },
          messages: [{ author: 'USER', body: body.message }],
        }
        conversations.set(id, c)
        if (models[0].pause)
          c.messages.push({ author: 'SKYNY', body: 'Claude Code está en pausa hasta las 18:40.' })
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
      const previous = c.conversation.model
      c.conversation.model = body.model
      if (bug !== 'event')
        events.push({
          sequence: ++seq,
          type: 'chat.conversation.updated',
          payload: {
            conversationId: c.conversation.id,
            model: body.model,
            previousModel: previous,
          },
        })
      return structuredClone(c.conversation)
    },
    async status(method, path, body) {
      calls.push([method, path])
      if (bug === 'accepts' && method === 'POST') {
        await api.post(path, body)
        return 201
      }
      return valid(body) ? 200 : 400
    },
  }
  return api
}

async function accept(api, paid = false) {
  return runAcceptance({
    fase: 'cv-c',
    prepare: () => prepare({ paid }, { api }),
    scenarios: () => scenarios({ api, timeoutMs: 50 }),
    cleanup: (ctx) => cleanupAll(ctx, { api }),
  })
}

const states = (run) => Object.fromEntries(run.result.escenarios.map((s) => [s.id, s.estado]))

test('éxito: catálogo, rechazos, turno con Sonnet y cambio a Opus; la pausa se omite', async () => {
  const api = fakeApi()
  const run = await accept(api)
  assert.equal(run.code, 0, JSON.stringify(run.result, null, 2))
  assert.deepEqual(states(run), {
    catalogo: 'pasa',
    'rechaza-fuera-del-catalogo': 'pasa',
    'crear-con-sonnet': 'pasa',
    'cambiar-a-opus': 'pasa',
    pausa: 'omitido',
  })
  assert.equal(api.conversations.get('c1').conversation.archivedAt, '2026-12-06T02:00:00Z')
})

test('fallo: un turno con tope en dólares, con otro modelo o sin evento no pasa', async () => {
  for (const [bug, id] of [
    ['budget', 'crear-con-sonnet'],
    ['model', 'crear-con-sonnet'],
    ['event', 'cambiar-a-opus'],
    ['accepts', 'rechaza-fuera-del-catalogo'],
  ]) {
    const run = await accept(fakeApi({ bug }))
    assert.equal(run.code, 1, bug)
    assert.equal(states(run)[id], 'falla', bug)
  }
})

test('con Claude en pausa: comprueba el aviso en el acto y omite los turnos', async () => {
  const api = fakeApi({ models: catalog({ pause: { window: 'five_hour', resetsAt: 'x' } }) })
  const run = await accept(api)
  assert.equal(run.code, 0, JSON.stringify(run.result, null, 2))
  assert.equal(states(run)['crear-con-sonnet'], 'omitido')
  assert.equal(states(run).pausa, 'pasa')
  // La conversación de la pausa también se archiva.
  assert.equal(run.result.limpieza.pausa, 'c1')
  assert.ok(api.conversations.get('c1').conversation.archivedAt)
})

test('bloqueado: de pago sin permiso no pregunta nada', async () => {
  const api = fakeApi({ runners: [runner(false)] })
  await assert.rejects(prepare({ paid: false }, { api }), Blocked)
  const run = await accept(api)
  assert.equal(run.code, 2)
  assert.ok(!api.calls.some(([m]) => m === 'POST'))
})

test('limpieza: archiva la conversación aunque falle el cambio de modelo', async () => {
  const api = fakeApi({ bug: 'event' })
  const run = await accept(api)
  assert.equal(run.code, 1)
  assert.equal(run.result.limpieza.ok, true)
  assert.equal(api.conversations.get('c1').conversation.archivedAt, '2026-12-06T02:00:00Z')
})

test('sin skip silencioso: si no hay turnos por pausa, lo dice', async () => {
  const api = fakeApi({ models: catalog({ pause: { window: 'seven_day' } }) })
  const ctx = await prepare({ paid: false }, { api })
  const s = scenarios({ api }).find((x) => x.id === 'crear-con-sonnet')
  await assert.rejects(s.run(ctx), (e) => e instanceof Skip && /en pausa/.test(e.message))
})

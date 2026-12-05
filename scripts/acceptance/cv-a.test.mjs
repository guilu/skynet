// Pruebas del driver de CV-A sin despliegue: la API es de mentira.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Blocked } from './lib.mjs'
import { QUESTIONS, chatRunners, cleanup, prepare } from './cv-a.mjs'

const runner = (simulated, over = {}) => ({
  status: 'ONLINE',
  archivedAt: null,
  providers: [{ id: 'skyny-chat' }, { id: 'claude-code', simulated }],
  ...over,
})

/** Una API de mentira: el chat contesta en el acto a cada pregunta. */
function fakeApi(runners) {
  const calls = []
  const thread = {
    conversation: { id: 'c1', state: 'IDLE', archivedAt: null },
    messages: [],
  }
  const answer = (body) =>
    thread.messages.push({ author: 'USER', body }, { author: 'SKYNY', body: 'Hecho.' })
  return {
    calls,
    thread,
    async get(path) {
      calls.push(['GET', path])
      return path === '/api/runners' ? runners : structuredClone(thread)
    },
    async post(path, body) {
      calls.push(['POST', path])
      if (path === '/api/conversations') answer(body.message)
      else if (path.endsWith('/messages')) answer(body.body)
      else if (path.endsWith('/archive')) thread.conversation.archivedAt = '2026-12-05T15:00:00Z'
      return structuredClone(thread)
    },
  }
}

test('cuenta los runners del chat en línea y si alguno es de pago', () => {
  assert.deepEqual(chatRunners([runner(true), runner(true, { status: 'STALE' })]), {
    count: 1,
    paid: false,
  })
  assert.deepEqual(chatRunners([runner(false)]), { count: 1, paid: true })
  assert.deepEqual(chatRunners([{ ...runner(true), providers: [{ id: 'codex' }] }]), {
    count: 0,
    paid: false,
  })
})

test('éxito: con fake-claude crea la conversación con las tres preguntas', async () => {
  const api = fakeApi([runner(true)])
  const ctx = await prepare({ paid: false }, { api })
  assert.equal(ctx.conversationId, 'c1')
  assert.equal(api.thread.messages.length, 2 * QUESTIONS.length)
  assert.deepEqual(
    api.thread.messages.filter((m) => m.author === 'USER').map((m) => m.body),
    QUESTIONS,
  )
})

test('fallo: sin runner del chat, o de pago sin permiso, no crea nada', async () => {
  for (const runners of [[], [runner(false)]]) {
    const api = fakeApi(runners)
    await assert.rejects(prepare({ paid: false }, { api }), Blocked)
    assert.ok(!api.calls.some(([m]) => m === 'POST'), 'no debe crear la conversación')
  }
  const paid = fakeApi([runner(false)])
  await prepare({ paid: true }, { api: paid })
  assert.equal(paid.thread.messages.length, 6)
})

test('fallo: si Skyny no contesta a tiempo, la preparación falla con lo que faltó', async () => {
  const api = fakeApi([runner(true)])
  api.post = async (path) => {
    api.thread.conversation.state = 'ANSWERING'
    return api.thread
  }
  await assert.rejects(prepare({ paid: false }, { api, timeoutMs: 50 }), /respuesta de Skyny/)
})

test('limpieza: archiva la conversación y lo comprueba; sin conversación no hace nada', async () => {
  const api = fakeApi([runner(true)])
  const ctx = await prepare({ paid: false }, { api })
  assert.deepEqual(await cleanup(ctx, { api }), {
    conversacion: 'c1',
    archivada: true,
  })
  assert.ok(api.calls.some(([m, p]) => m === 'POST' && p === '/api/conversations/c1/archive'))

  const none = fakeApi([])
  assert.deepEqual(await cleanup({}, { api: none }), { conversacion: null })
  assert.equal(none.calls.length, 0)
})

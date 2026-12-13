// Pruebas del driver de CV-D sin despliegue: la API es de mentira. Los escenarios van por la web
// (Playwright) y se prueban contra el despliegue; aquí, la preparación y la limpieza.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Blocked, runAcceptance } from './lib.mjs'
import { cleanup, prepare } from './cv-d.mjs'

const runner = (simulated) => ({
  status: 'ONLINE',
  archivedAt: null,
  providers: [{ id: 'skyny-chat' }, { id: 'claude-code', simulated }],
})

function fakeApi({ runners = [runner(true)], claude = { available: true, pause: null } } = {}) {
  const calls = []
  const thread = { conversation: { id: 'c1', archivedAt: null }, messages: [] }
  return {
    calls,
    thread,
    async get(path) {
      calls.push(['GET', path])
      if (path === '/api/runners') return runners
      if (path === '/api/chat/models') return [{ id: 'claude-code', ...claude }]
      if (path.startsWith('/api/events')) return [{ sequence: 7 }]
      return structuredClone(thread)
    },
    async post(path) {
      calls.push(['POST', path])
      if (path.endsWith('/archive')) thread.conversation.archivedAt = '2026-12-06T02:00:00Z'
      return structuredClone(thread)
    },
  }
}

test('éxito: con fake-claude y Claude disponible, prepara sin crear nada', async () => {
  const api = fakeApi()
  const ctx = await prepare({ paid: false }, { api })
  assert.equal(ctx.from, 7)
  assert.equal(ctx.paid, false)
  assert.ok(!api.calls.some(([m]) => m === 'POST'))
})

test('bloqueado: sin runner, de pago sin permiso o con Claude en pausa', async () => {
  await assert.rejects(prepare({ paid: false }, { api: fakeApi({ runners: [] }) }), Blocked)
  await assert.rejects(
    prepare({ paid: false }, { api: fakeApi({ runners: [runner(false)] }) }),
    /SKYNET_ACCEPT_PAID=1/,
  )
  await assert.rejects(
    prepare(
      { paid: false },
      { api: fakeApi({ claude: { available: true, pause: { window: 'five_hour' } } }) },
    ),
    /en pausa/,
  )
  // Con permiso, de pago sí empieza.
  assert.equal(
    (await prepare({ paid: true }, { api: fakeApi({ runners: [runner(false)] }) })).paid,
    true,
  )
})

test('fallo y limpieza: un escenario que falla no deja la conversación sin archivar', async () => {
  const api = fakeApi()
  const run = await runAcceptance({
    fase: 'cv-d',
    prepare: async () => ({ ...(await prepare({ paid: false }, { api })), conversationId: 'c1' }),
    scenarios: [
      {
        id: 'elegir-antes',
        run: async () => {
          throw new Error('El turno salió con haiku')
        },
      },
    ],
    cleanup: (ctx) => cleanup(ctx, { api }),
  })
  assert.equal(run.code, 1)
  assert.equal(run.result.escenarios[0].estado, 'falla')
  assert.equal(run.result.limpieza.archivada, true)
  assert.equal(api.thread.conversation.archivedAt, '2026-12-06T02:00:00Z')
})

test('limpieza: sin conversación creada no archiva nada', async () => {
  const api = fakeApi()
  assert.deepEqual(await cleanup({}, { api }), { conversacion: null })
  assert.ok(!api.calls.some(([m]) => m === 'POST'))
})

// Pruebas del driver de CV-B sin despliegue: la API es de mentira.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Blocked, Skip, runAcceptance } from './lib.mjs'
import { PROMPT_RULES, QUESTION, cleanup, nowLine, prepare, scenarios } from './cv-b.mjs'

const runner = (simulated) => ({
  status: 'ONLINE',
  archivedAt: null,
  providers: [{ id: 'skyny-chat' }, { id: 'claude-code', simulated }],
})

/** Una API de mentira: contesta en el acto y deja el prompt del turno en /api/agent-runs. */
function fakeApi({ runners = [runner(true)], prompt, answer = 'Hecho.' } = {}) {
  const calls = []
  const thread = { conversation: { id: 'c1', state: 'IDLE', archivedAt: null }, messages: [] }
  const promptText = prompt ?? ((sentAt) => [...PROMPT_RULES, nowLine(sentAt), QUESTION].join('\n'))
  let sentAt
  return {
    calls,
    thread,
    async get(path) {
      calls.push(['GET', path])
      if (path === '/api/runners') return runners
      if (path.startsWith('/api/events?before=')) return [{ sequence: 41 }]
      if (path.startsWith('/api/events?types=agent.spawned&after=41'))
        return [
          { aggregateId: 'otro', payload: { conversationId: 'c0' } },
          { aggregateId: 'turno-1', payload: { conversationId: 'c1' } },
        ]
      if (path === '/api/agent-runs/turno-1') return { prompts: [{ content: promptText(sentAt) }] }
      return structuredClone(thread)
    },
    async post(path, body) {
      calls.push(['POST', path])
      if (path === '/api/conversations') {
        sentAt = new Date()
        thread.messages.push(
          { author: 'USER', body: body.message },
          { author: 'SKYNY', body: answer },
        )
      } else if (path.endsWith('/archive')) thread.conversation.archivedAt = '2026-12-05T15:00:00Z'
      return structuredClone(thread)
    },
  }
}

const byId = (list) => Object.fromEntries(list.map((s) => [s.id, s]))

test('la línea de la hora es la de España', () => {
  assert.equal(
    nowLine(new Date('2026-12-05T13:27:00Z')),
    'Ahora es sábado, 5 de diciembre de 2026, 14:27 en España.',
  )
  assert.equal(
    nowLine(new Date('2026-07-01T07:05:00Z')),
    'Ahora es miércoles, 1 de julio de 2026, 9:05 en España.',
  )
})

test('éxito: encuentra el turno de la conversación y el prompt pasa las comprobaciones', async () => {
  const api = fakeApi()
  const ctx = await prepare({ paid: false }, { api })
  assert.equal(ctx.agentRunId, 'turno-1')
  const s = byId(scenarios({ api }))
  assert.deepEqual(await s['prompt-formato'].run(ctx), { reglas: PROMPT_RULES.length })
  assert.match((await s['prompt-hora'].run(ctx)).linea, /^Ahora es .* en España\.$/)
  await assert.rejects(s['respuesta-real'].run(ctx), Skip)
  await assert.rejects(s['ficha-ejecucion'].run(ctx), Skip)
})

test('fallo: un prompt sin las reglas ni la hora no pasa', async () => {
  const api = fakeApi({ prompt: () => 'Eres Skyny.\n' + QUESTION })
  const ctx = await prepare({ paid: false }, { api })
  const s = byId(scenarios({ api }))
  await assert.rejects(s['prompt-formato'].run(ctx), /Al prompt le falta/)
  await assert.rejects(s['prompt-hora'].run(ctx), /no dice qué hora es/)
})

test('fallo: con Claude de pago, una respuesta que empieza por un título no pasa', async () => {
  const api = fakeApi({ runners: [runner(false)], answer: '### Última ejecución\nfalló' })
  const ctx = await prepare({ paid: true }, { api })
  await assert.rejects(byId(scenarios({ api }))['respuesta-real'].run(ctx), /es un título/)
})

test('bloqueado: sin permiso de pago no se pregunta nada', async () => {
  const api = fakeApi({ runners: [runner(false)] })
  await assert.rejects(prepare({ paid: false }, { api }), Blocked)
  assert.ok(!api.calls.some(([m]) => m === 'POST'))
})

test('limpieza: archiva la conversación aunque falle un escenario', async () => {
  const api = fakeApi({ prompt: () => 'nada' })
  const run = await runAcceptance({
    fase: 'cv-b',
    prepare: () => prepare({ paid: false }, { api }),
    scenarios: () => scenarios({ api }).slice(0, 1),
    cleanup: (ctx) => cleanup(ctx, { api }),
  })
  assert.equal(run.code, 1)
  assert.equal(api.thread.conversation.archivedAt, '2026-12-05T15:00:00Z')
  assert.ok(api.calls.some(([m, p]) => m === 'POST' && p === '/api/conversations/c1/archive'))
})

#!/usr/bin/env node
// Aceptación de CV-C (modelo y proveedor por conversación) contra un despliegue: docs/tests/probar-cv-c.md.
//
//   SKYNET_ACCEPT_URL=http://localhost:4173 SKYNET_ACCEPT_PASSWORD=… node scripts/acceptance/cv-c.mjs
//
// Lee el catálogo, crea una conversación de prueba con Sonnet, la cambia a Opus y comprueba en
// cada turno qué modelo recibió el runner y que no lleva tope en dólares. Hace dos preguntas:
// con un Claude Code de verdad cuestan cuota, y solo se hacen con SKYNET_ACCEPT_PAID=1. Archiva la
// conversación al terminar, también si algo falla.
import { join } from 'node:path'
import { Blocked, Skip, check, config, finish, runAcceptance, waitFor } from './lib.mjs'
import { browserApi, chatRunners, cleanup, openBrowser } from './cv-a.mjs'

export const FASE = 'cv-c'
export const TITLE = '[aceptación CV-C] modelo y proveedor'
export const QUESTIONS = ['¿Qué hay en marcha?', '¿Y qué falló ayer?']

export const MANUAL = [
  'Cuota agotada: con Claude Code en pausa, escribir en una conversación da en el acto «… está en pausa hasta las HH:MM» y no lanza ningún turno',
  'Con Claude de verdad: un turno de Opus largo no se corta por coste (antes paraba a 0,50 $)',
]

/** El catálogo esperado de Claude Code. */
export const CLAUDE_MODELS = ['haiku', 'sonnet', 'opus']

/** El `agent.spawned` del turno que contestó a la pregunta `seq` de la conversación. */
async function spawnedFor(api, conversationId, from) {
  const spawned = await api.get(`/api/events?types=agent.spawned&after=${from}&limit=200`)
  return spawned.filter((e) => e.payload?.conversationId === conversationId)
}

/** Prepara: runners, permiso de pago, el catálogo y el último evento antes de empezar. */
export async function prepare(cfg, { api }) {
  const { count, paid } = chatRunners(await api.get('/api/runners'))
  if (count === 0) throw new Blocked('Ningún runner del chat en línea: no habría turnos que mirar')
  if (paid && !cfg.paid)
    throw new Blocked(
      'El runner del chat usa Claude Code de verdad y cada pregunta gasta cuota: ' +
        'vuelve a lanzarlo con SKYNET_ACCEPT_PAID=1 para permitirlo',
    )
  const [last] = await api.get(`/api/events?before=${Number.MAX_SAFE_INTEGER}&limit=1`)
  const catalog = await api.get('/api/chat/models')
  return { visual: [], paid, from: last?.sequence ?? 0, catalog }
}

export { cleanup }

export function scenarios({ api, timeoutMs = 120_000 }) {
  const claude = (ctx) => ctx.catalog.find((p) => p.id === 'claude-code')
  const answered = (id, n) =>
    waitFor(
      async () => {
        const t = await api.get(`/api/conversations/${id}`)
        return t.conversation.state !== 'ANSWERING' && t.messages.length >= n ? t : null
      },
      { timeoutMs, what: `la respuesta de Skyny (mensaje ${n})` },
    )
  const notPaused = (ctx) => {
    if (claude(ctx)?.pause)
      throw new Skip('Claude Code está en pausa ahora: no hay turnos que mirar')
  }
  return [
    {
      id: 'catalogo',
      descripcion: 'GET /api/chat/models da Claude Code disponible con haiku, sonnet y opus',
      async run(ctx) {
        const c = claude(ctx)
        check(c, 'El catálogo no tiene Claude Code')
        check(c.available, 'Claude Code no sale disponible con un runner del chat en línea')
        const ids = c.models.map((m) => m.id)
        check(
          JSON.stringify(ids) === JSON.stringify(CLAUDE_MODELS),
          `Modelos: ${ids.join(', ')}; se esperaba ${CLAUDE_MODELS.join(', ')}`,
        )
        check(c.defaultModel === 'haiku', `El modelo por defecto es ${c.defaultModel}`)
        return { proveedores: ctx.catalog.map((p) => p.id), modelos: ids, pausa: c.pause }
      },
    },
    {
      id: 'rechaza-fuera-del-catalogo',
      descripcion: 'Un modelo o proveedor que no está en el catálogo da 400 y no crea nada',
      async run() {
        const model = await api.status('POST', '/api/conversations', {
          title: TITLE,
          model: 'gpt-inventado',
        })
        const provider = await api.status('POST', '/api/conversations', {
          title: TITLE,
          provider: 'gemini',
        })
        check(model === 400, `Modelo inventado: ${model}`)
        check(provider === 400, `Proveedor gemini: ${provider}`)
        const list = await api.get('/api/conversations?limit=100')
        check(
          !list.some((c) => c.title === TITLE),
          'Se creó una conversación de prueba con un modelo que no vale',
        )
        return { modelo: model, proveedor: provider }
      },
    },
    {
      id: 'crear-con-sonnet',
      descripcion: 'Una conversación creada con Sonnet lanza su turno con Sonnet y sin tope en $',
      async run(ctx) {
        notPaused(ctx)
        const created = await api.post('/api/conversations', {
          title: TITLE,
          message: QUESTIONS[0],
          provider: 'claude-code',
          model: 'sonnet',
        })
        ctx.conversationId = created.conversation.id
        check(created.conversation.model === 'sonnet', `Se creó con ${created.conversation.model}`)
        await answered(ctx.conversationId, 2)
        const [turn] = await spawnedFor(api, ctx.conversationId, ctx.from)
        check(turn, 'No se encuentra el turno de la conversación')
        check(turn.payload.model === 'sonnet', `El turno salió con ${turn.payload.model}`)
        check(
          turn.payload.limits && !('maxBudgetUsd' in turn.payload.limits),
          `El turno lleva tope en dólares: ${JSON.stringify(turn.payload.limits)}`,
        )
        return { turno: turn.aggregateId, modelo: turn.payload.model, limites: turn.payload.limits }
      },
    },
    {
      id: 'cambiar-a-opus',
      descripcion: 'PATCH a Opus: la conversación lo guarda y el siguiente turno sale con Opus',
      async run(ctx) {
        notPaused(ctx)
        check(ctx.conversationId, 'No hay conversación de prueba (falló el escenario anterior)')
        const bad = await api.status('PATCH', `/api/conversations/${ctx.conversationId}`, {
          model: 'claude-3',
        })
        check(bad === 400, `Un modelo que no vale da ${bad}`)
        const updated = await api.patch(`/api/conversations/${ctx.conversationId}`, {
          model: 'opus',
        })
        check(updated.model === 'opus', `Tras el cambio, el modelo es ${updated.model}`)
        const events = await api.get(
          `/api/events?types=chat.conversation.updated&after=${ctx.from}&limit=200`,
        )
        const event = events.find((e) => e.payload?.conversationId === ctx.conversationId)
        check(
          event?.payload.previousModel === 'sonnet' && event.payload.model === 'opus',
          'Falta el evento chat.conversation.updated de sonnet a opus',
        )
        await api.post(`/api/conversations/${ctx.conversationId}/messages`, {
          body: QUESTIONS[1],
        })
        await answered(ctx.conversationId, 4)
        const turns = await spawnedFor(api, ctx.conversationId, ctx.from)
        check(turns.length === 2, `La conversación tiene ${turns.length} turnos`)
        check(
          turns[1].payload.model === 'opus',
          `El segundo turno salió con ${turns[1].payload.model}`,
        )
        const thread = await api.get(`/api/conversations/${ctx.conversationId}`)
        const answers = thread.messages.filter((m) => m.author === 'SKYNY').map((m) => m.model)
        check(
          JSON.stringify(answers) === JSON.stringify(['sonnet', 'opus']),
          `Las respuestas dicen ${answers.join(', ')}; se esperaba sonnet, opus`,
        )
        return {
          turno: turns[1].aggregateId,
          modelo: turns[1].payload.model,
          continua: turns[1].payload.parentAgentRunId === turns[0].aggregateId,
          respuestas: answers,
        }
      },
    },
    {
      id: 'pausa',
      descripcion: 'Con la cuota agotada, Skyny lo dice en el acto y no lanza turno',
      async run(ctx) {
        const pause = claude(ctx)?.pause
        if (!pause) throw new Skip('Claude Code tiene cuota ahora: se comprueba a mano (guía §5)')
        const created = await api.post('/api/conversations', {
          title: TITLE + ' (pausa)',
          message: QUESTIONS[0],
        })
        ctx.pausedId = created.conversation.id
        const reply = created.messages.at(-1)
        check(reply?.author === 'SKYNY', 'No hubo respuesta en el acto')
        check(/está en pausa/.test(reply.body), `Dice «${reply.body}»`)
        check(created.conversation.state === 'IDLE', `Estado ${created.conversation.state}`)
        return { respuesta: reply.body }
      },
    },
  ]
}

/** Archiva las conversaciones de prueba que se crearon. */
async function cleanupAll(ctx, deps) {
  const done = await cleanup(ctx, deps)
  if (ctx.pausedId) await cleanup({ conversationId: ctx.pausedId }, deps)
  return { ...done, pausa: ctx.pausedId ?? null }
}

async function main() {
  let browser
  let deps = {}
  const run = await runAcceptance({
    fase: FASE,
    manual: MANUAL,
    secrets: [process.env.SKYNET_ACCEPT_PASSWORD, process.env.SKYNET_ADMIN_PASSWORD],
    async prepare() {
      const cfg = config()
      const opened = await openBrowser(cfg)
      browser = opened.browser
      deps = { page: opened.page, out: join(cfg.out, FASE), api: browserApi(opened.page, cfg.url) }
      return prepare(cfg, deps)
    },
    scenarios: () => scenarios(deps),
    async cleanup(ctx) {
      try {
        return await cleanupAll(ctx, deps)
      } finally {
        await browser?.close()
      }
    },
  })
  finish(run)
}

export { cleanupAll }

if (import.meta.url === `file://${process.argv[1]}`) await main()

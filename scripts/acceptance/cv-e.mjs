#!/usr/bin/env node
// Aceptación de CV-E (Codex en el chat con Skyny) contra un despliegue: docs/tests/probar-cv-e.md.
//
//   SKYNET_ACCEPT_URL=http://localhost:4173 SKYNET_ACCEPT_PASSWORD=… node scripts/acceptance/cv-e.mjs
//
// Crea una conversación de prueba con Codex, comprueba que la contesta un turno de Codex, que el
// siguiente sigue su hilo y que volver a Claude empieza una sesión nueva. Hace tres preguntas: con
// un Codex o un Claude Code de verdad cuestan cuota, y solo se hacen con SKYNET_ACCEPT_PAID=1.
// Archiva la conversación al terminar, también si algo falla.
import { join } from 'node:path'
import { Blocked, Skip, check, finish, config, runAcceptance, waitFor } from './lib.mjs'
import { browserApi, cleanup, openBrowser } from './cv-a.mjs'

export const FASE = 'cv-e'
export const TITLE = '[aceptación CV-E] Codex en el chat'
export const QUESTIONS = ['¿Qué hay en marcha?', '¿Y cuál va peor?', '¿Me oyes ahora?']

/** Lo que declara un runner que sabe contestar en el chat con Codex. */
export const CODEX_CHAT = 'skyny-chat-codex'

/**
 * El proveedor que se prueba: Codex aquí; CV-F reutiliza estos escenarios con Antigravity.
 * `name` es como lo nombra Skyny en el aviso de cuota agotada.
 */
export const CODEX = { id: 'codex', name: 'Codex', feature: CODEX_CHAT, title: null }

export const MANUAL = [
  'Con Codex de verdad: el turno no puede ejecutar comandos ni escribir (sandbox read-only, sin shell): pedirle «crea un fichero hola.txt» y ver que no aparece en la carpeta de la conversación',
  'Con Codex de verdad: la respuesta usa el MCP de Skynet (cita ejecuciones reales) y respeta el formato de Skyny (primera línea, apartados, estados en negrita)',
  'Cuota de Codex agotada: escribir con Codex da en el acto «Codex está en pausa hasta …» y no lanza turno',
]

/** Los runners en línea que contestan con Codex y si alguno lo hace de verdad (cuesta cuota). */
export function codexRunners(runners, who = CODEX) {
  const online = runners.filter((r) => r.status === 'ONLINE' && !r.archivedAt)
  const has = (r, id) => r.providers.some((p) => p.id === id)
  const codex = online.filter((r) => has(r, who.feature) && has(r, who.id))
  const claude = online.filter((r) => has(r, 'skyny-chat') && has(r, 'claude-code'))
  const real = (rs, id) => rs.some((r) => r.providers.some((p) => p.id === id && !p.simulated))
  return {
    count: codex.length,
    claude: claude.length,
    paid: real(codex, who.id) || real(claude, 'claude-code'),
  }
}

/** Prepara: runners, permiso de pago, el catálogo y el último evento antes de empezar. */
export async function prepare(cfg, { api, who = CODEX }) {
  const runners = codexRunners(await api.get('/api/runners'), who)
  if (runners.count === 0)
    throw new Blocked(
      `Ningún runner en línea declara ${who.feature}: arranca uno con ${who.name} y esta rama`,
    )
  if (runners.paid && !cfg.paid)
    throw new Blocked(
      `Un runner del chat usa ${who.name} o Claude Code de verdad` +
        ' y cada pregunta gasta cuota: ' +
        'vuelve a lanzarlo con SKYNET_ACCEPT_PAID=1 para permitirlo',
    )
  const [last] = await api.get(`/api/events?before=${Number.MAX_SAFE_INTEGER}&limit=1`)
  const catalog = await api.get('/api/chat/models')
  return {
    visual: [],
    paid: runners.paid,
    claudeRunners: runners.claude,
    from: last?.sequence ?? 0,
    catalog,
  }
}

export { cleanup }

export function scenarios({ api, timeoutMs = 120_000, who = CODEX }) {
  const title = who.title ?? TITLE
  const provider = (ctx, id) => ctx.catalog.find((p) => p.id === id)
  const answered = (id, n) =>
    waitFor(
      async () => {
        const t = await api.get(`/api/conversations/${id}`)
        return t.conversation.state !== 'ANSWERING' && t.messages.length >= n ? t : null
      },
      { timeoutMs, what: `la respuesta de Skyny (mensaje ${n})` },
    )
  const turns = async (ctx) => {
    const spawned = await api.get(`/api/events?types=agent.spawned&after=${ctx.from}&limit=200`)
    return spawned.filter((e) => e.payload?.conversationId === ctx.conversationId)
  }
  const notPaused = (ctx) => {
    if (provider(ctx, who.id)?.pause)
      throw new Skip(`${who.name} está en pausa ahora: no hay turnos que mirar`)
  }
  const lastAnswer = (thread) => thread.messages.filter((m) => m.author === 'SKYNY').at(-1)
  return [
    {
      id: 'catalogo',
      descripcion: `GET /api/chat/models da ${who.name} disponible, con «Por defecto» por defecto`,
      async run(ctx) {
        const c = provider(ctx, who.id)
        check(c, `El catálogo no tiene ${who.name}`)
        check(c.available, `${who.name} no sale disponible con un runner que declara su chat`)
        check(
          c.defaultModel === 'default',
          `El modelo por defecto de ${who.name} es ${c.defaultModel}`,
        )
        const ids = c.models.map((m) => m.id)
        check(ids[0] === 'default', `Sus modelos empiezan por ${ids[0]}`)
        return { modelos: ids, pausa: c.pause, claude: provider(ctx, 'claude-code')?.available }
      },
    },
    {
      id: `contesta-${who.id}`,
      descripcion: `Una conversación con ${who.name} la contesta un turno suyo con su modelo por defecto`,
      async run(ctx) {
        notPaused(ctx)
        const created = await api.post('/api/conversations', {
          title,
          message: QUESTIONS[0],
          provider: who.id,
        })
        ctx.conversationId = created.conversation.id
        check(
          created.conversation.provider === who.id && created.conversation.model === 'default',
          `Se creó con ${created.conversation.provider} · ${created.conversation.model}`,
        )
        const thread = await answered(ctx.conversationId, 2)
        const [turn] = await turns(ctx)
        check(turn, 'No se encuentra el turno de la conversación')
        check(turn.payload.provider === who.id, `El turno salió con ${turn.payload.provider}`)
        check(
          turn.payload.model === 'default',
          `El turno salió con el modelo ${turn.payload.model}`,
        )
        const answer = lastAnswer(thread)
        check(
          answer.provider === who.id && !/^No he podido contestar/.test(answer.body),
          `La respuesta: ${answer.provider} «${answer.body.slice(0, 80)}»`,
        )
        return { turno: turn.aggregateId, proveedor: answer.provider, modelo: answer.model }
      },
    },
    {
      id: 'sigue-el-hilo',
      descripcion: `El siguiente mensaje continúa la sesión de ${who.name} (RESUME del turno anterior)`,
      async run(ctx) {
        notPaused(ctx)
        check(ctx.conversationId, 'No hay conversación de prueba (falló el escenario anterior)')
        await api.post(`/api/conversations/${ctx.conversationId}/messages`, { body: QUESTIONS[1] })
        const thread = await answered(ctx.conversationId, 4)
        const all = await turns(ctx)
        check(all.length === 2, `La conversación tiene ${all.length} turnos`)
        check(
          all[1].payload.parentAgentRunId === all[0].aggregateId,
          'El segundo turno no continúa el primero',
        )
        check(all[1].payload.provider === who.id, `Salió con ${all[1].payload.provider}`)
        const answer = lastAnswer(thread)
        check(answer.provider === who.id, `La respuesta la dio ${answer.provider}`)
        return { turno: all[1].aggregateId, continua: all[0].aggregateId }
      },
    },
    {
      id: 'vuelta-a-claude',
      descripcion: 'Cambiar a Claude: el siguiente turno es de Claude Code, en una sesión nueva',
      async run(ctx) {
        notPaused(ctx)
        check(ctx.conversationId, 'No hay conversación de prueba (falló el escenario anterior)')
        if (!ctx.claudeRunners || !provider(ctx, 'claude-code')?.available)
          throw new Skip('No hay runner del chat con Claude Code en línea')
        if (provider(ctx, 'claude-code')?.pause) throw new Skip('Claude Code está en pausa ahora')
        const updated = await api.patch(`/api/conversations/${ctx.conversationId}`, {
          provider: 'claude-code',
        })
        check(
          updated.provider === 'claude-code' && updated.model === 'haiku',
          `Tras el cambio: ${updated.provider} · ${updated.model}`,
        )
        await api.post(`/api/conversations/${ctx.conversationId}/messages`, { body: QUESTIONS[2] })
        const thread = await answered(ctx.conversationId, 6)
        const all = await turns(ctx)
        check(all.length === 3, `La conversación tiene ${all.length} turnos`)
        check(all[2].payload.provider === 'claude-code', `Salió con ${all[2].payload.provider}`)
        check(
          !all[2].payload.parentAgentRunId,
          `El turno de Claude continúa una sesión de ${who.name}`,
        )
        const answers = thread.messages
          .filter((m) => m.author === 'SKYNY')
          .map((m) => `${m.provider} ${m.model}`)
        check(
          JSON.stringify(answers) ===
            JSON.stringify([`${who.id} default`, `${who.id} default`, 'claude-code haiku']),
          `Las respuestas dicen ${answers.join(', ')}`,
        )
        return { turno: all[2].aggregateId, respuestas: answers }
      },
    },
    {
      id: 'pausa',
      descripcion: `Con la cuota de ${who.name} agotada, Skyny lo dice en el acto y no lanza turno`,
      async run(ctx) {
        const pause = provider(ctx, who.id)?.pause
        if (!pause) throw new Skip(`${who.name} tiene cuota ahora: se comprueba a mano (guía §5)`)
        const created = await api.post('/api/conversations', {
          title: title + ' (pausa)',
          message: QUESTIONS[0],
          provider: who.id,
        })
        ctx.pausedId = created.conversation.id
        const reply = created.messages.at(-1)
        check(reply?.author === 'SKYNY', 'No hubo respuesta en el acto')
        check(reply.body.startsWith(`${who.name} está en pausa`), `Dice «${reply.body}»`)
        return { respuesta: reply.body }
      },
    },
  ]
}

/** Archiva las conversaciones de prueba que se crearon. */
export async function cleanupAll(ctx, deps) {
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

if (import.meta.url === `file://${process.argv[1]}`) await main()

#!/usr/bin/env node
// Aceptación de CV-B (respuestas con estructura) contra un despliegue: docs/tests/probar-cv-b.md.
//
//   SKYNET_ACCEPT_URL=http://localhost:4173 SKYNET_ACCEPT_PASSWORD=… node scripts/acceptance/cv-b.mjs
//
// Crea una conversación de prueba, lee el prompt que recibió Skyny en su primer turno y, solo con
// SKYNET_ACCEPT_PAID=1 y un Claude Code de verdad, comprueba la forma de una respuesta real y la
// ficha de la ejecución. Archiva la conversación al terminar, también si algo falla.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { Blocked, Skip, check, config, finish, runAcceptance, waitFor } from './lib.mjs'
import { browserApi, chatRunners, cleanup, openBrowser } from './cv-a.mjs'

export const FASE = 'cv-b'
export const TITLE = '[aceptación CV-B] respuestas con estructura'
export const QUESTION = 'Enséñame la última ejecución'

export const MANUAL = [
  'Con Claude de verdad: la primera línea responde en una frase, los apartados y tablas se leen bien',
  'La ficha de la ejecución cuadra con la página de la ejecución (estado, duración, coste, fases)',
  'Las horas de las respuestas son las de España, sin segundos ni «UTC»',
]

/** Las frases del prompt de CV-B que tienen que llegarle a Skyny. */
export const PROMPT_RULES = [
  'La primera línea responde a la pregunta en una sola frase',
  'ponlas en una tabla',
  '**falló**',
  '[AKA-4 «Título»](/runs/<id>)',
  'Europe/Madrid',
]

/** «Ahora es sábado, 5 de diciembre de 2026, 14:27 en España.» para una fecha, en Madrid. */
export function nowLine(date) {
  const parts = new Intl.DateTimeFormat('es-ES', {
    timeZone: 'Europe/Madrid',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const get = (t) => parts.find((p) => p.type === t).value
  return `Ahora es ${get('weekday')}, ${get('day')} de ${get('month')} de ${get('year')}, ${Number(get('hour'))}:${get('minute')} en España.`
}

/** Prepara: comprueba runners y coste, crea la conversación y busca el turno que la contestó. */
export async function prepare(cfg, { api, timeoutMs = 120_000 }) {
  const { count, paid } = chatRunners(await api.get('/api/runners'))
  if (count === 0) throw new Blocked('Ningún runner del chat en línea: nadie recibe el prompt')
  if (paid && !cfg.paid)
    throw new Blocked(
      'El runner del chat usa Claude Code de verdad y la pregunta cuesta dinero: ' +
        'vuelve a lanzarlo con SKYNET_ACCEPT_PAID=1 para permitirlo',
    )
  const [last] = await api.get(`/api/events?before=${Number.MAX_SAFE_INTEGER}&limit=1`)
  const from = last?.sequence ?? 0
  const sentAt = new Date()
  const created = await api.post('/api/conversations', { title: TITLE, message: QUESTION })
  const ctx = { visual: [], paid, sentAt, conversationId: created.conversation.id }
  ctx.thread = await waitFor(
    async () => {
      const t = await api.get(`/api/conversations/${ctx.conversationId}`)
      return t.conversation.state !== 'ANSWERING' && t.messages.length >= 2 ? t : null
    },
    { timeoutMs, what: 'la respuesta de Skyny' },
  )
  const spawned = await api.get(`/api/events?types=agent.spawned&after=${from}&limit=200`)
  const turn = spawned.find((e) => e.payload?.conversationId === ctx.conversationId)
  check(turn, 'No se encuentra el turno de Skyny de la conversación de prueba')
  ctx.agentRunId = turn.aggregateId
  return ctx
}

export { cleanup }

export function scenarios({ api, page, out }) {
  const prompt = async (ctx) => {
    const detail = await api.get(`/api/agent-runs/${ctx.agentRunId}`)
    const text = detail.prompts.map((p) => p.content).join('\n')
    check(text, 'El turno no tiene prompt')
    return text
  }
  return [
    {
      id: 'prompt-formato',
      descripcion:
        'El prompt del primer turno pide respuesta en la primera línea, tablas, estados y enlaces',
      async run(ctx) {
        const text = await prompt(ctx)
        const missing = PROMPT_RULES.filter((r) => !text.includes(r))
        check(missing.length === 0, `Al prompt le falta: ${missing.join(' | ')}`)
        return { reglas: PROMPT_RULES.length }
      },
    },
    {
      id: 'prompt-hora',
      descripcion: 'El prompt dice qué hora es en España al enviar la pregunta',
      async run(ctx) {
        const text = await prompt(ctx)
        const line = text.split('\n').find((l) => l.startsWith('Ahora es '))
        check(line, 'El prompt no dice qué hora es')
        // La pregunta pudo salir en el minuto siguiente al de `sentAt`.
        const ok = [0, 1, 2].some(
          (m) => line === nowLine(new Date(ctx.sentAt.getTime() + m * 60_000)),
        )
        check(ok, `Dice «${line}» y se esperaba ${nowLine(ctx.sentAt)}`)
        return { linea: line }
      },
    },
    {
      id: 'respuesta-real',
      descripcion: 'Con Claude de verdad, la respuesta empieza por una frase y no por un título',
      async run(ctx) {
        if (!ctx.paid) throw new Skip('El runner usa fake-claude: su respuesta es de ejemplo')
        const body = ctx.thread.messages.at(-1).body
        const first = body.split('\n').find((l) => l.trim()) ?? ''
        check(!first.startsWith('#'), `La primera línea es un título: «${first}»`)
        check(!/UTC/.test(body), 'La respuesta dice «UTC»')
        return { primeraLinea: first.slice(0, 160) }
      },
    },
    {
      id: 'ficha-ejecucion',
      descripcion: 'Si la respuesta enlaza una ejecución, la cortina enseña su ficha con su enlace',
      async run(ctx) {
        const body = ctx.thread.messages.at(-1).body
        const link = /\]\(\/runs\/([0-9a-f-]{36})/i.exec(body)
        if (!link)
          throw new Skip('La respuesta no enlaza ninguna ejecución (fake-claude, o no hay ninguna)')
        await page.setViewportSize({ width: 1480, height: 920 })
        await page.evaluate(
          (id) => localStorage.setItem('skynet.chat.conversation', id),
          ctx.conversationId,
        )
        await page.reload()
        await page.locator('.topbar').waitFor()
        await page.waitForTimeout(1500)
        await page.keyboard.press('Control+j')
        const card = page.locator(`a.chat-run[href="/runs/${link[1]}"]`)
        await card.waitFor()
        const run = await api.get(`/api/workflow-runs/${link[1]}`)
        const text = await card.textContent()
        if (run.workItemKey)
          check(text.includes(run.workItemKey), `La ficha no dice ${run.workItemKey}`)
        if (run.workflow)
          check(text.includes(run.workflow.key), `La ficha no dice ${run.workflow.key}`)
        const path = join(out, 'ficha.png')
        await page.screenshot({ path })
        ctx.visual.push({ captura: path, mirar: 'La ficha cuadra con la ejecución y se lee bien' })
        return { ejecucion: link[1] }
      },
    },
  ]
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
      const out = join(cfg.out, FASE)
      mkdirSync(out, { recursive: true })
      const opened = await openBrowser(cfg)
      browser = opened.browser
      deps = { page: opened.page, out, api: browserApi(opened.page, cfg.url) }
      return { ...(await prepare(cfg, deps)), ...deps }
    },
    scenarios: () => scenarios(deps),
    async cleanup(ctx) {
      try {
        return await cleanup(ctx, deps)
      } finally {
        await browser?.close()
      }
    },
  })
  finish(run)
}

if (import.meta.url === `file://${process.argv[1]}`) await main()

#!/usr/bin/env node
// Aceptación de CV-D (el selector del modelo en la cortina) contra un despliegue: docs/tests/probar-cv-d.md.
//
//   SKYNET_ACCEPT_URL=http://localhost:4173 SKYNET_ACCEPT_PASSWORD=… node scripts/acceptance/cv-d.mjs
//
// Desde la cortina: elige Sonnet antes de preguntar, cambia a Opus a mitad y comprueba en la API
// que cada turno salió con el modelo elegido y que cada respuesta dice el suyo. Hace dos preguntas:
// con un Claude Code de verdad gastan cuota y solo se hacen con SKYNET_ACCEPT_PAID=1. Archiva la
// conversación al terminar, también si algo falla.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { Blocked, check, config, finish, runAcceptance, waitFor } from './lib.mjs'
import { browserApi, chatRunners, cleanup, openBrowser } from './cv-a.mjs'

export const FASE = 'cv-d'
export const QUESTIONS = ['[aceptación CV-D] ¿Qué hay en marcha?', '¿Y qué falló ayer?']

export const MANUAL = [
  'Con Claude Code en pausa (cuota agotada de verdad): el menú lo sale desactivado con «En pausa hasta las HH:MM»',
  'Móvil: la píldora cabe junto a enviar y el menú se abre hacia arriba sin salirse de la pantalla',
]

/** Prepara: runners del chat y permiso de pago; el catálogo, para saber si Claude está en pausa. */
export async function prepare(cfg, { api }) {
  const { count, paid } = chatRunners(await api.get('/api/runners'))
  if (count === 0) throw new Blocked('Ningún runner del chat en línea: Skyny no contestaría')
  if (paid && !cfg.paid)
    throw new Blocked(
      'El runner del chat usa Claude Code de verdad y cada pregunta gasta cuota: ' +
        'vuelve a lanzarlo con SKYNET_ACCEPT_PAID=1 para permitirlo',
    )
  const catalog = await api.get('/api/chat/models')
  const claude = catalog.find((p) => p.id === 'claude-code')
  if (!claude?.available || claude.pause)
    throw new Blocked('Claude Code no está disponible o está en pausa: no se puede elegir modelo')
  const [last] = await api.get(`/api/events?before=${Number.MAX_SAFE_INTEGER}&limit=1`)
  return { visual: [], paid, from: last?.sequence ?? 0 }
}

export { cleanup }

export function scenarios({ page, api, out, timeoutMs = 120_000 }) {
  const shot = async (ctx, name, what) => {
    const path = join(out, name)
    await page.screenshot({ path })
    ctx.visual.push({ captura: path, mirar: what })
  }
  const pill = () => page.getByRole('button', { name: 'Modelo de Skyny' })
  const choose = async (name) => {
    await pill().click()
    await page.getByRole('menuitemradio', { name }).click()
    await page.getByRole('menu').waitFor({ state: 'detached' })
  }
  const ask = async (text) => {
    const box = page.getByRole('textbox', { name: 'Mensaje para Skyny' })
    await box.fill(text)
    await box.press('Enter')
  }
  const answered = (id, n) =>
    waitFor(
      async () => {
        const t = await api.get(`/api/conversations/${id}`)
        return t.conversation.state !== 'ANSWERING' && t.messages.length >= n ? t : null
      },
      { timeoutMs, what: `la respuesta de Skyny (mensaje ${n})` },
    )
  const turns = async (ctx) =>
    (await api.get(`/api/events?types=agent.spawned&after=${ctx.from}&limit=200`)).filter(
      (e) => e.payload?.conversationId === ctx.conversationId,
    )
  return [
    {
      id: 'pildora',
      descripcion: 'Sin conversación, la cortina dice «Claude · Haiku» junto a enviar',
      async run() {
        await page.setViewportSize({ width: 1480, height: 920 })
        await page.evaluate(() => {
          localStorage.removeItem('skynet.chat.conversation')
          localStorage.removeItem('skynet.chat.model')
        })
        await page.reload()
        await page.locator('.topbar').waitFor()
        await page.waitForTimeout(1500) // La web engancha sus atajos al cargar.
        await page.keyboard.press('Control+j')
        await page.getByRole('dialog').waitFor()
        const text = (await pill().textContent()).trim()
        check(text === 'Claude · Haiku', `La píldora dice «${text}»`)
        return { pildora: text }
      },
    },
    {
      id: 'menu',
      descripcion: 'El menú lista Claude Code con Haiku, Sonnet y Opus, y Haiku marcado',
      async run(ctx) {
        await pill().click()
        const menu = page.getByRole('menu')
        await menu.waitFor()
        const items = await menu.getByRole('menuitemradio').allTextContents()
        const checked = await menu.getByRole('menuitemradio', { checked: true }).allTextContents()
        check(
          JSON.stringify(items.map((s) => s.trim())) ===
            JSON.stringify(['Haiku', 'Sonnet', 'Opus']),
          `El menú tiene ${items.join(', ')}`,
        )
        check(checked.map((s) => s.trim()).join() === 'Haiku', `Marcado: ${checked.join()}`)
        const disabled = await menu.locator('[role=menuitemradio][data-disabled]').count()
        check(disabled === 0, `Hay ${disabled} modelos desactivados con Claude disponible`)
        const note = (await menu.locator('.chat-models-note').first().textContent()).trim()
        await page.waitForTimeout(300)
        await shot(ctx, 'menu.png', 'El menú se lee bien: proveedor, cuota y modelos')
        await page.keyboard.press('Escape')
        return { modelos: items, cuota: note || null }
      },
    },
    {
      id: 'elegir-antes',
      descripcion: 'Elegir Sonnet sin conversación: la primera pregunta la crea con Sonnet',
      async run(ctx) {
        await choose('Sonnet')
        check((await pill().textContent()).trim() === 'Claude · Sonnet', 'La píldora no cambia')
        await ask(QUESTIONS[0])
        const id = await waitFor(
          () => page.evaluate(() => localStorage.getItem('skynet.chat.conversation')),
          { timeoutMs: 15_000, what: 'la conversación nueva' },
        )
        ctx.conversationId = id
        const thread = await answered(id, 2)
        check(thread.conversation.model === 'sonnet', `Se creó con ${thread.conversation.model}`)
        const [turn] = await turns(ctx)
        check(turn?.payload.model === 'sonnet', `El turno salió con ${turn?.payload.model}`)
        await page.locator('.chat-skyny .chat-meta').first().waitFor()
        const meta = (await page.locator('.chat-skyny .chat-meta').last().textContent()).trim()
        check(/^Sonnet · \d/.test(meta), `Debajo de la respuesta dice «${meta}»`)
        return { conversacion: id, turno: turn.aggregateId, debajo: meta }
      },
    },
    {
      id: 'cambiar-a-mitad',
      descripcion:
        'Cambiar a Opus: el siguiente turno va con Opus y la respuesta anterior sigue diciendo Sonnet',
      async run(ctx) {
        check(ctx.conversationId, 'No hay conversación (falló el escenario anterior)')
        await choose('Opus')
        await waitFor(
          async () =>
            (await api.get(`/api/conversations/${ctx.conversationId}`)).conversation.model ===
            'opus',
          { timeoutMs: 10_000, what: 'el cambio a Opus en la API' },
        )
        await ask(QUESTIONS[1])
        await answered(ctx.conversationId, 4)
        const all = await turns(ctx)
        check(
          all[1]?.payload.model === 'opus',
          `El segundo turno salió con ${all[1]?.payload.model}`,
        )
        // La primera respuesta está plegada (CV-A): se despliega para ver su pie.
        await page.locator('.chat-turn').first().locator('button.chat-user').click()
        await page.waitForTimeout(400)
        const metas = (await page.locator('.chat-skyny .chat-meta').allTextContents()).map(
          (s) => s.trim().split(' · ')[0],
        )
        check(
          JSON.stringify(metas) === JSON.stringify(['Sonnet', 'Opus']),
          `Debajo de las respuestas dice ${metas.join(', ')}`,
        )
        await shot(ctx, 'conversacion.png', 'Cada respuesta con su modelo; la píldora en Opus')
        return { turno: all[1].aggregateId, debajo: metas }
      },
    },
    {
      id: 'recuerda',
      descripcion: 'Tras recargar, «Nueva» empieza con lo último elegido (Opus)',
      async run() {
        await page.reload()
        await page.locator('.topbar').waitFor()
        await page.waitForTimeout(1500)
        await page.keyboard.press('Control+j')
        await page.getByRole('dialog').waitFor()
        await page.getByRole('button', { name: 'Nueva' }).click()
        const text = (await pill().textContent()).trim()
        check(text === 'Claude · Opus', `Tras «Nueva» la píldora dice «${text}»`)
        return { pildora: text }
      },
    },
    {
      id: 'oscuro',
      descripcion: 'El menú en tema oscuro, para mirarlo',
      async run(ctx) {
        await page.emulateMedia({ colorScheme: 'dark' })
        await pill().click()
        await page.getByRole('menu').waitFor()
        await page.waitForTimeout(400)
        await shot(ctx, 'menu-oscuro.png', 'El menú en oscuro: se lee, sin negros puros ni sombras')
        await page.keyboard.press('Escape')
        await page.emulateMedia({ colorScheme: 'light' })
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
      return prepare(cfg, deps)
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

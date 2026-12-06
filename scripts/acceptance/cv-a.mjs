#!/usr/bin/env node
// Aceptación de CV-A (cortina en dos columnas) contra un despliegue: docs/tests/probar-cv-a.md.
//
//   SKYNET_ACCEPT_URL=http://localhost:4173 SKYNET_ACCEPT_PASSWORD=… node scripts/acceptance/cv-a.mjs
//
// Crea una conversación de prueba con tres preguntas, comprueba la cortina en el navegador y la
// archiva al terminar, también si algo falla. Las preguntas las contesta el runner del chat: con un
// Claude Code de verdad cuestan dinero, así que solo se hacen con SKYNET_ACCEPT_PAID=1; con
// fake-claude no gastan nada. Necesita Playwright (el de web/) y su Chromium
// (`npx playwright install chromium`), o uno ya instalado en SKYNET_ACCEPT_CHROMIUM.
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { Blocked, Skip, check, config, finish, runAcceptance, waitFor } from './lib.mjs'

export const FASE = 'cv-a'
export const TITLE = '[aceptación CV-A] cortina en dos columnas'
export const QUESTIONS = [
  '¿Qué hay en marcha ahora mismo?',
  '¿Qué ejecuciones fallaron hoy?',
  '¿Cuánto llevamos gastado esta semana?',
]

/** Lo que solo puede juzgar una persona mirando las capturas o la web. */
export const MANUAL = [
  'Skyny a 300 px se ve bien en su columna y no tapa nada (capturas escritorio.png y oscuro.png)',
  'La pregunta se queda arriba al hacer scroll por una respuesta larga, sin saltos',
  'Las píldoras de estado y las tablas de una respuesta real se leen bien (con Claude de verdad)',
  '«Ver todo» en una respuesta de más de 14 líneas (fake-claude contesta corto)',
  'Móvil: la cortina como en CH-D, con los intercambios plegados',
]

/** Los runners del chat en línea y si alguno usa un Claude Code de verdad (de pago). */
export function chatRunners(runners) {
  const chat = runners.filter(
    (r) => r.status === 'ONLINE' && !r.archivedAt && r.providers.some((p) => p.id === 'skyny-chat'),
  )
  const paid = chat.some((r) => r.providers.some((p) => p.id === 'claude-code' && !p.simulated))
  return { count: chat.length, paid }
}

/** Prepara: entra, comprueba que no se paga sin permiso y crea la conversación con tres turnos. */
export async function prepare(cfg, { api, timeoutMs = 120_000 }) {
  const { count, paid } = chatRunners(await api.get('/api/runners'))
  if (count === 0)
    throw new Blocked(
      'Ningún runner del chat en línea: sin respuestas de Skyny no hay nada que plegar',
    )
  if (paid && !cfg.paid)
    throw new Blocked(
      'El runner del chat usa Claude Code de verdad y cada pregunta cuesta dinero: ' +
        'vuelve a lanzarlo con SKYNET_ACCEPT_PAID=1 para permitirlo',
    )
  const ctx = { visual: [], paid }
  const answered = (id, n) =>
    waitFor(
      async () => {
        const t = await api.get(`/api/conversations/${id}`)
        return t.conversation.state !== 'ANSWERING' && t.messages.length >= n ? t : null
      },
      {
        timeoutMs,
        what: `la respuesta de Skyny (${n / 2} de ${QUESTIONS.length})`,
      },
    )
  const created = await api.post('/api/conversations', {
    title: TITLE,
    message: QUESTIONS[0],
  })
  ctx.conversationId = created.conversation.id
  await answered(ctx.conversationId, 2)
  for (let i = 1; i < QUESTIONS.length; i++) {
    await api.post(`/api/conversations/${ctx.conversationId}/messages`, {
      body: QUESTIONS[i],
    })
    const thread = await answered(ctx.conversationId, 2 * (i + 1))
    check(
      thread.messages.at(-1).author === 'SKYNY',
      `La pregunta ${i + 1} no tiene respuesta de Skyny`,
    )
  }
  return ctx
}

/** Archiva la conversación de prueba (archivada no se lista ni admite mensajes). */
export async function cleanup(ctx, { api }) {
  if (!ctx.conversationId) return { conversacion: null }
  await api.post(`/api/conversations/${ctx.conversationId}/archive`)
  const thread = await api.get(`/api/conversations/${ctx.conversationId}`)
  check(thread.conversation.archivedAt, 'La conversación de prueba no quedó archivada')
  return { conversacion: ctx.conversationId, archivada: true }
}

/** Los escenarios, en orden: cada uno parte de la cortina como la dejó el anterior. */
export function scenarios({ page, out }) {
  const shot = async (ctx, name, what) => {
    const path = join(out, name)
    await page.screenshot({ path })
    ctx.visual.push({ captura: path, mirar: what })
  }
  const current = () =>
    page.locator('.chat-index button[aria-current]').first().textContent({ timeout: 3000 })
  return [
    {
      id: 'dos-columnas',
      descripcion:
        'En el escritorio ancho la cortina va en dos columnas, con Skyny a 300 px en la suya',
      async run(ctx) {
        await page.setViewportSize({ width: 1480, height: 920 })
        await page.evaluate(
          (id) => localStorage.setItem('skynet.chat.conversation', id),
          ctx.conversationId,
        )
        await page.reload()
        await page.locator('.topbar').waitFor()
        await page.waitForTimeout(1500) // La web engancha sus atajos al cargar.
        await page.keyboard.press('Control+j')
        const dialog = page.getByRole('dialog')
        await dialog.waitFor()
        await page.waitForTimeout(3000) // Skyny entra cuando la cortina ha bajado.
        check(
          (await dialog.getAttribute('data-layout')) === 'side',
          'La cortina no va en dos columnas',
        )
        // Lo que ocupa Skyny en la página; su lienzo es más grande y se sale por los bordes, vacío,
        // para que quepan los gestos y los sombreros.
        const canvas = await page.locator('.curtain-skyny').boundingBox()
        const side = await page.locator('.curtain-side').boundingBox()
        check(canvas && side, 'No se encuentra a Skyny o su columna')
        check(Math.round(canvas.width) <= 300, `Skyny mide ${Math.round(canvas.width)} px de ancho`)
        check(
          canvas.x >= side.x && canvas.x + canvas.width <= side.x + side.width,
          'Skyny se sale de su columna',
        )
        await shot(
          ctx,
          'escritorio.png',
          'Dos columnas, Skyny a 300 px, índice y respuestas plegadas',
        )
        return {
          skynyPx: Math.round(canvas.width),
          columnaPx: Math.round(side.width),
        }
      },
    },
    {
      id: 'indice',
      descripcion: 'El índice «En esta conversación» tiene una línea por pregunta',
      async run() {
        const items = await page
          .getByRole('navigation', { name: 'En esta conversación' })
          .getByRole('button')
          .allTextContents()
        check(items.length === QUESTIONS.length, `El índice tiene ${items.length} líneas`)
        QUESTIONS.forEach((q, i) => check(items[i] === q, `La línea ${i + 1} dice «${items[i]}»`))
        return { lineas: items.length }
      },
    },
    {
      id: 'plegado',
      descripcion:
        'Las respuestas anteriores están plegadas a su primera línea; la última, abierta',
      async run() {
        const folded = await page.locator('.chat-turn .chat-folded').count()
        const open = await page.locator('.chat-turn').last().locator('.chat-skyny').count()
        check(folded === QUESTIONS.length - 1, `Hay ${folded} plegadas`)
        check(open === 1, 'La última respuesta no está abierta')
        const more = await page.locator('.chat-folded .chat-more').first().textContent()
        check(/^Ver la respuesta · \d+ líneas?$/.test(more.trim()), `Dice «${more}»`)
        return { plegadas: folded }
      },
    },
    {
      id: 'saltar-indice',
      descripcion: 'Elegir una pregunta del índice la despliega y la marca',
      async run() {
        await page
          .getByRole('navigation', { name: 'En esta conversación' })
          .getByRole('button', { name: QUESTIONS[0] })
          .click()
        await page.waitForTimeout(800)
        const first = page.locator('.chat-turn').first()
        check((await first.locator('.chat-folded').count()) === 0, 'La primera sigue plegada')
        check(
          (await first.locator('.chat-skyny').count()) === 1,
          'La primera no enseña la respuesta',
        )
        const marked = await current()
        check(marked === QUESTIONS[0], `El índice marca «${marked}»`)
        return { marcada: marked }
      },
    },
    {
      id: 'alt-flechas',
      descripcion: 'Alt+↓ salta a la pregunta siguiente',
      async run() {
        await page.keyboard.press('Alt+ArrowDown')
        const marked = await waitFor(
          async () => ((await current()) === QUESTIONS[1] ? QUESTIONS[1] : null),
          {
            timeoutMs: 4000,
            everyMs: 200,
            what: 'la marca en la segunda pregunta',
          },
        )
        return { marcada: marked }
      },
    },
    {
      id: 'plegar-a-mano',
      descripcion: 'Un clic en la pregunta abierta la pliega otra vez',
      async run() {
        const first = page.locator('.chat-turn').first()
        await first.locator('button.chat-user').click()
        check((await first.locator('.chat-folded').count()) === 1, 'No se ha plegado')
        check(
          (await first.locator('button.chat-user').getAttribute('aria-expanded')) === 'false',
          'La pregunta no dice que está plegada',
        )
      },
    },
    {
      id: 'ver-todo',
      descripcion: 'Una respuesta de más de 14 líneas se corta con «Ver todo»',
      async run() {
        const cut = page.locator('.chat-skyny[data-cut]')
        if ((await cut.count()) === 0) throw new Skip('Ninguna respuesta pasa de 14 líneas')
        await cut.first().locator('.chat-more').click()
        check((await page.locator('.chat-skyny[data-cut]').count()) === 0, 'Sigue cortada')
      },
    },
    {
      id: 'estrecha',
      descripcion: 'Por debajo de 1100 px Skyny vuelve arriba y no hay índice',
      async run(ctx) {
        await page.setViewportSize({ width: 1000, height: 900 })
        await page.waitForTimeout(800)
        check(
          (await page.getByRole('dialog').getAttribute('data-layout')) === null,
          'Sigue en dos columnas',
        )
        check(
          (await page.getByRole('navigation', { name: 'En esta conversación' }).count()) === 0,
          'El índice sigue a la vista',
        )
        await shot(ctx, 'estrecha.png', 'Skyny arriba como en CH-D, intercambios plegados')
      },
    },
    {
      id: 'oscuro',
      descripcion: 'En tema oscuro la cortina en dos columnas se puede leer (captura)',
      async run(ctx) {
        await page.setViewportSize({ width: 1480, height: 920 })
        await page.emulateMedia({ colorScheme: 'dark' })
        await page.waitForTimeout(800)
        await shot(ctx, 'oscuro.png', 'Contraste en oscuro: sin negros puros ni sombras')
        await page.emulateMedia({ colorScheme: 'light' })
      },
    },
  ]
}

/** La API con la sesión del navegador (cookies y token CSRF de la página). */
export function browserApi(page, url) {
  const csrf = async () => {
    const cookie = (await page.context().cookies()).find((c) => c.name === 'XSRF-TOKEN')
    return cookie ? { 'X-XSRF-TOKEN': decodeURIComponent(cookie.value) } : {}
  }
  const json = async (method, path, res) => {
    if (!res.ok()) throw new Error(`${method} ${path}: ${res.status()}`)
    return res.status() === 204 ? null : res.json()
  }
  return {
    get: async (path) => json('GET', path, await page.request.get(url + path)),
    post: async (path, data) =>
      json('POST', path, await page.request.post(url + path, { data, headers: await csrf() })),
    patch: async (path, data) =>
      json('PATCH', path, await page.request.patch(url + path, { data, headers: await csrf() })),
    /** Solo el código de estado: para comprobar lo que la API rechaza. */
    status: async (method, path, data) =>
      (await page.request.fetch(url + path, { method, data, headers: await csrf() })).status(),
  }
}

/** Abre Chromium con la web de `cfg.url` y entra con el usuario de la configuración. */
export async function openBrowser(cfg) {
  const require = createRequire(join(process.cwd(), 'web', 'package.json'))
  const { chromium } = require('playwright')
  // SKYNET_ACCEPT_CHROMIUM: un Chromium ya instalado, si el de Playwright no está descargado.
  const executablePath = process.env.SKYNET_ACCEPT_CHROMIUM || undefined
  const browser = await chromium.launch({ executablePath })
  try {
    const page = await (
      await browser.newContext({ viewport: { width: 1480, height: 920 } })
    ).newPage()
    page.setDefaultTimeout(15_000)
    await page.goto(cfg.url + '/')
    // Sale el login o, con sesión, la web.
    await page.getByLabel('Contraseña').or(page.locator('.topbar')).first().waitFor()
    if (await page.getByLabel('Contraseña').isVisible()) {
      await page.getByLabel('Usuario').fill(cfg.user)
      await page.getByLabel('Contraseña').fill(cfg.password)
      await page.getByRole('button', { name: 'Entrar' }).click()
      await page.getByLabel('Contraseña').waitFor({ state: 'detached' })
    }
    return { browser, page }
  } catch (e) {
    await browser.close()
    throw e
  }
}

async function main() {
  let browser
  let cfg
  let deps = {}
  const run = await runAcceptance({
    fase: FASE,
    manual: MANUAL,
    secrets: [process.env.SKYNET_ACCEPT_PASSWORD, process.env.SKYNET_ADMIN_PASSWORD],
    async prepare() {
      cfg = config()
      const out = join(cfg.out, FASE)
      mkdirSync(out, { recursive: true })
      const opened = await openBrowser(cfg)
      browser = opened.browser
      const page = opened.page
      deps = { page, out, api: browserApi(page, cfg.url) }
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

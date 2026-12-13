#!/usr/bin/env node
// Aceptación de CV-F (Antigravity en el chat con Skyny) contra un despliegue: docs/tests/probar-cv-f.md.
//
//   SKYNET_ACCEPT_URL=http://localhost:4173 SKYNET_ACCEPT_PASSWORD=… node scripts/acceptance/cv-f.mjs
//
// Los mismos escenarios que CV-E, con Antigravity: lo contesta un turno de agy, el siguiente sigue
// su conversación y volver a Claude empieza una sesión nueva. Con un agy o un Claude Code de
// verdad las preguntas cuestan cuota, y solo se hacen con SKYNET_ACCEPT_PAID=1. Archiva la
// conversación al terminar, también si algo falla.
import { join } from 'node:path'
import { config, finish, runAcceptance } from './lib.mjs'
import { browserApi, openBrowser } from './cv-a.mjs'
import { cleanupAll, prepare as prepareFor, scenarios as scenariosFor } from './cv-e.mjs'

export const FASE = 'cv-f'

/** El proveedor que se prueba: Antigravity, que Skyny nombra «Antigravity CLI». */
export const AGY = {
  id: 'antigravity',
  name: 'Antigravity CLI',
  feature: 'skyny-chat-antigravity',
  title: '[aceptación CV-F] Antigravity en el chat',
}

export const MANUAL = [
  'Con agy de verdad: la respuesta consulta Skynet por el MCP de la carpeta (.agents/mcp_config.json) y cita ejecuciones reales',
  'Con agy de verdad: pedirle «crea un fichero hola.txt» no deja el fichero fuera del sandbox de agy',
  'Con agy de verdad y sin sesión iniciada en la máquina del runner: el turno falla con «No he podido contestar» en vez de quedarse esperando el login',
  'Cuota de Antigravity agotada: escribir con Antigravity da en el acto «Antigravity CLI está en pausa hasta …»',
]

export const prepare = (cfg, deps) => prepareFor(cfg, { ...deps, who: AGY })
export const scenarios = (deps) => scenariosFor({ ...deps, who: AGY })
export { cleanupAll }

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

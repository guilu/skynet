// Pruebas de lib.mjs: node --test scripts/acceptance/
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Blocked, Skip, check, config, redact, runAcceptance } from './lib.mjs'

const ok = (id) => ({ id, descripcion: id, run: async () => ({ id }) })
const ko = (id, message = 'mal') => ({
  id,
  descripcion: id,
  run: async () => check(false, message),
})

test('éxito: todo pasa, limpia y sale con 0', async () => {
  let cleaned = false
  const { result, code } = await runAcceptance({
    fase: 'x',
    prepare: async () => ({ visual: [{ captura: 'a.png' }] }),
    scenarios: [ok('a'), ok('b')],
    cleanup: async () => {
      cleaned = true
      return { borrado: 1 }
    },
  })
  assert.equal(code, 0)
  assert.equal(result.ok, true)
  assert.deepEqual(
    result.escenarios.map((s) => s.estado),
    ['pasa', 'pasa'],
  )
  assert.deepEqual(result.limpieza, { ok: true, borrado: 1 })
  assert.deepEqual(result.revisionVisual, [{ captura: 'a.png' }])
  assert.equal(cleaned, true)
})

test('fallo: un escenario falla, los demás siguen, limpia y sale con 1', async () => {
  let cleaned = false
  const { result, code } = await runAcceptance({
    fase: 'x',
    scenarios: [ko('a', 'no cuadra'), ok('b')],
    cleanup: async () => {
      cleaned = true
    },
  })
  assert.equal(code, 1)
  assert.equal(result.ok, false)
  assert.deepEqual(
    result.escenarios.map((s) => [s.estado, s.detalle]),
    [
      ['falla', 'no cuadra'],
      ['pasa', undefined],
    ],
  )
  assert.equal(cleaned, true)
})

test('limpieza: se hace aunque la preparación reviente, y si falla la limpieza sale con 1', async () => {
  let cleaned = 0
  const crash = await runAcceptance({
    fase: 'x',
    prepare: async () => {
      throw new Error('sin red')
    },
    scenarios: [ok('a')],
    cleanup: async () => {
      cleaned++
    },
  })
  assert.equal(crash.code, 1)
  assert.equal(crash.result.error, 'sin red')
  assert.equal(cleaned, 1)

  const dirty = await runAcceptance({
    fase: 'x',
    scenarios: [ok('a')],
    cleanup: async () => {
      throw new Error('no se pudo archivar')
    },
  })
  assert.equal(dirty.code, 1)
  assert.deepEqual(dirty.result.limpieza, {
    ok: false,
    detalle: 'no se pudo archivar',
  })
})

test('bloqueado: sin permiso para pagar no ejecuta nada, limpia y sale con 2', async () => {
  let ran = false
  let cleaned = false
  const { result, code } = await runAcceptance({
    fase: 'x',
    prepare: async () => {
      throw new Blocked('haría falta pagar')
    },
    scenarios: [{ id: 'a', run: async () => (ran = true) }],
    cleanup: async () => {
      cleaned = true
    },
  })
  assert.equal(code, 2)
  assert.equal(result.bloqueado, 'haría falta pagar')
  assert.equal(ran, false)
  assert.equal(cleaned, true)
})

test('omitido: un escenario que no aplica no cuenta como fallo', async () => {
  const { result, code } = await runAcceptance({
    fase: 'x',
    scenarios: [
      {
        id: 'a',
        run: async () => {
          throw new Skip('no hay respuestas largas')
        },
      },
    ],
  })
  assert.equal(code, 0)
  assert.equal(result.escenarios[0].estado, 'omitido')
})

test('no saca secretos en el JSON', async () => {
  const { result } = await runAcceptance({
    fase: 'x',
    secrets: ['s3cr3t-pass'],
    scenarios: [ko('a', 'login con s3cr3t-pass y SESSION=abc123 falló')],
  })
  const text = JSON.stringify(result)
  assert.ok(!text.includes('s3cr3t-pass'))
  assert.ok(!text.includes('abc123'))
  assert.equal(redact('XSRF-TOKEN=zzz; x', []), 'XSRF-TOKEN=***; x')
})

test('config: sin URL o contraseña bloquea; el pago solo con SKYNET_ACCEPT_PAID=1', () => {
  assert.throws(() => config({}), Blocked)
  assert.throws(() => config({ SKYNET_ACCEPT_URL: 'http://x' }), Blocked)
  const cfg = config({
    SKYNET_ACCEPT_URL: 'http://x/',
    SKYNET_ACCEPT_PASSWORD: 'p',
  })
  assert.equal(cfg.url, 'http://x')
  assert.equal(cfg.paid, false)
  assert.equal(
    config({
      SKYNET_ACCEPT_URL: 'u',
      SKYNET_ACCEPT_PASSWORD: 'p',
      SKYNET_ACCEPT_PAID: '1',
    }).paid,
    true,
  )
})

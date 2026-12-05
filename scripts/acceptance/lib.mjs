// Piezas comunes de los drivers de aceptación (scripts/acceptance/<fase>.mjs).
//
// Un driver comprueba contra un despliegue de verdad lo que la guía docs/tests/probar-<fase>.md
// pide a mano y se puede automatizar. Devuelve un JSON sin secretos por la salida estándar y
// termina con 0 si todo pasa, 1 si algo falla y 2 si no se pudo ni empezar (configuración, o una
// acción de pago sin autorizar). Los datos que crea se limpian siempre, también si algo falla.

/** Un escenario que no se ejecuta, con el motivo (p. ej. falta autorización para pagar). */
export class Skip extends Error {}

/** Algo impide empezar: falta configuración, o haría falta pagar sin permiso. */
export class Blocked extends Error {}

/** Falla el escenario si la condición no se cumple. */
export function check(condition, message) {
  if (!condition) throw new Error(message)
}

/** Quita de un texto los valores secretos (contraseñas, tokens, cookies). */
export function redact(text, secrets) {
  let out = String(text)
  for (const secret of secrets) {
    if (secret && secret.length >= 4) out = out.split(secret).join('***')
  }
  return out.replace(/(SESSION|XSRF-TOKEN)=[^;\s"]+/g, '$1=***')
}

/**
 * Ejecuta una aceptación: `prepare` crea lo que hace falta, cada escenario comprueba una cosa y
 * `cleanup` borra lo creado, pase lo que pase. Un escenario que falla no para los demás.
 * `scenarios` es una lista o una función que la da a partir de lo preparado.
 *
 * @returns {{ result: object, code: number }}
 */
export async function runAcceptance({
  fase,
  prepare = async () => ({}),
  scenarios,
  cleanup = async () => {},
  manual = [],
  secrets = [],
  now = () => new Date(),
}) {
  const started = now()
  const result = {
    fase,
    ok: false,
    inicio: started.toISOString(),
    escenarios: [],
    limpieza: { ok: false },
    revisionVisual: [],
    pendienteManual: manual,
  }
  let ctx = {}
  let blocked = null
  try {
    try {
      ctx = (await prepare()) ?? {}
    } catch (e) {
      if (e instanceof Blocked) blocked = e
      else throw e
    }
    if (blocked) {
      result.bloqueado = redact(blocked.message, secrets)
    } else {
      const list = typeof scenarios === 'function' ? scenarios(ctx) : scenarios
      for (const scenario of list) {
        const entry = { id: scenario.id, descripcion: scenario.descripcion }
        try {
          const evidence = await scenario.run(ctx)
          entry.estado = 'pasa'
          if (evidence !== undefined) entry.evidencia = evidence
        } catch (e) {
          entry.estado = e instanceof Skip ? 'omitido' : 'falla'
          entry.detalle = redact(e?.message ?? e, secrets)
        }
        result.escenarios.push(entry)
      }
    }
  } catch (e) {
    result.error = redact(e?.message ?? e, secrets)
  } finally {
    try {
      const done = await cleanup(ctx)
      result.limpieza = { ok: true, ...(done ?? {}) }
    } catch (e) {
      result.limpieza = {
        ok: false,
        detalle: redact(e?.message ?? e, secrets),
      }
    }
  }
  result.revisionVisual = ctx.visual ?? []
  result.fin = now().toISOString()
  const failed = result.escenarios.some((s) => s.estado === 'falla')
  result.ok = !blocked && !result.error && !failed && result.limpieza.ok
  const code = blocked ? 2 : result.ok ? 0 : 1
  return { result: JSON.parse(redact(JSON.stringify(result), secrets)), code }
}

/** Lee la configuración del entorno; sin URL o credenciales, bloquea. */
export function config(env = process.env) {
  const url = (env.SKYNET_ACCEPT_URL ?? '').replace(/\/$/, '')
  const user = env.SKYNET_ACCEPT_USER ?? env.SKYNET_ADMIN_USER ?? 'admin'
  const password = env.SKYNET_ACCEPT_PASSWORD ?? env.SKYNET_ADMIN_PASSWORD ?? ''
  if (!url)
    throw new Blocked('Falta SKYNET_ACCEPT_URL (la web desplegada, p. ej. http://localhost:4173)')
  if (!password) throw new Blocked('Falta SKYNET_ACCEPT_PASSWORD (o SKYNET_ADMIN_PASSWORD)')
  return {
    url,
    user,
    password,
    paid: env.SKYNET_ACCEPT_PAID === '1',
    out: env.SKYNET_ACCEPT_OUT ?? 'build/acceptance',
  }
}

/** Espera a que `probe` devuelva algo que no sea null, o falla al acabar el tiempo. */
export async function waitFor(
  probe,
  { timeoutMs = 60_000, everyMs = 1000, what = 'la condición' } = {},
) {
  const until = Date.now() + timeoutMs
  for (;;) {
    const value = await probe()
    if (value != null && value !== false) return value
    if (Date.now() > until) throw new Error(`No llegó ${what} en ${Math.round(timeoutMs / 1000)} s`)
    await new Promise((r) => setTimeout(r, everyMs))
  }
}

/** Saca el resultado como JSON y termina con su código. */
export function finish({ result, code }) {
  process.stdout.write(JSON.stringify(result, null, 2) + '\n')
  process.exitCode = code
}

// Los comandos rápidos del Skyny flotante: una línea junto a él donde escribes «estado», «ir a
// workflows», «aprobaciones»… Según escribes sugiere órdenes; lo que no entiende se lo pregunta al
// chat de Skyny. Aquí solo está qué órdenes hay y cuáles casan con lo escrito.
import { NAV } from '../shell/nav'

export type SkynyAction =
  | { kind: 'go'; to: string }
  | { kind: 'status' }
  | { kind: 'approve' }
  | { kind: 'hide' }
  | { kind: 'ask'; text: string }

export interface SkynyCommand {
  /** Lo que se escribe: «ir a workflows». */
  text: string
  /** Lo que hace, en una línea. */
  hint: string
  action: SkynyAction
}

export interface CommandContext {
  /** Las ejecuciones en marcha: «ir a DEMO-9». */
  runs: { id: string; key: string }[]
  /** La que sigue Skyny, para contar «estado». */
  focus: string | null
  pendingApprovals: number
}

/** Como mucho tantas sugerencias (más la de preguntar al chat). */
export const MAX_SUGGESTIONS = 5

/** Otros nombres de algunas páginas. */
const ALIASES: { name: string; to: string }[] = [
  { name: 'ejecuciones', to: '/runs' },
  { name: 'uso', to: '/usage' },
  { name: 'cuota', to: '/usage' },
  { name: 'memoria', to: '/approvals' },
]

/** En minúsculas y sin tildes, para comparar lo escrito. */
export const fold = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()

/** Todas las órdenes que entiende ahora mismo, en el orden en que las sugiere sin escribir nada. */
export function skynyCommands(ctx: CommandContext): SkynyCommand[] {
  const pages = [...NAV.map((n) => ({ name: n.label.toLowerCase(), to: n.to })), ...ALIASES].map(
    ({ name, to }) => ({
      text: `ir a ${name}`,
      hint: `Abre ${name}`,
      action: { kind: 'go', to } as const,
    }),
  )
  return [
    {
      text: 'estado',
      hint: ctx.focus ? `Por dónde va ${ctx.focus}` : 'Cómo va todo',
      action: { kind: 'status' },
    },
    {
      text: 'aprobaciones',
      hint:
        ctx.pendingApprovals > 0
          ? `Abre el panel para aprobar (${ctx.pendingApprovals === 1 ? 'espera 1' : `esperan ${ctx.pendingApprovals}`})`
          : 'Abre las aprobaciones',
      action: ctx.pendingApprovals > 0 ? { kind: 'approve' } : { kind: 'go', to: '/approvals' },
    },
    ...ctx.runs.map((r) => ({
      text: `ir a ${r.key}`,
      hint: `Abre la ejecución de ${r.key}`,
      action: { kind: 'go', to: `/runs/${r.id}` } as const,
    })),
    { text: 'esconder', hint: 'Se va volando (o pulsa S)', action: { kind: 'hide' } },
    ...pages,
  ]
}

/**
 * Las órdenes que casan con lo escrito: primero las que empiezan igual y luego las que tienen todas
 * las palabras; sin nada escrito, las primeras. Con algo escrito, la última es preguntárselo al chat.
 */
export function suggestCommands(input: string, ctx: CommandContext): SkynyCommand[] {
  const all = skynyCommands(ctx)
  const q = fold(input)
  if (!q) return all.slice(0, MAX_SUGGESTIONS)
  const words = q.split(' ')
  const starts = all.filter((c) => fold(c.text).startsWith(q))
  const contains = all.filter(
    (c) => !starts.includes(c) && words.every((w) => fold(c.text).includes(w)),
  )
  const seen = new Set<string>()
  const found = [...starts, ...contains]
    .filter((c) => {
      // «ir a memoria» y «ir a aprobaciones» llevan al mismo sitio: solo una.
      const key = c.action.kind === 'go' ? c.action.to : c.text
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .slice(0, MAX_SUGGESTIONS)
  return [
    ...found,
    {
      text: input.trim(),
      hint: 'Preguntárselo al chat de Skyny',
      action: { kind: 'ask', text: input.trim() },
    },
  ]
}

import type { ChatProvider, UsageWindows } from '../../api'
import { formatPercent, formatReset } from '../usage/quotaFormat'

/** Lo que gasta un proveedor en cada ventana: el runner que más lleva, de los que se saben. */
export function quotaLine(windows: UsageWindows | undefined, provider: string): string | null {
  const used: Record<string, number> = {}
  for (const runner of windows?.runners ?? []) {
    for (const w of runner.windows) {
      if (w.provider !== provider || w.stale) continue
      used[w.window] = Math.max(used[w.window] ?? 0, w.usedFraction)
    }
  }
  const parts = [
    used.five_hour != null && `5 h ${formatPercent(used.five_hour)}`,
    used.seven_day != null && `semana ${formatPercent(used.seven_day)}`,
  ].filter(Boolean)
  return parts.length > 0 ? parts.join(' · ') : null
}

/** Por qué no se puede elegir un proveedor ahora, o null si se puede. */
export function unavailable(p: ChatProvider, now: number): string | null {
  if (p.pause) {
    const window = p.pause.window === 'seven_day' ? 'semana' : 'ventana de 5 h'
    if (!p.pause.resetsAt) return `En pausa: cuota agotada (${window})`
    // «a las 16:40 (en 4 h)» → «las 16:40»; «el jue 22, 09:00» se queda.
    const until = formatReset(p.pause.resetsAt, now)
      .replace(/ \(en .*\)$/, '')
      .replace(/^a /, '')
    return `En pausa hasta ${until} (${window})`
  }
  return p.available ? null : 'Sin runner del chat en línea'
}

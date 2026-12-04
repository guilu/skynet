// El color de Skyny en reposo, a elegir en Ajustes › Companion: uno de los tonos de sus estados
// (siguen al tema claro u oscuro) o uno propio. Vacío, el de siempre (`--skyny-3d-calm`).

export interface CalmColor {
  value: string
  label: string
  /** El token del tema que da el color. */
  token: string
}

export const CALM_COLORS: CalmColor[] = [
  { value: '', label: 'Azul', token: '--skyny-3d-calm' },
  { value: 'lila', label: 'Lila', token: '--skyny-3d-thinking' },
  { value: 'menta', label: 'Menta', token: '--skyny-3d-success' },
  { value: 'turquesa', label: 'Turquesa', token: '--skyny-3d-routing' },
  { value: 'melocoton', label: 'Melocotón', token: '--skyny-3d-running' },
  { value: 'amarillo', label: 'Amarillo', token: '--skyny-3d-waiting' },
  { value: 'rosa', label: 'Rosa', token: '--skyny-3d-guardrail' },
  { value: 'gris', label: 'Gris', token: '--skyny-3d-sleeping' },
]

/** Un color propio elegido con el selector del navegador. */
export const isCustomCalm = (value: string) => /^#[0-9a-f]{6}$/i.test(value)

/**
 * El token de la preferencia (`--skyny-3d-…`), o null si es un color propio o no se conoce (en
 * ese caso, sin token, vale el de siempre).
 */
export function calmToken(value: string): string | null {
  if (isCustomCalm(value)) return null
  return CALM_COLORS.find((c) => c.value === value)?.token ?? CALM_COLORS[0].token
}

/** Lo que va en CSS para pintar la muestra: el token o el color propio. */
export const calmCss = (value: string) => (isCustomCalm(value) ? value : `var(${calmToken(value)})`)

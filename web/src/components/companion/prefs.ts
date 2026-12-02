import { useSyncExternalStore } from 'react'

/** Preferencias del companion en este navegador. */
export interface CompanionPrefs {
  /** La mascota en la barra superior. */
  mascot: boolean
  /** Los avisos flotantes; la campana guarda los avisos igualmente. */
  toasts: boolean
  /** Avisos del navegador con la pestaña oculta (hay que dar permiso). */
  browser: boolean
  /** Accesorios de temporada (Halloween, Navidad, verano). */
  seasonal: boolean
  /** Gorro de Skyny 3D ('' = ninguno; si no hay, el de temporada). */
  hat: string
  /** Complemento de cara de Skyny 3D ('' = ninguno). */
  face: string
  /** Complemento de espalda de Skyny 3D ('' = ninguno). */
  back: string
  /** Color de Skyny en reposo: un tono de `CALM_COLORS`, uno propio (#rrggbb) o '' (el de siempre). */
  calm: string
  /** Skyny 3D flotando por encima de la web. */
  floating: boolean
  /** Sonidos de Skyny 3D (al tocarlo, al entrar y salir, en los pulsos y en el scouter). */
  sound: boolean
  /** Dónde lo dejaste, en fracciones del sitio libre de la pantalla (1, 1: abajo a la derecha). */
  floatAt: { x: number; y: number }
  /** Hasta cuándo (ms) no salen avisos flotantes ni del navegador; null si no está silenciado. */
  mutedUntil: number | null
}

const KEY = 'skynet.companion'
export const DEFAULT_PREFS: CompanionPrefs = {
  mascot: true,
  toasts: true,
  browser: false,
  seasonal: true,
  hat: '',
  face: '',
  back: '',
  calm: '',
  floating: true,
  sound: true,
  floatAt: { x: 1, y: 1 },
  mutedUntil: null,
}
/** «Silenciar 1 h». */
export const MUTE_MS = 60 * 60 * 1000

const listeners = new Set<() => void>()
let cached: CompanionPrefs | null = null

function read(): CompanionPrefs {
  if (cached) return cached
  try {
    const raw = localStorage.getItem(KEY)
    cached = { ...DEFAULT_PREFS, ...(raw ? (JSON.parse(raw) as Partial<CompanionPrefs>) : {}) }
  } catch {
    cached = DEFAULT_PREFS
  }
  return cached
}

/** Las preferencias de ahora, fuera de React (Skyny 3D lee el color en reposo). */
export const companionPrefs = () => read()

/**
 * El color en reposo va también como `data-skyny-calm` en `<html>`: Skyny 3D lo vigila (como el
 * tema) para volver a leer sus colores.
 */
function markCalm(calm: string) {
  if (typeof document === 'undefined') return
  document.documentElement.setAttribute('data-skyny-calm', calm || 'azul')
}

export function setCompanionPrefs(patch: Partial<CompanionPrefs>) {
  cached = { ...read(), ...patch }
  if (patch.calm !== undefined) markCalm(cached.calm)
  try {
    localStorage.setItem(KEY, JSON.stringify(cached))
  } catch {
    // Sin almacenamiento: la preferencia dura lo que la pestaña.
  }
  listeners.forEach((l) => l())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useCompanionPrefs(): CompanionPrefs {
  return useSyncExternalStore(subscribe, read, () => DEFAULT_PREFS)
}

/** Solo para las pruebas: vuelve a leer del almacenamiento. */
export function resetCompanionPrefsCache() {
  cached = null
}

import { useSyncExternalStore } from 'react'
import type { MicroType } from './three/Skyny3D'

/** Cuánto se queda un texto en el scouter antes de volver al nombre del estado. */
export const SCOUTER_MS = 8_000

let text = ''
let timer: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()

let microState: { type: MicroType; key: number } | null = null
const microListeners = new Set<() => void>()

function set(next: string) {
  text = next
  listeners.forEach((l) => l())
}

/** Dispara una microexpresión en el Skyny flotante desde cualquier punto de la web. */
export function triggerMicro(type: MicroType) {
  microState = { type, key: (microState?.key ?? 0) + 1 }
  microListeners.forEach((l) => l())
}

/**
 * Lo que dice Skyny (las frases al tocarlo, las reacciones a lo que haces) también sale en el
 * cristal del scouter del Skyny flotante, si lo lleva puesto. Pasado `ms`, vuelve al estado.
 */
export function sayOnScouter(next: string, ms: number = SCOUTER_MS, micro?: MicroType) {
  clearTimeout(timer)
  set(next.trim())
  timer = setTimeout(() => set(''), ms)
  if (micro) triggerMicro(micro)
}

/** Borra el texto del scouter ya (vuelve al nombre del estado). */
export function clearScouter() {
  clearTimeout(timer)
  set('')
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** El texto que tiene que enseñar el scouter ahora; vacío, el nombre del estado. */
export function useScouterText(): string {
  return useSyncExternalStore(subscribe, () => text)
}

function subscribeMicro(listener: () => void) {
  microListeners.add(listener)
  return () => {
    microListeners.delete(listener)
  }
}

/** Última microexpresión disparada desde fuera para el Skyny flotante. */
export function useSkynyMicro(): { type: MicroType; key: number } | null {
  return useSyncExternalStore(subscribeMicro, () => microState)
}

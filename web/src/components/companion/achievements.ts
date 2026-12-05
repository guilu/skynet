// Logros de Skyny: cuando una ejecución termina bien y es la número 100, completa una racha sin
// fallos o es la primera del día, Skyny lo celebra en su pantalla (y, con los grandes, confeti a
// pantalla completa). La racha y lo de hoy se cuentan en este navegador (localStorage); el número
// total de ejecuciones terminadas lo da la API.
import { useEffect, useRef, useState } from 'react'
import { api } from '../../api'
import { dayOf } from './daySummary'
import type { Notice } from './notices'
import { sayOnScouter } from './scouter'

const KEY = 'skynet.skyny.tally'
/** Las ejecuciones terminadas que se celebran; desde 1000, cada mil. */
const MILESTONES = [10, 25, 50, 100, 250, 500]
/** Las rachas sin fallos que se celebran. */
const STREAKS = [5, 10, 25, 50, 100]
/** Lo que espera tras «¡DEMO-9 listo!» para contar el logro (que se lea lo primero). */
export const ACHIEVEMENT_DELAY_MS = 4_000
/** Lo que dura el confeti de un logro grande. */
export const CONFETTI_MS = 2_400

/** Lo que lleva este navegador: la racha de terminadas sin fallos y las de hoy. */
export interface Tally {
  streak: number
  day: string
  today: number
}

export interface Achievement {
  text: string
  /** Los grandes (número redondo, racha) llevan confeti a pantalla completa. */
  big: boolean
}

export const isMilestone = (n: number) => MILESTONES.includes(n) || (n >= 1000 && n % 1000 === 0)

/** La cuenta tras una ejecución que termina bien o falla. */
export function nextTally(t: Tally, kind: 'success' | 'error', day: string): Tally {
  const today = t.day === day ? t.today : 0
  return kind === 'success'
    ? { streak: t.streak + 1, day, today: today + 1 }
    : { streak: 0, day, today }
}

/** El logro de una ejecución que acaba de terminar bien, el más gordo; null si no hay. */
export function achievementFor(tally: Tally, total: number | null): Achievement | null {
  if (total != null && isMilestone(total))
    return { text: `¡${total.toLocaleString('es-ES')} ejecuciones terminadas!`, big: true }
  if (STREAKS.includes(tally.streak))
    return { text: `¡Racha de ${tally.streak} sin fallos!`, big: true }
  if (tally.today === 1) return { text: '¡La primera del día!', big: false }
  return null
}

/** Si el aviso es de una ejecución que termina bien o mal (no un aprendizaje, por ejemplo). */
export function runOutcome(n: Notice): 'success' | 'error' | null {
  if (!n.runId || !n.href.startsWith('/runs/')) return null
  return n.kind === 'success' || n.kind === 'error' ? n.kind : null
}

function readTally(): Tally {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Tally> | null
    if (raw && typeof raw.streak === 'number' && typeof raw.today === 'number')
      return { streak: raw.streak, today: raw.today, day: String(raw.day ?? '') }
  } catch {
    // Sin almacenamiento o con algo raro guardado: se empieza de cero.
  }
  return { streak: 0, day: '', today: 0 }
}

function writeTally(t: Tally) {
  try {
    localStorage.setItem(KEY, JSON.stringify(t))
  } catch {
    // Sin almacenamiento: la racha dura lo que la pestaña.
  }
}

/**
 * Sigue los avisos nuevos (no los que ya había al cargar): lleva la cuenta y, si una ejecución que
 * termina bien es un logro, lo dice en la pantalla de Skyny. Devuelve una clave que cambia cada vez
 * que toca confeti (0 si nunca), para pintarlo un rato.
 */
export function useAchievements(notices: Notice[], enabled: boolean): number {
  const [confetti, setConfetti] = useState(0)
  const seen = useRef<string | null | undefined>(undefined)
  const live = useRef({ newest: notices[0] as Notice | undefined, enabled })
  useEffect(() => {
    live.current = { newest: notices[0], enabled }
  })
  // Los logros que esperan a que se lea «¡DEMO-9 listo!»: se quitan solo al desmontar.
  const timers = useRef(new Set<number>())
  useEffect(() => {
    const pending = timers.current
    return () => {
      for (const t of pending) window.clearTimeout(t)
      pending.clear()
    }
  }, [])
  const newestId = notices[0]?.id ?? null
  useEffect(() => {
    // Lo que ya había al cargar no cuenta.
    if (seen.current === undefined) {
      seen.current = newestId
      return
    }
    const newest = live.current.newest
    if (!newest || newestId === seen.current) return
    seen.current = newestId
    const kind = runOutcome(newest)
    if (!kind) return
    const tally = nextTally(readTally(), kind, dayOf(new Date()))
    writeTally(tally)
    if (kind !== 'success') return
    void api
      .listRuns({ status: ['SUCCEEDED'], size: 1 })
      .then((page) => page.total)
      .catch(() => null)
      .then((total) => {
        const got = achievementFor(tally, total)
        if (!got || !live.current.enabled) return
        const timer = window.setTimeout(() => {
          timers.current.delete(timer)
          sayOnScouter(got.text, undefined, 'celebrate')
          if (got.big) setConfetti((n) => n + 1)
        }, ACHIEVEMENT_DELAY_MS)
        timers.current.add(timer)
      })
  }, [newestId])
  return confetti
}

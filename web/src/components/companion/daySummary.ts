// El resumen del día: la primera vez que Skyny flotante sale cada día, saluda y cuenta en su
// pantalla cómo han ido las últimas 24 horas y lo que hay ahora (lo que te espera y lo que está en
// marcha). Una vez al día y por navegador: se recuerda en localStorage.
import { useQuery } from '@tanstack/react-query'
import { useCallback, useState } from 'react'
import { api, type RunMetrics } from '../../api'
import { formatCost } from '../../format'

const KEY = 'skynet.skyny.day'

/** El día de hoy en la hora local: «2026-12-04». */
export const dayOf = (at: Date) =>
  `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`

/** El saludo según la hora: buenos días hasta las 14, buenas tardes hasta las 21, si no, noches. */
export function greeting(hour: number): string {
  if (hour >= 6 && hour < 14) return '¡Buenos días!'
  if (hour >= 14 && hour < 21) return '¡Buenas tardes!'
  return '¡Buenas noches!'
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/**
 * Lo que dice: «¡Buenos días! En 24 h: 5 terminadas, 1 fallida, 0,84 US$. Te esperan 2, 1 en
 * marcha». Sin nada que contar, «Todo tranquilo».
 */
export function daySummaryLine({
  hour,
  metrics,
  pending,
  active,
}: {
  hour: number
  metrics: Pick<RunMetrics, 'succeeded' | 'failed' | 'costUsd'> | null
  pending: number
  active: number
}): string {
  const day: string[] = []
  if (metrics?.succeeded) day.push(plural(metrics.succeeded, 'terminada', 'terminadas'))
  if (metrics?.failed) day.push(plural(metrics.failed, 'fallida', 'fallidas'))
  if (day.length > 0 && metrics?.costUsd) day.push(formatCost(metrics.costUsd))
  const now: string[] = []
  if (pending) now.push(pending === 1 ? 'te espera 1' : `te esperan ${pending}`)
  if (active) now.push(`${active} en marcha`)
  const parts = [
    day.length > 0 && `En 24 h: ${day.join(', ')}.`,
    now.length > 0 && `${now.join(', ').replace(/^t/, 'T')}.`,
  ].filter(Boolean)
  return `${greeting(hour)} ${parts.length > 0 ? parts.join(' ') : 'Todo tranquilo.'}`
}

function readDay(): string | null {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null
  }
}

function writeDay(day: string) {
  try {
    localStorage.setItem(KEY, day)
  } catch {
    // Sin almacenamiento (modo privado): lo cuenta otra vez la próxima vez que cargue.
  }
}

/**
 * El resumen de hoy si aún no lo ha dicho: la línea cuando están los datos (o null mientras no) y
 * `done`, para marcarlo como dicho. Solo pide las métricas si le toca decirlo.
 */
export function useDaySummary(enabled: boolean, pending: number, active: number) {
  const [{ today, hour }] = useState(() => {
    const at = new Date()
    return { today: dayOf(at), hour: at.getHours() }
  })
  const [said, setSaid] = useState(() => readDay() === today)
  const due = enabled && !said
  const metrics = useQuery({
    queryKey: ['dashboard', 'metrics', '24h'],
    queryFn: () =>
      api.dashboardMetrics('24h', Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'),
    enabled: due,
    staleTime: 60_000,
  })
  const ready = due && (metrics.isSuccess || metrics.isError)
  const done = useCallback(() => {
    writeDay(today)
    setSaid(true)
  }, [today])
  return {
    line: ready
      ? daySummaryLine({
          hour,
          metrics: metrics.data ?? null,
          pending,
          active,
        })
      : null,
    done,
  }
}

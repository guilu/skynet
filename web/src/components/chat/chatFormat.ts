import type { ChatMessage, StageRun } from '../../api'
import { formatClock, type StatusTone } from '../../format'

/**
 * Un intercambio de la conversación (CV-A): la pregunta de la persona y lo que Skyny contestó. Sin
 * pregunta solo si la conversación empieza con un mensaje de Skyny.
 */
export interface ChatTurn {
  id: string
  question: ChatMessage | null
  answers: ChatMessage[]
}

/** Agrupa los mensajes en intercambios: cada pregunta abre uno nuevo. */
export function splitTurns(messages: ChatMessage[]): ChatTurn[] {
  const turns: ChatTurn[] = []
  for (const m of messages) {
    if (m.author === 'USER' || turns.length === 0) {
      turns.push({
        id: m.id,
        question: m.author === 'USER' ? m : null,
        answers: m.author === 'USER' ? [] : [m],
      })
    } else {
      turns[turns.length - 1].answers.push(m)
    }
  }
  return turns
}

/** Cuántas líneas tiene un texto, sin contar las vacías. */
export function countLines(text: string): number {
  return text.split('\n').filter((line) => line.trim() !== '').length
}

/** Una respuesta que se corta con «Ver todo»: muchas líneas o mucho texto. */
export const LONG_LINES = 14
export const LONG_CHARS = 1400

export function isLong(text: string): boolean {
  return countLines(text) > LONG_LINES || text.length > LONG_CHARS
}

/** La primera línea con texto de una respuesta, sin marcas de markdown: lo que se ve plegada. */
export function firstLine(text: string): string {
  const line = text.split('\n').find((l) => l.trim() !== '') ?? ''
  return line
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*(#{1,6}\s+|[-*+]\s+|\d+[.)]\s+|>\s*)/, '')
    .replace(/[*_`~]/g, '')
    .replace(/\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Las palabras de estado que Skyny escribe en negrita o como código («**falló**», «`FAILED`») y
 * se pintan como píldora de estado. Solo palabras sueltas: una frase en negrita se queda en negrita.
 */
const STATUS_WORDS: Record<string, StatusTone> = {
  falló: 'bad',
  fallida: 'bad',
  fallido: 'bad',
  fallidas: 'bad',
  fallidos: 'bad',
  error: 'bad',
  failed: 'bad',
  hecho: 'ok',
  hecha: 'ok',
  terminada: 'ok',
  terminado: 'ok',
  completada: 'ok',
  completado: 'ok',
  completed: 'ok',
  succeeded: 'ok',
  'en marcha': 'active',
  'en curso': 'active',
  running: 'active',
  esperando: 'warn',
  pendiente: 'warn',
  waiting_for_approval: 'warn',
  waiting_for_input: 'warn',
  cancelada: 'neutral',
  cancelado: 'neutral',
  cancelled: 'neutral',
  omitida: 'neutral',
  skipped: 'neutral',
}

export function statusWordTone(text: string): StatusTone | null {
  return STATUS_WORDS[text.trim().toLowerCase()] ?? null
}

/** Las ejecuciones que enlaza una respuesta de Skyny (`/runs/<id>`), sin repetir y como mucho 2. */
export function linkedRuns(text: string): string[] {
  const ids = [...text.matchAll(/\]\(\/runs\/([0-9a-f-]{36})(?:[?#][^)]*)?\)/gi)].map((m) =>
    m[1].toLowerCase(),
  )
  return [...new Set(ids)].slice(0, 2)
}

/**
 * Los tramos de la ficha: una fase por grupo y, en una fase `parallel`, uno por cada fase hija. Las
 * hijas no salen sueltas.
 */
export function runSegments(stages: StageRun[]): { key: string; parts: StageRun[] }[] {
  const children = new Set(stages.flatMap((s) => s.children))
  const byKey = new Map(stages.map((s) => [s.stageKey, s]))
  return stages
    .filter((s) => !children.has(s.stageKey))
    .map((s) => ({
      key: s.stageKey,
      parts:
        s.children.length > 0
          ? s.children.map((k) => byKey.get(k)).filter((c): c is StageRun => c != null)
          : [s],
    }))
}

/** «hoy, 14:05», «ayer, 23:42» o «3 dic, 9:10», en la hora del navegador. */
export function when(iso: string, now = new Date()): string {
  const d = new Date(iso)
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const diff = Math.round((day(now) - day(d)) / 86_400_000)
  const label =
    diff === 0
      ? 'hoy'
      : diff === 1
        ? 'ayer'
        : d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }).replace('.', '')
  return `${label}, ${formatClock(iso)}`
}

/** El primer bloque de una respuesta (hasta la primera línea en blanco) y lo demás. */
export function splitLead(text: string): [string, string] {
  const trimmed = text.trim()
  const at = trimmed.search(/\n\s*\n/)
  return at < 0 ? [trimmed, ''] : [trimmed.slice(0, at), trimmed.slice(at).trim()]
}

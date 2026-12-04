// La personalidad de Skyny según la hora: por la mañana va con energía, después de comer más
// tranquilo, por la noche con sueño (bosteza más a menudo) y el viernes por la tarde o el fin de
// semana, de buen humor. Cambia lo que dice al tocarlo sin nada en marcha y cada cuánto bosteza en
// reposo; nunca enseña estados que no están pasando.
import { takeQuip } from './gesture'

export type Mood = 'morning' | 'afternoon' | 'evening' | 'night' | 'friday' | 'weekend'

/** El humor según el día y la hora local. */
export function moodOf(at: Date): Mood {
  const hour = at.getHours()
  const day = at.getDay()
  if (hour < 6) return 'night'
  if (day === 0 || day === 6) return 'weekend'
  if (day === 5 && hour >= 15) return 'friday'
  if (hour < 12) return 'morning'
  if (hour < 20) return 'afternoon'
  return 'evening'
}

export const MOOD_QUIPS: Record<Mood, string[]> = {
  morning: [
    '¡Buenos días! ¿Qué construimos hoy?',
    'Café para ti, voltios para mí. ¡Vamos!',
    'Mañana fresca, workflows frescos.',
  ],
  afternoon: [
    'Modo crucero: todo bajo control.',
    'Después de comer cuesta, ¿eh? A mí no.',
    'Si lanzas algo largo, yo lo vigilo.',
  ],
  evening: [
    'Se hace tarde... ¿lo dejamos en marcha y mañana lo vemos?',
    'Lo que lances ahora lo vigilo yo toda la noche.',
    'Última ronda y a descansar.',
  ],
  night: [
    'Zzz... ¡ah, hola! Estaba recargando.',
    '¿A estas horas? Vale, pero bajito.',
    'Los agentes no duermen, pero tú deberías.',
  ],
  friday: [
    '¡Viernes! Nada de desplegar a lo loco, ¿eh?',
    'Casi finde. Dejamos todo en verde y listo.',
    'Viernes por la tarde: mejor revisar que estrenar.',
  ],
  weekend: [
    '¿En finde? Te hago compañía.',
    'Fin de semana tranquilo... salvo lo que lances tú.',
    'Hoy toca algo pequeño y bonito.',
  ],
}

/** Cada cuánto bosteza en reposo: más a menudo de noche, casi nunca por la mañana. */
export const YAWN_MS: Record<Mood, number> = {
  morning: 120_000,
  afternoon: 60_000,
  evening: 40_000,
  night: 25_000,
  friday: 60_000,
  weekend: 60_000,
}

let turn = 0

/**
 * Lo que dice al tocarlo sin nada que contar: una frase de su humor y un truco de la web, por
 * turnos (cada humor va por sus frases en orden).
 */
export function takeMoodQuip(at: Date): string {
  turn += 1
  if (turn % 2 === 0) return takeQuip()
  const list = MOOD_QUIPS[moodOf(at)]
  return list[Math.floor(turn / 2) % list.length]
}

/** Solo para las pruebas: vuelve a empezar. */
export function resetMoodQuips() {
  turn = 0
}

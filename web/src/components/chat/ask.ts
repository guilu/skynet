// Preguntarle algo al chat de Skyny desde otro sitio (los comandos del Skyny flotante): se guarda la
// pregunta, se avisa a la barra para que abra la cortina y la cortina la envía al abrirse.

const EVENT = 'skyny-ask'
let pending: string | null = null

/** Abre el chat de Skyny y le pregunta `text`. */
export function askSkyny(text: string) {
  pending = text.trim() || null
  window.dispatchEvent(new Event(EVENT))
}

/** La pregunta que espera a que se abra el chat (y la quita); null si no hay. */
export function takePendingAsk(): string | null {
  const text = pending
  pending = null
  return text
}

/** Escucha las peticiones de abrir el chat para preguntar algo. */
export function onAskSkyny(listener: () => void) {
  window.addEventListener(EVENT, listener)
  return () => window.removeEventListener(EVENT, listener)
}

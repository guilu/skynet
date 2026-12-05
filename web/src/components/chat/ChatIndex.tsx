/**
 * «En esta conversación» (CV-A): una línea por pregunta, con la que se está leyendo marcada. Lleva
 * a cualquiera (y la despliega si estaba plegada); Alt+↑/↓ salta entre ellas.
 */
export function ChatIndex({
  questions,
  current,
  onGo,
}: {
  questions: string[]
  current: number
  onGo: (index: number) => void
}) {
  if (questions.length < 2) return null
  return (
    <nav className="chat-index" aria-label="En esta conversación">
      <h3>En esta conversación</h3>
      <ol>
        {questions.map((q, i) => (
          <li key={i}>
            <button
              type="button"
              aria-current={i === current ? 'true' : undefined}
              title={q}
              onClick={() => onGo(i)}
            >
              {q}
            </button>
          </li>
        ))}
      </ol>
      <p className="chat-index-keys">
        <kbd>Alt</kbd> <kbd>↑</kbd> <kbd>↓</kbd> salta entre preguntas
      </p>
    </nav>
  )
}

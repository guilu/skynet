import { useState, type KeyboardEvent } from 'react'
import { suggestCommands, type CommandContext, type SkynyAction } from './commands'

/**
 * Los comandos rápidos de Skyny: una línea junto al flotante (doble clic en él o «/») donde
 * escribes una orden. Según escribes sugiere las que casan; con ↑ y ↓ eliges, con Enter la hace y
 * con Esc se cierra. Lo que no entiende se lo pregunta al chat de Skyny.
 */
export function SkynyCommands({
  side,
  above,
  context,
  onRun,
  onClose,
}: {
  side: 'left' | 'right'
  above: boolean
  context: CommandContext
  onRun: (action: SkynyAction) => void
  onClose: () => void
}) {
  const [text, setText] = useState('')
  const [picked, setPicked] = useState(0)
  const list = suggestCommands(text, context)
  const current = Math.min(picked, list.length - 1)
  const run = (i: number) => {
    const c = list[i]
    if (!c) return
    onClose()
    onRun(c.action)
  }
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const step = e.key === 'ArrowDown' ? 1 : -1
      setPicked((current + step + list.length) % list.length)
    } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault()
      run(current)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
    }
  }
  return (
    <section
      className="skyny-commands"
      data-side={side}
      data-above={above || undefined}
      aria-label="Comandos de Skyny"
    >
      <label className="skyny-commands-line">
        <span aria-hidden="true">›</span>
        <input
          // Se abre para escribir: el foco va directo a la línea.
          // oxlint-disable-next-line jsx-a11y/no-autofocus
          autoFocus
          value={text}
          placeholder="estado, ir a workflows…"
          aria-label="Orden para Skyny"
          role="combobox"
          aria-expanded="true"
          aria-controls="skyny-commands-list"
          aria-activedescendant={`skyny-command-${current}`}
          onChange={(e) => {
            setText(e.target.value)
            setPicked(0)
          }}
          onKeyDown={onKeyDown}
          onBlur={(e) => {
            if (!e.currentTarget.closest('.skyny-commands')?.contains(e.relatedTarget)) onClose()
          }}
        />
        <kbd className="kbd">Esc</kbd>
      </label>
      <ul id="skyny-commands-list" role="listbox" aria-label="Órdenes">
        {list.map((c, i) => (
          <li
            key={`${c.action.kind}:${c.text}`}
            id={`skyny-command-${i}`}
            role="option"
            aria-selected={i === current}
            onPointerDown={(e) => e.preventDefault()}
            onPointerEnter={() => setPicked(i)}
            onClick={() => run(i)}
          >
            <span className="skyny-commands-text">
              {c.action.kind === 'ask' ? `«${c.text}»` : c.text}
            </span>
            <span className="skyny-commands-hint">{c.hint}</span>
          </li>
        ))}
      </ul>
      <p>Enter para hacerlo. Lo que no entienda se lo pregunta al chat.</p>
    </section>
  )
}

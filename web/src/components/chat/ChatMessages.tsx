import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import Markdown, { type Components } from 'react-markdown'
import { Link } from 'react-router'
import remarkGfm from 'remark-gfm'
import { api, type ChatAction, type ChatCard, type ChatMessage } from '../../api'
import { formatClock, formatTime } from '../../format'
import { ErrorMessage } from '../ErrorMessage'
import { safeLink } from '../run/artifacts'
import { Button } from '../ui/Button'
import { Pill } from '../ui/Pill'
import { ACTION_CONFIRM, ACTION_QUESTION, answeredBy, DANGEROUS, DECIDE_KEY } from './chatContext'
import { ChatRunCard } from './ChatRunCard'
import {
  countLines,
  linkedRuns,
  splitLead,
  firstLine,
  isLong,
  splitTurns,
  statusWordTone,
} from './chatFormat'

/**
 * Los mensajes de una conversación con Skyny, por intercambios (CV-A): cada pregunta de la persona
 * encabeza su bloque y se queda arriba mientras se lee su respuesta. Las respuestas de Skyny van en
 * markdown (sin HTML ni imágenes) con sus tarjetas debajo; las largas se cortan con «Ver todo» y
 * los intercambios anteriores se pliegan a su primera línea. `pending` es el mensaje que se está
 * enviando, para verlo en el acto.
 */
export function ChatMessages({
  conversationId,
  messages,
  actions,
  pending,
  offline,
  model,
  folds,
  onNavigate,
  onDecided,
}: {
  conversationId: string | null
  messages: ChatMessage[]
  actions: ChatAction[] | undefined
  pending: string | null
  offline: boolean
  /** El modelo de la conversación, para decir debajo de cada respuesta quién la dio. */
  model?: string
  /** Qué intercambios están plegados; sin él, ninguno. */
  folds?: ChatFolds
  onNavigate: () => void
  /** Una acción recién confirmada o rechazada, con cómo ha quedado. */
  onDecided?: (action: ChatAction) => void
}) {
  const turns = splitTurns(messages)
  // El intercambio en curso nunca se pliega solo: el último, o ninguno si se está enviando otro.
  const lastOpen = pending ? turns.length : turns.length - 1
  return (
    <>
      {turns.map((turn, i) => {
        const waiting = turn.answers.some((m) =>
          m.cards.some(
            (c) =>
              c.kind === 'action' &&
              (actions?.find((a) => a.id === c.id)?.status ?? 'PENDING') === 'PENDING',
          ),
        )
        const folded =
          turn.answers.length > 0 && (folds?.folded(turn.id, i < lastOpen && !waiting) ?? false)
        const toggle = () => folds?.set(turn.id, !folded)
        return (
          <article key={turn.id} className="chat-turn" data-turn={turn.id}>
            {turn.question && (
              <div className="chat-q">
                <button
                  type="button"
                  className="chat-user"
                  aria-expanded={turn.answers.length > 0 ? !folded : undefined}
                  title={turn.answers.length > 0 ? (folded ? 'Desplegar' : 'Plegar') : undefined}
                  onClick={turn.answers.length > 0 ? toggle : undefined}
                >
                  {turn.question.body}
                </button>
              </div>
            )}
            {folded ? (
              <button type="button" className="chat-a chat-folded" onClick={toggle}>
                <span className="chat-first">{firstLine(turn.answers[0].body)}</span>
                <span className="chat-more">
                  Ver la respuesta · {lines(countLines(turn.answers.map((m) => m.body).join('\n')))}
                </span>
              </button>
            ) : (
              turn.answers.map((m) => (
                <SkynyAnswer
                  key={m.id}
                  message={m}
                  model={model}
                  onNavigate={onNavigate}
                  onFold={turn.question ? toggle : undefined}
                >
                  {m.cards.map((card) =>
                    card.kind === 'action' && conversationId ? (
                      <ActionCard
                        key={card.id}
                        conversationId={conversationId}
                        card={card}
                        action={actions?.find((a) => a.id === card.id)}
                        onNavigate={onNavigate}
                        onDecided={onDecided}
                      />
                    ) : (
                      <ResultCard key={card.id} card={card} onNavigate={onNavigate} />
                    ),
                  )}
                </SkynyAnswer>
              ))
            )}
          </article>
        )
      })}
      {pending && (
        <article className="chat-turn">
          <div className="chat-q">
            <span className="chat-user chat-sending">{pending}</span>
          </div>
        </article>
      )}
      {offline && (
        <p className="chat-note" role="status">
          Ahora no hay ningún runner que atienda el chat. Tu mensaje queda guardado: vuelve a
          escribir cuando haya uno en línea.
        </p>
      )}
    </>
  )
}

/** «1 línea», «3 líneas». */
const lines = (n: number) => (n === 1 ? '1 línea' : `${n} líneas`)

/** Qué intercambios están plegados: lo que la persona eligió o, si no eligió, lo de por defecto. */
export interface ChatFolds {
  folded: (turnId: string, byDefault: boolean) => boolean
  set: (turnId: string, folded: boolean) => void
}

/** Una respuesta de Skyny: cortada si es larga, y debajo quién la dio, cuándo y «Plegar». */
function SkynyAnswer({
  message,
  model,
  onNavigate,
  onFold,
  children,
}: {
  message: ChatMessage
  model?: string
  onNavigate: () => void
  onFold?: () => void
  children: ReactNode
}) {
  const long = isLong(message.body)
  const [open, setOpen] = useState(false)
  const cut = long && !open
  const runs = linkedRuns(message.body)
  const [lead, rest] = splitLead(message.body)
  return (
    <div className="chat-a chat-skyny" data-cut={cut || undefined}>
      <div className="chat-body">
        {runs.length > 0 ? (
          // La ficha va justo después de la primera frase, que es la que responde.
          <>
            <SkynyText text={lead} onNavigate={onNavigate} />
            {runs.map((id) => (
              <ChatRunCard key={id} runId={id} onNavigate={onNavigate} />
            ))}
            {rest && <SkynyText text={rest} onNavigate={onNavigate} />}
          </>
        ) : (
          <SkynyText text={message.body} onNavigate={onNavigate} />
        )}
        {children}
      </div>
      <div className="chat-foot">
        {cut && (
          <button type="button" className="chat-more" onClick={() => setOpen(true)}>
            Ver todo · {lines(countLines(message.body))}
          </button>
        )}
        <span className="chat-meta">
          {[answeredBy(message, model), formatClock(message.createdAt)].join(' · ')}
        </span>
        {onFold && (
          <button type="button" className="chat-fold" onClick={onFold}>
            Plegar
          </button>
        )}
      </div>
    </div>
  )
}

/**
 * Lo que dice Skyny. Los enlaces internos (`/runs/…`) llevan a la página y cierran la cortina; las
 * palabras de estado sueltas en negrita o como código («**falló**») salen como píldora de estado.
 */
function SkynyText({ text, onNavigate }: { text: string; onNavigate: () => void }) {
  // Los componentes no pueden cambiar en cada render: react-markdown volvería a montar el texto.
  const navigate = useRef(onNavigate)
  useEffect(() => {
    navigate.current = onNavigate
  })
  const components = useMemo<Components>(
    () => ({
      a: ({ href, children }) => {
        if (href?.startsWith('/')) {
          return (
            <Link to={href} onClick={() => navigate.current()}>
              {children}
            </Link>
          )
        }
        return href ? (
          <a href={href} target="_blank" rel="noopener noreferrer">
            {children}
          </a>
        ) : (
          <span>{children}</span>
        )
      },
      strong: ({ children }) => asStatus(children) ?? <strong>{children}</strong>,
      code: ({ children, className }) =>
        className ? (
          <code className={className}>{children}</code>
        ) : (
          (asStatus(children) ?? <code>{children}</code>)
        ),
      img: ({ alt }): ReactNode => <span className="muted">[imagen: {alt}]</span>,
    }),
    [],
  )
  return (
    <div className="chat-text markdown">
      <Markdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        urlTransform={(url) => (url.startsWith('/') && !url.startsWith('//') ? url : safeLink(url))}
        components={components}
      >
        {text}
      </Markdown>
    </div>
  )
}

/** Una palabra de estado suelta («falló», «hecho», «cancelada») como píldora; si no, nada. */
function asStatus(children: ReactNode): ReactNode {
  const tone = typeof children === 'string' ? statusWordTone(children) : null
  return tone ? (
    <Pill tone={tone} className="chat-status">
      {children}
    </Pill>
  ) : null
}

/** Una tarjeta con enlace: la ejecución lanzada, el trabajo creado… */
function ResultCard({ card, onNavigate }: { card: ChatCard; onNavigate: () => void }) {
  return (
    <div className="chat-card">
      {card.url ? (
        <Link to={card.url} onClick={onNavigate} className="chat-card-link">
          {card.label} →
        </Link>
      ) : (
        <span>{card.label}</span>
      )}
    </div>
  )
}

/**
 * Lo que Skyny propone y no hace hasta que la persona lo confirma (CH-B): la pregunta, el resumen
 * y Confirmar o Cancelar. Una vez decidida, dice quién y cuándo, y enlaza lo que se hizo.
 */
function ActionCard({
  conversationId,
  card,
  action,
  onNavigate,
  onDecided,
}: {
  conversationId: string
  card: ChatCard
  action: ChatAction | undefined
  onNavigate: () => void
  onDecided?: (action: ChatAction) => void
}) {
  const queryClient = useQueryClient()
  const decide = useMutation({
    mutationKey: DECIDE_KEY,
    mutationFn: (confirm: boolean) =>
      confirm
        ? api.confirmChatAction(conversationId, card.id)
        : api.rejectChatAction(conversationId, card.id),
    onSuccess: (updated) => {
      queryClient.setQueryData<ChatAction[]>(['chat-actions', conversationId], (list) =>
        list?.map((a) => (a.id === updated.id ? updated : a)),
      )
      onDecided?.(updated)
    },
  })
  const pending = action?.status === 'PENDING'
  return (
    <div className={pending ? 'chat-card chat-card-ask' : 'chat-card'}>
      {action && pending && <h3>{ACTION_QUESTION[action.kind]}</h3>}
      <p className="chat-card-summary">{action?.summary ?? card.label}</p>
      {!action ? (
        <small className="muted">Cargando…</small>
      ) : pending ? (
        <div className="chat-card-foot">
          <Button
            variant={DANGEROUS.has(action.kind) ? 'danger' : 'primary'}
            disabled={decide.isPending}
            onClick={() => decide.mutate(true)}
          >
            {ACTION_CONFIRM[action.kind]}
          </Button>
          <Button
            variant="secondary"
            disabled={decide.isPending}
            onClick={() => decide.mutate(false)}
          >
            Cancelar
          </Button>
          <small>Skyny no hace nada hasta que confirmas.</small>
        </div>
      ) : (
        <Decided action={action} onNavigate={onNavigate} />
      )}
      <ErrorMessage error={decide.error} />
    </div>
  )
}

function Decided({ action, onNavigate }: { action: ChatAction; onNavigate: () => void }) {
  const when = action.decidedAt ? ` · ${formatTime(action.decidedAt)}` : ''
  switch (action.status) {
    case 'CONFIRMED':
      return (
        <div className="chat-card-foot">
          <span className="pill pill-ok">Confirmada{when}</span>
          {action.result?.url && (
            <Link to={action.result.url} onClick={onNavigate} className="chat-card-link">
              {action.result.label} →
            </Link>
          )}
        </div>
      )
    case 'REJECTED':
      return (
        <div className="chat-card-foot">
          <span className="pill">Cancelada{when}</span>
          <small>No se ha hecho nada.</small>
        </div>
      )
    case 'EXPIRED':
      return (
        <div className="chat-card-foot">
          <span className="pill">Caducada</span>
          <small>Pasó una hora sin respuesta: pídesela otra vez a Skyny.</small>
        </div>
      )
    case 'FAILED':
      return (
        <div className="chat-card-foot">
          <span className="pill pill-bad">No se pudo</span>
          <small>{action.error}</small>
        </div>
      )
    default:
      return null
  }
}

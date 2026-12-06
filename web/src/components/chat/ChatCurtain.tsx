import * as Dialog from '@radix-ui/react-dialog'
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { useLocation } from 'react-router'
import {
  api,
  ApiError,
  type ChatAction,
  type ChatChoice,
  type ChatThread,
  type StoredEvent,
} from '../../api'
import { formatDateTime } from '../../format'
import { useMediaQuery } from '../../useMediaQuery'
import { Companion } from '../companion/Companion'
import { SkynyLive } from '../companion/SkynyLive'
import { CURTAIN_DOWN_MS, CURTAIN_SKYNY_ENTER_MS, CURTAIN_SKYNY_EXIT_MS } from './curtainSequence'
import { usePulse } from '../companion/usePulse'
import { ErrorMessage } from '../ErrorMessage'
import { Icon } from '../icons/Icon'
import { takePendingAsk } from './ask'
import { ChatIndex } from './ChatIndex'
import { ChatMessages, type ChatFolds } from './ChatMessages'
import { ModelPicker } from './ModelPicker'
import { splitTurns } from './chatFormat'
import { useTurnNav } from './useTurnNav'
import {
  CHAT_LED,
  chatContext,
  chatExpression,
  chatStatus,
  DECIDE_KEY,
  failedTurn,
  hasActions,
  MOMENT_MS,
  suggestions,
  type ChatMoment,
} from './chatContext'

/** La última conversación abierta: al volver a abrir la cortina, sigue en ella. */
const LAST_KEY = 'skynet.chat.conversation'

function readLast(): string | null {
  try {
    return localStorage.getItem(LAST_KEY)
  } catch {
    return null
  }
}

function writeLast(id: string | null) {
  try {
    if (id) localStorage.setItem(LAST_KEY, id)
    else localStorage.removeItem(LAST_KEY)
  } catch {
    // Sin almacenamiento: la conversación dura lo que la pestaña.
  }
}

/** El proveedor y el modelo con que empiezan las conversaciones nuevas: lo último elegido (CV-D). */
const CHOICE_KEY = 'skynet.chat.model'

const DEFAULT_CHOICE: ChatChoice = { provider: 'claude-code', model: 'haiku' }

function readChoice(): ChatChoice {
  try {
    const saved = JSON.parse(localStorage.getItem(CHOICE_KEY) ?? 'null') as ChatChoice | null
    return saved?.provider && saved.model ? saved : DEFAULT_CHOICE
  } catch {
    return DEFAULT_CHOICE
  }
}

function writeChoice(choice: ChatChoice) {
  try {
    localStorage.setItem(CHOICE_KEY, JSON.stringify(choice))
  } catch {
    // Sin almacenamiento: las nuevas vuelven a empezar con Haiku.
  }
}

/** Mientras Skyny contesta, por si el stream se corta, se pregunta de vez en cuando. */
const ANSWERING_POLL_MS = 4000

/**
 * La cortina del chat con Skyny (CH-D): baja desde la barra superior sobre la web atenuada, con
 * Skyny grande y un prompt. Cada mensaje lo contesta un turno de Skyny en un runner (CH-C); lo que
 * cambie algo llega como una tarjeta que la persona confirma o cancela. Las conversaciones se
 * guardan en Skynet y se retoman desde «Conversaciones». Skyny pone cara de lo que pasa (CH-E):
 * piensa mientras contesta, avisa si espera una confirmación, celebra lo hecho y lamenta lo fallido.
 */
export function ChatCurtain({
  open,
  onOpenChange,
  skynyLeaving = false,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Su Skyny se va volando antes de que suba la cortina (`useCurtainSequence`). */
  skynyLeaving?: boolean
}) {
  const { pathname } = useLocation()
  const queryClient = useQueryClient()
  const mobile = useMediaQuery('(max-width: 720px)')
  // Escritorio ancho (CV-A): Skyny y el índice a la izquierda, la conversación a la derecha.
  const wide = useMediaQuery('(min-width: 1100px)')
  const [conversationId, setConversationId] = useState<string | null>(readLast)
  const [view, setView] = useState<'chat' | 'history'>('chat')
  const [text, setText] = useState('')
  const [nextChoice, setNextChoice] = useState<ChatChoice>(readChoice)
  const input = useRef<HTMLTextAreaElement>(null)
  const bottom = useRef<HTMLDivElement>(null)
  const threadBox = useRef<HTMLDivElement>(null)
  // Los intercambios que la persona ha plegado o desplegado a mano; el resto, lo de por defecto.
  const [foldOverrides, setFoldOverrides] = useState<Record<string, boolean>>({})
  const folds = useMemo<ChatFolds>(
    () => ({
      folded: (id, byDefault) => foldOverrides[id] ?? byDefault,
      set: (id, folded) => setFoldOverrides((o) => (o[id] === folded ? o : { ...o, [id]: folded })),
    }),
    [foldOverrides],
  )

  const choose = (id: string | null) => {
    setConversationId(id)
    setFoldOverrides({})
    writeLast(id)
    setView('chat')
  }

  const thread = useQuery({
    queryKey: ['chat', conversationId],
    queryFn: async () => {
      try {
        return await api.chatThread(conversationId!)
      } catch (e) {
        // Una conversación que ya no existe (o de otra base de datos): se empieza otra.
        if (e instanceof ApiError && e.status === 404) {
          writeLast(null)
          return null
        }
        throw e
      }
    },
    enabled: open && conversationId != null,
    refetchInterval: (q) =>
      q.state.data?.conversation.state === 'ANSWERING' ? ANSWERING_POLL_MS : false,
  })
  // La conversación de verdad: ninguna si la guardada ya no existe.
  const activeId = thread.data === null ? null : conversationId
  const withActions = hasActions(thread.data ?? undefined)
  const actions = useQuery({
    queryKey: ['chat-actions', activeId],
    queryFn: () => api.chatActions(activeId!),
    enabled: open && activeId != null && withActions,
  })
  const history = useQuery({
    queryKey: ['chat-conversations'],
    queryFn: () => api.chatConversations(),
    enabled: open && view === 'history',
  })

  // Lo que pasa en la conversación llega por el stream de eventos: mensajes y acciones. Skyny
  // reacciona a cada uno sin cambiar de estado.
  const [pulse, pushPulse] = usePulse()
  useEffect(() => {
    if (!open || !activeId || typeof EventSource === 'undefined') return
    const params = new URLSearchParams({
      aggregateId: activeId,
      types: 'chat.*',
      after: 'latest',
    })
    const source = new EventSource(`/api/events/stream?${params}`)
    source.onmessage = (message) => {
      try {
        pushPulse(JSON.parse(message.data as string) as StoredEvent)
      } catch {
        // Un evento que no se entiende no reacciona; la conversación se relee igual.
      }
      void queryClient.invalidateQueries({ queryKey: ['chat', activeId] })
      void queryClient.invalidateQueries({ queryKey: ['chat-actions', activeId] })
    }
    return () => source.close()
  }, [open, activeId, queryClient, pushPulse])

  const send = useMutation({
    mutationFn: async (message: string): Promise<ChatThread> => {
      if (activeId) {
        await api.sendChat(activeId, message)
        return api.chatThread(activeId)
      }
      return api.startChat(message, chatContext(pathname), nextChoice)
    },
    onSuccess: (data) => {
      queryClient.setQueryData(['chat', data.conversation.id], data)
      if (data.conversation.id !== activeId) choose(data.conversation.id)
      void queryClient.invalidateQueries({ queryKey: ['chat-conversations'] })
    },
  })
  // Elegir modelo: en una conversación, vale desde su siguiente mensaje; siempre, para las nuevas.
  const chooseModel = useMutation({
    mutationFn: (choice: ChatChoice) => api.chooseChatModel(activeId!, choice),
    onSuccess: (updated) => {
      queryClient.setQueryData<ChatThread | null>(['chat', updated.id], (t) =>
        t ? { ...t, conversation: updated } : t,
      )
    },
  })
  const onChoose = (choice: ChatChoice) => {
    setNextChoice(choice)
    writeChoice(choice)
    if (activeId) chooseModel.mutate(choice)
  }
  const stop = useMutation({
    mutationFn: () => api.stopChat(activeId!),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['chat', activeId] }),
  })

  const conversation = thread.data?.conversation
  const messages = thread.data?.messages ?? []
  const pending = send.isPending ? (send.variables ?? null) : null
  const answering = conversation?.state === 'ANSWERING'
  // Lo que dice la píldora: el de la conversación abierta, o el de la próxima nueva.
  const choice: ChatChoice = conversation
    ? { provider: conversation.provider, model: conversation.model }
    : nextChoice
  const talking = view === 'chat' && (messages.length > 0 || pending != null)
  const side = wide && !mobile && talking
  const turns = splitTurns(messages)
  const nav = useTurnNav(
    threadBox,
    turns.map((t) => t.id),
    folds,
    open && talking,
  )

  // Lo que acaba de pasar (una acción hecha o fallida, un turno que no pudo contestar) se ve un
  // momento en la cara de Skyny y luego vuelve a lo de siempre.
  const [moment, setMoment] = useState<{ state: ChatMoment; key: number } | null>(null)
  const flash = (state: ChatMoment) => setMoment((m) => ({ state, key: (m?.key ?? 0) + 1 }))
  useEffect(() => {
    if (!moment) return
    const timer = setTimeout(() => setMoment(null), MOMENT_MS)
    return () => clearTimeout(timer)
  }, [moment])
  // Solo cuenta un mensaje que llega con la cortina delante, no el de una conversación retomada.
  const lastId = thread.data?.messages.at(-1)?.id
  const [seen, setSeen] = useState({ conversation: activeId, last: lastId })
  if (seen.conversation !== activeId || seen.last !== lastId) {
    setSeen({ conversation: activeId, last: lastId })
    if (seen.conversation === activeId && seen.last !== undefined && failedTurn(messages))
      flash('error')
  }
  const onDecided = (action: ChatAction) => {
    if (action.status === 'CONFIRMED') flash('success')
    else if (action.status === 'FAILED') flash('error')
  }
  const deciding = useIsMutating({ mutationKey: DECIDE_KEY }) > 0

  useEffect(() => {
    bottom.current?.scrollIntoView?.({ block: 'end' })
  }, [messages.length, pending, actions.data])

  const submit = (message: string) => {
    const body = message.trim()
    if (!body || send.isPending || answering) return
    setText('')
    send.mutate(body)
  }
  // Una pregunta que llega de los comandos del Skyny flotante: se envía al abrirse.
  const sendNow = useRef(submit)
  useEffect(() => {
    sendNow.current = submit
  })
  useEffect(() => {
    if (!open) return
    const asked = takePendingAsk()
    if (asked) sendNow.current(asked)
  }, [open])
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    submit(text)
  }
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      submit(text)
    }
  }
  const startNew = () => {
    choose(null)
    send.reset()
    setText('')
    input.current?.focus()
  }

  // Grande en el escritorio; con conversación, a 300 en su columna o más pequeño si va arriba.
  const size = mobile ? (talking ? 150 : 180) : side ? 300 : talking ? 240 : 360
  // Entra cuando la cortina ha bajado del todo y se va antes de que suba.
  const stage = skynyLeaving
    ? { mode: 'exit' as const, key: 2, duration: CURTAIN_SKYNY_EXIT_MS }
    : {
        mode: 'enter' as const,
        key: 1,
        duration: CURTAIN_SKYNY_ENTER_MS,
        delay: CURTAIN_DOWN_MS,
      }
  const expression = chatExpression({
    conversation,
    actions: actions.data,
    sending: send.isPending,
    deciding,
    failed: send.error != null || stop.error != null,
    moment: moment?.state ?? null,
  })

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="curtain-overlay" />
        <Dialog.Content
          className="curtain"
          data-talking={talking || undefined}
          data-layout={side ? 'side' : undefined}
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => {
            e.preventDefault()
            // En el móvil no: el teclado saldría a media bajada y movería la página.
            if (!mobile) input.current?.focus({ preventScroll: true })
          }}
        >
          <div className="curtain-head">
            <Dialog.Title className="curtain-title">
              {talking && conversation ? conversation.title : 'Chat con Skyny'}
              {talking && conversation?.workItemKey && (
                <span className="muted"> · {conversation.workItemKey}</span>
              )}
              {talking && !conversation?.workItemKey && conversation?.projectKey && (
                <span className="muted"> · {conversation.projectKey}</span>
              )}
            </Dialog.Title>
            <button
              type="button"
              className="curtain-ghost"
              aria-pressed={view === 'history'}
              onClick={() => setView(view === 'history' ? 'chat' : 'history')}
            >
              Conversaciones
            </button>
            <button type="button" className="curtain-ghost" onClick={startNew}>
              Nueva
            </button>
            <Dialog.Close className="curtain-ghost" aria-label="Cerrar">
              <Icon name="close" size={18} strokeWidth={2.5} />
            </Dialog.Close>
          </div>

          <div className="curtain-body">
            <aside className="curtain-side">
              <div className="curtain-skyny">
                <SkynyLive
                  state={talking ? expression : 'calm'}
                  size={size}
                  message={talking ? CHAT_LED[expression] : undefined}
                  pulse={talking ? pulse : null}
                  micro={
                    pulse?.type === 'gate_passed'
                      ? { type: 'celebrate', key: pulse.key }
                      : stage?.mode === 'enter'
                        ? { type: 'wave', key: stage.key }
                        : null
                  }
                  stage={stage}
                  interactive
                  fallback={
                    <Companion
                      state={talking ? expression : 'calm'}
                      size={Math.round(size * 0.8)}
                    />
                  }
                />
              </div>
              {talking && (
                <p className="curtain-status" role="status">
                  {chatStatus(expression)}
                </p>
              )}
              {side && (
                <ChatIndex
                  questions={turns.map((t) => t.question?.body ?? 'Skyny')}
                  current={nav.current}
                  onGo={nav.go}
                />
              )}
            </aside>

            <div className="curtain-main">
              {view === 'history' ? (
                <div className="curtain-history">
                  <h2>Conversaciones</h2>
                  {history.isPending && <p className="muted">Cargando…</p>}
                  <ErrorMessage error={history.error} />
                  {history.data?.length === 0 && (
                    <p className="muted">Todavía no has hablado con Skyny.</p>
                  )}
                  <ul>
                    {history.data?.map((c) => (
                      <li key={c.id}>
                        <button
                          type="button"
                          aria-current={c.id === conversationId || undefined}
                          onClick={() => choose(c.id)}
                        >
                          <strong>{c.title}</strong>
                          <span className="muted">
                            {[c.workItemKey ?? c.projectKey, formatDateTime(c.updatedAt)]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : talking ? (
                <div className="curtain-thread" ref={threadBox} aria-live="polite">
                  <ChatMessages
                    conversationId={activeId}
                    messages={messages}
                    actions={actions.data}
                    pending={pending}
                    offline={conversation?.state === 'OFFLINE' && !send.isPending}
                    model={conversation?.model}
                    folds={folds}
                    onNavigate={() => onOpenChange(false)}
                    onDecided={onDecided}
                  />
                  <div ref={bottom} />
                  {nav.far && (
                    <button type="button" className="chat-jump" onClick={nav.last}>
                      ↓ Ir a la última
                    </button>
                  )}
                </div>
              ) : (
                <div className="curtain-hero">
                  <h2>¿En qué te ayudo?</h2>
                  <p>
                    Te cuento qué pasa, busco en la memoria y lanzo workflows. Lo que cambie algo te
                    lo pregunto antes.
                  </p>
                </div>
              )}

              {view === 'chat' && (
                <>
                  <ErrorMessage
                    error={send.error ?? stop.error ?? chooseModel.error ?? thread.error}
                  />
                  <form className="curtain-prompt" onSubmit={onSubmit}>
                    <textarea
                      ref={input}
                      rows={1}
                      value={text}
                      maxLength={8000}
                      placeholder="Pregúntale a Skyny"
                      aria-label="Mensaje para Skyny"
                      onChange={(e) => setText(e.target.value)}
                      onKeyDown={onKeyDown}
                    />
                    <ModelPicker
                      value={choice}
                      onChange={onChoose}
                      disabled={send.isPending || chooseModel.isPending}
                    />
                    {answering ? (
                      <button
                        type="button"
                        className="curtain-send"
                        aria-label="Parar"
                        disabled={stop.isPending}
                        onClick={() => stop.mutate()}
                      >
                        <Icon name="status-paused" size={18} strokeWidth={2.5} />
                      </button>
                    ) : (
                      <button
                        type="submit"
                        className="curtain-send"
                        aria-label="Enviar"
                        disabled={!text.trim() || send.isPending}
                      >
                        ↑
                      </button>
                    )}
                  </form>
                  <p className="curtain-meta">Las conversaciones se guardan en Skynet</p>
                  {!talking && (
                    <ul className="curtain-suggest">
                      {suggestions(pathname).map((s) => (
                        <li key={s.text}>
                          <button type="button" onClick={() => submit(s.text)}>
                            <i aria-hidden="true">{s.icon}</i>
                            {s.text}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </div>
          </div>
          <div className="curtain-grip" aria-hidden="true" />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

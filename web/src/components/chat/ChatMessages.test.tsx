import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { MemoryRouter } from 'react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import type { ChatMessage } from '../../api'
import { ChatMessages, type ChatFolds } from './ChatMessages'

const message = (seq: number, author: ChatMessage['author'], body: string) =>
  ({
    id: `m${seq}`,
    conversationId: 'c',
    seq,
    author,
    body,
    cards: [],
    createdAt: '2026-12-05T12:00:00Z',
  }) as ChatMessage

const LONG = Array.from({ length: 20 }, (_, i) => `- punto ${i + 1}`).join('\n')

function Thread({ messages }: { messages: ChatMessage[] }) {
  const [overrides, setOverrides] = useState<Record<string, boolean>>({})
  const folds: ChatFolds = {
    folded: (id, byDefault) => overrides[id] ?? byDefault,
    set: (id, folded) => setOverrides((o) => ({ ...o, [id]: folded })),
  }
  return (
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <ChatMessages
          conversationId="c"
          messages={messages}
          actions={[]}
          pending={null}
          offline={false}
          model="haiku"
          folds={folds}
          onNavigate={() => {}}
        />
      </MemoryRouter>
    </QueryClientProvider>
  )
}

describe('Los mensajes del chat', () => {
  it('pliega los intercambios anteriores a su primera línea y los despliega', () => {
    render(
      <Thread
        messages={[
          message(1, 'USER', '¿Qué hay en marcha?'),
          message(2, 'SKYNY', 'Nada en marcha.\n\nTodo tranquilo.'),
          message(3, 'USER', '¿Y ayer?'),
          message(4, 'SKYNY', 'Ayer **falló** AKA-4.'),
        ]}
      />,
    )
    expect(screen.queryByText('Todo tranquilo.')).toBeNull()
    expect(screen.getByText('Nada en marcha.')).toHaveClass('chat-first')
    expect(screen.getByRole('button', { name: /Ver la respuesta · 2 líneas/ })).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: '¿Qué hay en marcha?' }))
    expect(screen.getByText('Todo tranquilo.')).toBeVisible()
    fireEvent.click(screen.getAllByRole('button', { name: 'Plegar' })[0])
    expect(screen.queryByText('Todo tranquilo.')).toBeNull()
  })

  it('pinta los estados como píldoras y dice debajo el modelo', () => {
    render(
      <Thread
        messages={[message(1, 'USER', '¿Y ayer?'), message(2, 'SKYNY', 'AKA-4 **falló**.')]}
      />,
    )
    expect(screen.getByText('falló').closest('.pill')).toHaveClass('pill-bad')
    expect(screen.getByText(/^Haiku · /)).toBeVisible()
  })

  it('corta las respuestas largas hasta «Ver todo»', () => {
    render(<Thread messages={[message(1, 'USER', 'Dame la lista'), message(2, 'SKYNY', LONG)]} />)
    const answer = document.querySelector('.chat-skyny')!
    expect(answer).toHaveAttribute('data-cut')
    fireEvent.click(screen.getByRole('button', { name: 'Ver todo · 20 líneas' }))
    expect(answer).not.toHaveAttribute('data-cut')
  })
})

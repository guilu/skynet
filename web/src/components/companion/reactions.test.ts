import { QueryClient } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { REACT, archiveReaction, reactionFor, skynyMutationCache } from './reactions'
import { clearScouter, useScouterText, useSkynyMicro } from './scouter'

describe('Skyny reacciona a lo que haces', () => {
  beforeEach(() => act(() => clearScouter()))

  it('archivar, recuperar o borrar, según la acción', () => {
    expect(archiveReaction('archive')).toBe(REACT.archived)
    expect(archiveReaction('restore')).toBe(REACT.restored)
    expect(archiveReaction('delete')).toBe(REACT.deleted)
    expect(archiveReaction('otra')).toBeNull()
  })

  it('la reacción puede ser fija o depender de lo que se hizo', () => {
    expect(reactionFor(undefined, null)).toBeNull()
    expect(reactionFor({ skyny: REACT.workflowSaved }, null)).toBe(REACT.workflowSaved)
    expect(reactionFor({ skyny: archiveReaction }, 'restore')).toBe(REACT.restored)
  })

  it('al salir bien una acción con reacción lo dice; si falla, niega con la cabeza', async () => {
    const client = new QueryClient({ mutationCache: skynyMutationCache() })
    const text = renderHook(() => useScouterText())
    const micro = renderHook(() => useSkynyMicro())
    await act(async () => {
      await client
        .getMutationCache()
        .build(client, { meta: { skyny: REACT.projectCreated }, mutationFn: async () => 1 })
        .execute(undefined)
    })
    expect(text.result.current).toBe('¡Proyecto nuevo! A estrenarlo')
    expect(micro.result.current?.type).toBe('salute')
    await act(async () => {
      await client
        .getMutationCache()
        .build(client, {
          meta: { skyny: REACT.workflowSaved },
          mutationFn: () => Promise.reject(new Error('no')),
        })
        .execute(undefined)
        .catch(() => {})
    })
    expect(micro.result.current?.type).toBe('shake')
  })

  it('sin reacción no dice nada', async () => {
    const client = new QueryClient({ mutationCache: skynyMutationCache() })
    const text = renderHook(() => useScouterText())
    await act(async () => {
      await client
        .getMutationCache()
        .build(client, { mutationFn: async () => 1 })
        .execute(undefined)
    })
    expect(text.result.current).toBe('')
  })
})

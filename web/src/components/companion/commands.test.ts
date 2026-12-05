import { describe, expect, it } from 'vitest'
import { fold, skynyCommands, suggestCommands, type CommandContext } from './commands'

const ctx: CommandContext = {
  runs: [{ id: 'r9', key: 'DEMO-9' }],
  focus: 'DEMO-9',
  pendingApprovals: 2,
}

describe('comandos de Skyny', () => {
  it('compara sin mayúsculas, tildes ni espacios de más', () => {
    expect(fold('  Ir A   Configuración ')).toBe('ir a configuracion')
  })

  it('sin escribir nada sugiere las primeras: estado, aprobaciones, la ejecución…', () => {
    const list = suggestCommands('', ctx).map((c) => c.text)
    expect(list.slice(0, 4)).toEqual(['estado', 'aprobaciones', 'ir a DEMO-9', 'esconder'])
    expect(list).toHaveLength(5)
  })

  it('con aprobaciones esperando abre el panel; sin ellas, la página', () => {
    expect(skynyCommands(ctx)[1]).toMatchObject({
      hint: 'Abre el panel para aprobar (esperan 2)',
      action: { kind: 'approve' },
    })
    expect(skynyCommands({ ...ctx, pendingApprovals: 0 })[1].action).toEqual({
      kind: 'go',
      to: '/approvals',
    })
  })

  it('sugiere las que empiezan igual y las que tienen todas las palabras, y al final el chat', () => {
    const list = suggestCommands('ir a work', ctx)
    expect(list[0]).toMatchObject({
      text: 'ir a workflows',
      action: { kind: 'go', to: '/workflows' },
    })
    expect(list.at(-1)).toEqual({
      text: 'ir a work',
      hint: 'Preguntárselo al chat de Skyny',
      action: { kind: 'ask', text: 'ir a work' },
    })
    expect(suggestCommands('demo', ctx)[0].action).toEqual({ kind: 'go', to: '/runs/r9' })
    expect(suggestCommands('ir a uso', ctx)[0].action).toEqual({ kind: 'go', to: '/usage' })
  })

  it('lo que no casa con nada solo se lo pregunta al chat', () => {
    expect(suggestCommands('¿por qué falló?', ctx)).toEqual([
      {
        text: '¿por qué falló?',
        hint: 'Preguntárselo al chat de Skyny',
        action: { kind: 'ask', text: '¿por qué falló?' },
      },
    ])
  })

  it('no repite el mismo destino con dos nombres', () => {
    const to = suggestCommands('ir a', { ...ctx, pendingApprovals: 0 })
      .filter((c) => c.action.kind === 'go')
      .map((c) => (c.action as { to: string }).to)
    expect(new Set(to).size).toBe(to.length)
  })
})

import { describe, expect, it } from 'vitest'
import { FLY_SCALE, floatBox, floatPos, flyOffset, skynyKey } from './float'

const view = { w: 1000, h: 800 }

describe('Skyny flotando', () => {
  it('por defecto, abajo a la derecha dentro de los bordes', () => {
    expect(floatBox({ x: 1, y: 1 }, view, 120)).toEqual({ left: 868, top: 668 })
    expect(floatBox({ x: 0, y: 0 }, view, 120)).toEqual({ left: 12, top: 12 })
  })

  it('no se sale de la pantalla aunque lo arrastres fuera', () => {
    expect(floatPos(-300, 5000, view, 120)).toEqual({ x: 0, y: 1 })
    expect(floatPos(2000, -40, view, 120)).toEqual({ x: 1, y: 0 })
  })

  it('en el móvil no se mete debajo de la barra de abajo', () => {
    expect(floatBox({ x: 1, y: 1 }, { w: 390, h: 844 }, 84, 84).top).toBe(844 - 84 - 12 - 84)
  })

  it('al cambiar la ventana sigue en su rincón', () => {
    const p = floatPos(868, 668, view, 120)
    expect(floatBox(p, { w: 1400, h: 900 }, 120)).toEqual({ left: 1268, top: 768 })
  })
})

describe('Skyny vuela a la campana', () => {
  it('se queda justo debajo de ella, sin salirse por la derecha', () => {
    const me = { left: 700, top: 500, width: 240, height: 240 }
    const { dx, dy } = flyOffset(me, { left: 900, bottom: 60, width: 40 }, 1000)
    expect(820 + dx).toBe(920)
    expect(620 + dy).toBe(60 + (240 * FLY_SCALE) / 2)
    // La campana pegada al borde: el centro no pasa de medio Skyny (encogido) del borde.
    const edge = flyOffset(me, { left: 980, bottom: 60, width: 40 }, 1000)
    expect(820 + edge.dx).toBe(1000 - (240 * FLY_SCALE) / 2)
  })
})

describe('atajos de Skyny', () => {
  const key = (
    k: string,
    extra: Partial<KeyboardEvent> = {},
    target: EventTarget = document.body,
  ) =>
    skynyKey({
      key: k,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      repeat: false,
      target,
      ...extra,
    })

  it('«S» lo esconde o lo trae y «.» le hace hablar', () => {
    expect(key('s')).toBe('toggle')
    expect(key('S')).toBe('toggle')
    expect(key('.')).toBe('tell')
    expect(key('x')).toBeNull()
  })

  it('no con teclas modificadoras, al repetir ni escribiendo', () => {
    expect(key('s', { metaKey: true })).toBeNull()
    expect(key('s', { ctrlKey: true })).toBeNull()
    expect(key('.', { altKey: true })).toBeNull()
    expect(key('s', { repeat: true })).toBeNull()
    const input = document.createElement('input')
    const editable = document.createElement('div')
    editable.setAttribute('contenteditable', 'true')
    const inside = document.createElement('span')
    editable.append(inside)
    expect(key('s', {}, input)).toBeNull()
    expect(key('.', {}, inside)).toBeNull()
  })
})

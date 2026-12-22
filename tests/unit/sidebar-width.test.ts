import { describe, expect, it } from 'vitest'
import {
  clampSidebarWidth,
  DEFAULT_SIDEBAR_WIDTH,
  effectiveSidebarWidth,
  MAX_SIDEBAR_WIDTH,
  MIN_SIDEBAR_WIDTH,
  parseSidebarWidth
} from '../../src/renderer/src/lib/sidebar-width'

describe('parseSidebarWidth', () => {
  it('usa el valor guardado si es válido', () => {
    expect(parseSidebarWidth('400')).toBe(400)
    expect(parseSidebarWidth('160')).toBe(160)
    expect(parseSidebarWidth('312.5')).toBe(312.5)
  })

  it('vuelve al valor por defecto con valores no válidos', () => {
    for (const raw of [null, '', '  ', 'abc', 'NaN', 'Infinity', '-300', '50', '159.9'])
      expect(parseSidebarWidth(raw)).toBe(DEFAULT_SIDEBAR_WIDTH)
  })

  it('recorta al máximo un valor guardado demasiado grande', () => {
    expect(parseSidebarWidth('900')).toBe(MAX_SIDEBAR_WIDTH)
  })
})

describe('clampSidebarWidth', () => {
  it('deja el ancho entre el mínimo y el máximo, redondeado', () => {
    expect(clampSidebarWidth(300.4)).toBe(300)
    expect(clampSidebarWidth(100)).toBe(MIN_SIDEBAR_WIDTH)
    expect(clampSidebarWidth(800)).toBe(MAX_SIDEBAR_WIDTH)
  })

  it('con un valor no numérico devuelve el de respaldo', () => {
    expect(clampSidebarWidth(NaN, 400)).toBe(400)
    expect(clampSidebarWidth(Infinity)).toBe(DEFAULT_SIDEBAR_WIDTH)
  })
})

describe('effectiveSidebarWidth', () => {
  it('respeta el guardado si cabe', () => {
    expect(effectiveSidebarWidth(400, 1400)).toBe(400)
  })

  it('deja al menos 320 px a la zona principal', () => {
    expect(effectiveSidebarWidth(600, 700)).toBe(380)
  })

  it('no pasa del máximo aunque la ventana sea ancha', () => {
    expect(effectiveSidebarWidth(900, 2560)).toBe(MAX_SIDEBAR_WIDTH)
  })

  it('no baja del mínimo', () => {
    expect(effectiveSidebarWidth(100, 1400)).toBe(MIN_SIDEBAR_WIDTH)
  })

  it('en una ventana más estrecha que 480 px gana el mínimo', () => {
    expect(effectiveSidebarWidth(288, 400)).toBe(MIN_SIDEBAR_WIDTH)
    expect(effectiveSidebarWidth(288, 480)).toBe(MIN_SIDEBAR_WIDTH)
  })
})

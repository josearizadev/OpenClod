/*!
 * Basado en liquid-glass.js (https://github.com/deepika-builds/liquid-glass), licencia MIT:
 *
 * Copyright (c) 2026 Deepika Rao
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of this software
 * and associated documentation files (the "Software"), to deal in the Software without
 * restriction, including without limitation the rights to use, copy, modify, merge, publish,
 * distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
 * Software is furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all copies or
 * substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING
 * BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
 * NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
 * DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 */

/**
 * Cristal líquido: el elemento refracta lo que tiene detrás en su borde (abombado con una leve
 * franja prismática) y deja el interior legible.
 *
 * Un mapa de desplazamiento dibujado en canvas (rampa roja izquierda→derecha para X, azul
 * arriba→abajo para Y, interior neutralizado con un rectángulo gris difuminado) se carga con
 * `feImage` en un filtro SVG que desplaza cada canal con una escala algo distinta; el filtro se
 * aplica con `backdrop-filter: url(#id)`. Solo Chromium lo admite; si no, cristal esmerilado.
 */

const SVG_NS = 'http://www.w3.org/2000/svg'
let uid = 0
let defs: SVGDefsElement | null = null
let support: boolean | null = null

export interface LiquidGlassOptions {
  /** Fuerza del desplazamiento; negativo = abombado que aumenta (−60 sutil … −180 exagerado). */
  scale: number
  /** Diferencia de escala entre canales (franja prismática); 0 la quita. */
  chroma: number
  /** Margen interior neutro, en fracción del lado menor. */
  border: number
  /** Suavidad (px) de la curvatura del borde en el mapa. */
  mapBlur: number
  /** Desenfoque (px) de lo que hay detrás. */
  blur: number
  /** Saturación de lo que hay detrás. */
  saturate: number
  /** Desenfoque (px) donde no hay refracción. */
  fallbackBlur: number
}

export interface LiquidGlass {
  refresh: () => void
  destroy: () => void
}

const DEFAULTS: LiquidGlassOptions = {
  scale: -112,
  chroma: 6,
  border: 0.07,
  mapBlur: 12,
  blur: 3,
  saturate: 1.5,
  fallbackBlur: 16
}

/** ¿Admite el navegador filtros SVG en `backdrop-filter`? (Chromium sí; Safari y Firefox, no). */
export function liquidGlassSupported(): boolean {
  if (support !== null) return support
  const ua = navigator.userAgent
  const safari = /Safari/.test(ua) && !/Chrome|Chromium|Edg/.test(ua)
  support =
    !safari &&
    !/Firefox/.test(ua) &&
    CSS.supports('backdrop-filter', 'url(#lg)') &&
    typeof CanvasRenderingContext2D.prototype.roundRect === 'function'
  return support
}

function ensureDefs(): SVGDefsElement {
  if (defs?.isConnected) return defs
  const svg = document.createElementNS(SVG_NS, 'svg')
  // Tamaño 0 y no `display: none`: con `display: none` el `feImage` no carga.
  svg.setAttribute('width', '0')
  svg.setAttribute('height', '0')
  svg.setAttribute('aria-hidden', 'true')
  svg.style.position = 'absolute'
  svg.style.pointerEvents = 'none'
  defs = document.createElementNS(SVG_NS, 'defs')
  svg.appendChild(defs)
  document.body.appendChild(svg)
  return defs
}

function makeMap(w: number, h: number, radius: number, o: LiquidGlassOptions): string {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return ''

  const gx = ctx.createLinearGradient(0, 0, w, 0)
  gx.addColorStop(0, 'rgb(0,0,0)')
  gx.addColorStop(1, 'rgb(255,0,0)')
  ctx.fillStyle = gx
  ctx.fillRect(0, 0, w, h)

  const gy = ctx.createLinearGradient(0, 0, 0, h)
  gy.addColorStop(0, 'rgb(0,0,0)')
  gy.addColorStop(1, 'rgb(0,0,255)')
  ctx.globalCompositeOperation = 'difference'
  ctx.fillStyle = gy
  ctx.fillRect(0, 0, w, h)

  // Interior neutro (gris 128): la refracción queda en una banda junto al borde.
  ctx.globalCompositeOperation = 'source-over'
  const inset = o.border * Math.min(w, h)
  ctx.filter = `blur(${o.mapBlur}px)`
  ctx.fillStyle = 'rgba(128,128,128,0.93)'
  ctx.beginPath()
  ctx.roundRect(inset, inset, w - inset * 2, h - inset * 2, Math.max(radius - inset, 2))
  ctx.fill()
  ctx.filter = 'none'
  return canvas.toDataURL()
}

function svgNode<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag)
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value))
  return node
}

/** Tres desplazamientos a escalas escalonadas, un canal cada uno, recombinados con `screen`. */
function buildFilter(
  id: string,
  scales: number[]
): { filter: SVGFilterElement; image: SVGFEImageElement } {
  const filter = svgNode('filter', { id, x: 0, y: 0, width: '100%', height: '100%' })
  // Imprescindible: en linearRGB el gris neutro 128 deja de serlo y todo el fondo se desplaza.
  filter.setAttribute('color-interpolation-filters', 'sRGB')
  const image = svgNode('feImage', { x: 0, y: 0, result: 'map', preserveAspectRatio: 'none' })
  filter.appendChild(image)

  const keep = [
    '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0',
    '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0',
    '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0'
  ]
  scales.forEach((scale, i) => {
    filter.appendChild(
      svgNode('feDisplacementMap', {
        in: 'SourceGraphic',
        in2: 'map',
        scale,
        xChannelSelector: 'R',
        yChannelSelector: 'B',
        result: `d${i}`
      })
    )
    filter.appendChild(
      svgNode('feColorMatrix', {
        in: `d${i}`,
        type: 'matrix',
        values: keep[i] ?? '',
        result: `c${i}`
      })
    )
  })
  filter.appendChild(svgNode('feBlend', { in: 'c0', in2: 'c1', mode: 'screen', result: 'c01' }))
  filter.appendChild(svgNode('feBlend', { in: 'c01', in2: 'c2', mode: 'screen' }))
  ensureDefs().appendChild(filter)
  return { filter, image }
}

function cornerRadius(target: HTMLElement, w: number, h: number): number {
  const raw = getComputedStyle(target).borderTopLeftRadius || '0px'
  const value = parseFloat(raw) || 0
  return raw.trim().endsWith('%') ? (value / 100) * Math.min(w, h) : value
}

/** Aplica el cristal líquido a `target`. `destroy()` lo quita y libera el filtro. */
export function liquidGlass(
  target: HTMLElement,
  opts: Partial<LiquidGlassOptions> = {}
): LiquidGlass {
  const o: LiquidGlassOptions = { ...DEFAULTS, ...opts }

  if (!liquidGlassSupported()) {
    target.style.backdropFilter = `blur(${o.fallbackBlur}px) saturate(${o.saturate})`
    return { refresh: () => {}, destroy: () => void (target.style.backdropFilter = '') }
  }

  const id = `lg-filter-${++uid}`
  const parts = buildFilter(id, [o.scale, o.scale + o.chroma, o.scale + 2 * o.chroma])

  // El mapa solo se rehace si cambia el tamaño (moverse no lo necesita).
  let size = ''
  function refresh(): void {
    const w = target.offsetWidth
    const h = target.offsetHeight
    if (!w || !h || size === `${w}x${h}`) return
    size = `${w}x${h}`
    parts.image.setAttribute('href', makeMap(w, h, cornerRadius(target, w, h), o))
    parts.image.setAttribute('width', String(w))
    parts.image.setAttribute('height', String(h))
  }

  refresh()
  const refracting = `url(#${id}) blur(${o.blur}px) saturate(${o.saturate})`
  const frosted = `blur(${o.blur}px) saturate(${o.saturate})`
  target.style.backdropFilter = refracting

  let timer: ReturnType<typeof setTimeout> | undefined
  const observer = new ResizeObserver(() => {
    clearTimeout(timer)
    timer = setTimeout(refresh, 120)
  })
  observer.observe(target)

  // Si un contenedor con scroll recorta el elemento, Chromium recorta también la región del
  // filtro: el mapa (hecho para el elemento entero) se aplica a la franja visible y la llena de
  // rayas de colores. Mientras no se vea entero, solo cristal esmerilado.
  const visibility = new IntersectionObserver(
    (entries) => {
      const entry = entries[entries.length - 1]
      if (!entry) return
      target.style.backdropFilter = entry.intersectionRatio >= 0.995 ? refracting : frosted
    },
    { threshold: [0, 0.995, 1] }
  )
  visibility.observe(target)

  return {
    refresh,
    destroy: () => {
      observer.disconnect()
      visibility.disconnect()
      clearTimeout(timer)
      parts.filter.remove()
      target.style.backdropFilter = ''
    }
  }
}

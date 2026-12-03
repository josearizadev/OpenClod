/**
 * Movimiento de la interfaz: lo que aparece o desaparece crece o encoge en su eje (alto o ancho)
 * mientras se funde y se desplaza un poco, para que nada «salte». Con «reducir movimiento» del
 * sistema no se anima.
 */

/** Curvas: salida suave al aparecer, entrada rápida al irse. Sin rebotes. */
export const EASE_OUT = 'cubic-bezier(0.16, 1, 0.3, 1)'
export const EASE_IN = 'cubic-bezier(0.4, 0, 1, 1)'

export function reducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
  )
}

/** Duración según el tamaño: lo grande tarda algo más, sin pasar de 300 ms. */
export function sizeDuration(size: number, leaving = false): number {
  const ms = Math.min(300, Math.max(160, 160 + size * 0.12))
  return Math.round(leaving ? ms * 0.75 : ms)
}

export type Axis = 'y' | 'x'

export interface SizeMotion {
  /** Eje que crece: `y` (alto, por defecto) o `x` (ancho). */
  axis?: Axis
  /** Transformación de partida (al aparecer) y de llegada (al irse). */
  from?: string
}

type Hook = (el: Element, done: () => void) => void

const running = new WeakMap<Element, Animation>()

function props(axis: Axis): {
  size: 'height' | 'width'
  box:
    | ('paddingTop' | 'paddingBottom' | 'marginTop' | 'marginBottom')[]
    | ('paddingLeft' | 'paddingRight' | 'marginLeft' | 'marginRight')[]
} {
  return axis === 'y'
    ? { size: 'height', box: ['paddingTop', 'paddingBottom', 'marginTop', 'marginBottom'] }
    : { size: 'width', box: ['paddingLeft', 'paddingRight', 'marginLeft', 'marginRight'] }
}

function animate(el: HTMLElement, entering: boolean, options: SizeMotion, done: () => void): void {
  running.get(el)?.cancel()
  if (reducedMotion() || typeof el.animate !== 'function') return done()
  const axis = options.axis ?? 'y'
  const { size, box } = props(axis)
  const style = getComputedStyle(el)
  const full = axis === 'y' ? el.getBoundingClientRect().height : el.getBoundingClientRect().width
  const open: Keyframe = { [size]: `${full}px`, opacity: 1, transform: 'none' }
  const shut: Keyframe = {
    [size]: '0px',
    opacity: 0,
    transform: options.from ?? (axis === 'y' ? 'translateY(-4px)' : 'translateX(-6px)')
  }
  for (const key of box) {
    open[key] = style[key]
    shut[key] = '0px'
  }
  // Un mínimo (p. ej. `min-width` de las pestañas) impediría llegar a 0: también se anima.
  const min = axis === 'y' ? 'minHeight' : 'minWidth'
  open[min] = style[min]
  shut[min] = '0px'
  const previousOverflow = el.style.overflow
  el.style.overflow = 'hidden'
  const animation = el.animate(entering ? [shut, open] : [open, shut], {
    duration: sizeDuration(full, !entering),
    easing: entering ? EASE_OUT : EASE_IN,
    fill: entering ? 'none' : 'forwards'
  })
  running.set(el, animation)
  const finish = (): void => {
    if (running.get(el) === animation) running.delete(el)
    el.style.overflow = previousOverflow
    done()
  }
  animation.onfinish = finish
  animation.oncancel = () => {
    el.style.overflow = previousOverflow
  }
}

/** Ganchos para `<Transition>`/`<TransitionGroup>` con `:css="false"`. */
export function sizeHooks(options: SizeMotion = {}): {
  onEnter: Hook
  onLeave: Hook
  onEnterCancelled: (el: Element) => void
  onLeaveCancelled: (el: Element) => void
} {
  return {
    onEnter: (el, done) => animate(el as HTMLElement, true, options, done),
    onLeave: (el, done) => animate(el as HTMLElement, false, options, done),
    onEnterCancelled: (el) => running.get(el)?.cancel(),
    onLeaveCancelled: (el) => running.get(el)?.cancel()
  }
}

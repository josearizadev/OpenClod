import { onBeforeUnmount, watch } from 'vue'
import { liquidGlass, type LiquidGlass, type LiquidGlassOptions } from '../lib/liquid-glass'
import { useUiStore } from '../stores/ui'

/** Tarjetas, secciones, compositor y diálogos (`.spot`) y contenido de menús y popovers. */
const CARD = '.spot'
const FLOATING = '[data-reka-popper-content-wrapper] > *'
const SELECTOR = `${CARD}, ${FLOATING}`

/** Más grande que esto, la refracción cuesta demasiado: se queda en cristal esmerilado (CSS). */
const MAX_WIDTH = 1200
const MAX_HEIGHT = 900

/**
 * Tarjetas: la refracción del original. Flotantes (modales, menús): más desenfoque, porque van sobre
 * texto. El menú de clic derecho (`.glass-clear`): cristal claro, casi como una tarjeta.
 */
const CARD_OPTIONS: Partial<LiquidGlassOptions> = { scale: -112, chroma: 6, blur: 3, saturate: 1.5 }
const FLOATING_OPTIONS: Partial<LiquidGlassOptions> = {
  scale: -90,
  chroma: 5,
  blur: 14,
  saturate: 1.8,
  mapBlur: 10
}
const CLEAR_OPTIONS: Partial<LiquidGlassOptions> = {
  scale: -112,
  chroma: 6,
  blur: 4,
  saturate: 1.8,
  mapBlur: 10
}

/**
 * Tema Liquid Glass: aplica el cristal líquido a cada tarjeta o flotante que aparezca en la página
 * (un `MutationObserver` sobre `body`) y lo retira de los que desaparecen. Al salir del tema quita
 * todos los filtros.
 */
export function useLiquidGlass(): void {
  const ui = useUiStore()
  const active = new Map<HTMLElement, LiquidGlass>()
  let observer: MutationObserver | null = null

  function apply(el: HTMLElement): void {
    if (active.has(el)) return
    if (el.offsetWidth > MAX_WIDTH || el.offsetHeight > MAX_HEIGHT) return
    const options = el.matches(CARD)
      ? CARD_OPTIONS
      : el.classList.contains('glass-clear')
        ? CLEAR_OPTIONS
        : FLOATING_OPTIONS
    active.set(el, liquidGlass(el, options))
  }

  function scan(root: ParentNode): void {
    if (root instanceof HTMLElement && root.matches(SELECTOR)) apply(root)
    for (const el of root.querySelectorAll<HTMLElement>(SELECTOR)) apply(el)
  }

  function sweep(): void {
    for (const [el, glass] of active)
      if (!el.isConnected) {
        glass.destroy()
        active.delete(el)
      }
  }

  function start(): void {
    if (observer) return
    // Tras pintar: los menús y diálogos miden ya su tamaño final.
    requestAnimationFrame(() => scan(document.body))
    observer = new MutationObserver((records) => {
      for (const record of records)
        for (const node of record.addedNodes) if (node instanceof HTMLElement) scan(node)
      sweep()
    })
    observer.observe(document.body, { childList: true, subtree: true })
  }

  function stop(): void {
    observer?.disconnect()
    observer = null
    for (const glass of active.values()) glass.destroy()
    active.clear()
  }

  watch(
    () => ui.skin,
    (skin) => (skin === 'glass' ? start() : stop()),
    { immediate: true }
  )
  onBeforeUnmount(stop)
}

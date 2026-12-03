import { onBeforeUnmount, onMounted } from 'vue'

/**
 * Brillo que sigue al ratón en el tema Liquid Glass: un único escuchador pasivo para toda la app escribe la
 * posición del cursor (`--x`, `--y`) en la tarjeta `.spot` que tiene debajo. El halo y la trama
 * los pinta glass.css. En el tema Clásico y con entrada táctil no hace nada.
 */
export function useSpotlight(): void {
  function onMove(event: PointerEvent): void {
    if (event.pointerType === 'touch') return
    if (document.documentElement.dataset['skin'] !== 'glass') return
    const target = event.target
    if (!(target instanceof Element)) return
    const card = target.closest<HTMLElement>('.spot')
    if (!card) return
    const rect = card.getBoundingClientRect()
    card.style.setProperty('--x', `${event.clientX - rect.left - card.clientLeft}px`)
    card.style.setProperty('--y', `${event.clientY - rect.top - card.clientTop}px`)
  }

  onMounted(() => document.addEventListener('pointermove', onMove, { passive: true }))
  onBeforeUnmount(() => document.removeEventListener('pointermove', onMove))
}

import { onScopeDispose, ref, watch, type Ref } from 'vue'

/**
 * Indica si el texto de un elemento con `truncate` está recortado
 * (`scrollWidth > clientWidth`). Se recalcula al cambiar su tamaño o el texto.
 */
export function useTruncated(el: Ref<HTMLElement | null>, source: () => unknown): Ref<boolean> {
  const truncated = ref(false)

  function measure(): void {
    const node = el.value
    truncated.value = !!node && node.scrollWidth > node.clientWidth
  }

  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)

  watch(
    el,
    (node, old) => {
      if (old) observer?.unobserve(old)
      if (node) observer?.observe(node)
      measure()
    },
    { immediate: true, flush: 'post' }
  )
  watch(source, measure, { flush: 'post' })
  onScopeDispose(() => observer?.disconnect())
  return truncated
}

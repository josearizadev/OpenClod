import { ref, type Ref } from 'vue'
import { draggedSessions, isSessionsDrag, sessionsDrag } from '../lib/session-drag'

/**
 * Zona de la lista donde se pueden soltar sesiones arrastradas. `enabled` decide si acepta en
 * este momento; `onDrop` recibe sus ids. `over`: el arrastre está encima (para resaltarla).
 */
export function useSessionDrop(
  enabled: () => boolean,
  onDrop: (ids: string[]) => void
): {
  over: Ref<boolean>
  handlers: {
    dragenter: (event: DragEvent) => void
    dragover: (event: DragEvent) => void
    dragleave: () => void
    drop: (event: DragEvent) => void
  }
} {
  const over = ref(false)
  // `dragenter`/`dragleave` saltan también al pasar por los hijos: se cuentan.
  let depth = 0
  return {
    over,
    handlers: {
      dragenter(event) {
        if (!enabled() || !isSessionsDrag(event)) return
        event.preventDefault()
        depth += 1
        over.value = true
      },
      dragover(event) {
        if (!enabled() || !isSessionsDrag(event)) return
        event.preventDefault()
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
      },
      dragleave() {
        depth = Math.max(0, depth - 1)
        if (depth === 0) over.value = false
      },
      drop(event) {
        depth = 0
        over.value = false
        // La fila arrastrada puede desmontarse al moverse y no recibir `dragend`.
        sessionsDrag.value = null
        if (!enabled()) return
        const ids = draggedSessions(event)
        if (!ids) return
        event.preventDefault()
        event.stopPropagation()
        onDrop(ids)
      }
    }
  }
}

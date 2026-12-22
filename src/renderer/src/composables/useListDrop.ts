import { ref, watch, type Ref } from 'vue'
import {
  draggedFolders,
  draggedSessions,
  isListDrag,
  listDrag,
  type DragKind
} from '../lib/session-drag'

/** Lo soltado en una zona: ids de sesiones y de carpetas (vacíos si no los acepta). */
export interface ListDrop {
  sessionIds: string[]
  folderIds: string[]
}

/**
 * Zona de la lista donde se pueden soltar sesiones y/o carpetas arrastradas. `accepts` dice qué
 * acepta en este momento (vacío = nada); `onDrop` recibe sus ids. `over`: el arrastre está encima
 * (para resaltarla).
 */
export function useListDrop(
  accepts: () => readonly DragKind[],
  onDrop: (drop: ListDrop) => void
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
  // Si una zona de dentro (una carpeta) recoge el `drop`, esta no recibe ni `drop` ni `dragleave`.
  watch(listDrag, (drag) => {
    if (drag) return
    depth = 0
    over.value = false
  })
  return {
    over,
    handlers: {
      dragenter(event) {
        if (!isListDrag(event, accepts())) return
        event.preventDefault()
        depth += 1
        over.value = true
      },
      dragover(event) {
        if (!isListDrag(event, accepts())) return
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
        listDrag.value = null
        const kinds = accepts()
        if (!isListDrag(event, kinds)) return
        const sessionIds = kinds.includes('sessions') ? (draggedSessions(event) ?? []) : []
        const folderIds = kinds.includes('folders') ? (draggedFolders(event) ?? []) : []
        if (sessionIds.length + folderIds.length === 0) return
        event.preventDefault()
        event.stopPropagation()
        onDrop({ sessionIds, folderIds })
      }
    }
  }
}

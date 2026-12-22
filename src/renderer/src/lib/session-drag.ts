import { ref } from 'vue'

/** Tipo propio de `dataTransfer` al arrastrar sesiones de la lista: JSON con sus ids. */
export const SESSIONS_DRAG_TYPE = 'application/x-openclod-sessions'
/** Igual, al arrastrar carpetas (a una sección de estado). */
export const FOLDERS_DRAG_TYPE = 'application/x-openclod-folders'

/** Lo que se arrastra en la lista. */
export type DragKind = 'sessions' | 'folders'

const TYPES: Record<DragKind, string> = {
  sessions: SESSIONS_DRAG_TYPE,
  folders: FOLDERS_DRAG_TYPE
}

function draggedIds(event: DragEvent, type: string): string[] | null {
  const raw = event.dataTransfer?.getData(type)
  if (!raw) return null
  try {
    const ids: unknown = JSON.parse(raw)
    return Array.isArray(ids) && ids.every((id) => typeof id === 'string') ? ids : null
  } catch {
    return null
  }
}

/** Ids arrastrados, o `null` si no es un arrastre de sesiones (o está mal formado). */
export function draggedSessions(event: DragEvent): string[] | null {
  return draggedIds(event, SESSIONS_DRAG_TYPE)
}

/** Ids de las carpetas arrastradas, o `null` si no es un arrastre de carpetas. */
export function draggedFolders(event: DragEvent): string[] | null {
  return draggedIds(event, FOLDERS_DRAG_TYPE)
}

/** Durante el arrastre solo se ve el tipo, no los datos. */
export function isListDrag(event: DragEvent, kinds: readonly DragKind[]): boolean {
  const types = event.dataTransfer?.types ?? []
  return kinds.some((kind) => types.includes(TYPES[kind]))
}

/**
 * Arrastre en curso en la lista (o `null`): la lista lo usa para marcar dónde se puede soltar.
 * `sessions`/`folders`: qué se arrastra. `inFolder`/`favorite`: alguna de las arrastradas está en
 * una carpeta o es favorita (se puede sacar de ahí soltándola en «Sesiones» o en un estado).
 */
export const listDrag = ref<{
  sessions: boolean
  folders: boolean
  inFolder: boolean
  favorite: boolean
} | null>(null)

/** Borde de una zona de soltar: resaltada encima, discontinua si es destino posible. */
export function dropZoneClass(over: boolean, target: boolean): string {
  return over
    ? 'border-transparent bg-surface-hover ring-1 ring-accent'
    : target
      ? 'border-dashed border-border'
      : 'border-transparent'
}

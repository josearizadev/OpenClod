import type { ComputedRef, InjectionKey } from 'vue'
import type { ListContent } from './sessions-groups'

/** Fila de la lista: carpeta (`f:<id>`) o sesión (`s:<id>`). */
export type RowKey = `f:${string}` | `s:${string}`

export const folderKey = (id: string): RowKey => `f:${id}`
export const sessionKey = (id: string): RowKey => `s:${id}`

/** Orden visible de la lista, que `SessionList` comparte con sus filas (rangos de `Mayús`+clic). */
export const LIST_ORDER: InjectionKey<ComputedRef<RowKey[]>> = Symbol('listOrder')

/** Separa una clave en tipo e id. */
export function parseKey(key: RowKey): { kind: 'folder' | 'session'; id: string } {
  return { kind: key.startsWith('f:') ? 'folder' : 'session', id: key.slice(2) }
}

/**
 * Filas visibles en el orden en que se pintan: cada carpeta y, si está desplegada, sus sesiones;
 * después «Favoritas» y el resto. Una sección plegada no aporta filas.
 */
export function visibleOrder(
  content: ListContent,
  collapsed: { folders: boolean; sessions: boolean }
): RowKey[] {
  const out: RowKey[] = []
  if (!collapsed.folders) {
    for (const group of content.folders) {
      out.push(folderKey(group.folder.id))
      if (!group.folder.collapsed)
        for (const item of group.items) out.push(sessionKey(item.sessionId))
    }
  }
  if (!collapsed.sessions) {
    for (const item of content.sessions.favorites) out.push(sessionKey(item.sessionId))
    for (const item of content.sessions.rest) out.push(sessionKey(item.sessionId))
  }
  return out
}

/** Filas entre `from` y `to` (ambas incluidas, en cualquier sentido); sin `from` visible, solo `to`. */
export function rangeBetween(order: readonly RowKey[], from: RowKey | null, to: RowKey): RowKey[] {
  const a = from ? order.indexOf(from) : -1
  const b = order.indexOf(to)
  if (b === -1) return [to]
  if (a === -1) return [to]
  return order.slice(Math.min(a, b), Math.max(a, b) + 1)
}

export interface SelectionState {
  keys: readonly RowKey[]
  anchor: RowKey | null
}

/**
 * Selección tras un clic, como en el Explorador de Windows:
 * - sin teclas: se vacía y la fila queda de ancla (`handled: false`: el clic abre o pliega);
 * - `Ctrl`: añade o quita la fila, que pasa a ser el ancla;
 * - `Mayús`: el rango entre el ancla y la fila sustituye a la selección (el ancla no cambia);
 * - `Ctrl`+`Mayús`: el rango se añade.
 * `fallbackAnchor` hace de ancla si no hay (la sesión abierta).
 */
export function nextSelection(
  state: SelectionState,
  key: RowKey,
  mods: { ctrl: boolean; shift: boolean },
  order: readonly RowKey[],
  fallbackAnchor: RowKey | null = null
): SelectionState & { handled: boolean } {
  if (mods.shift) {
    const anchor = state.anchor ?? fallbackAnchor
    const range = rangeBetween(order, anchor, key)
    const keys = mods.ctrl ? [...new Set([...state.keys, ...range])] : range
    return { keys, anchor: anchor && order.includes(anchor) ? anchor : key, handled: true }
  }
  if (mods.ctrl) {
    const keys = state.keys.includes(key)
      ? state.keys.filter((k) => k !== key)
      : [...state.keys, key]
    return { keys, anchor: key, handled: true }
  }
  return { keys: [], anchor: key, handled: false }
}

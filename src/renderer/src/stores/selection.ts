import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { t } from '../i18n'
import { folderKey, nextSelection, parseKey, sessionKey, type RowKey } from '../lib/list-order'
import { router } from '../router'
import { useFoldersStore } from './folders'
import { useProjectsStore } from './projects'
import { useSessionsStore } from './sessions'
import { useUiStore } from './ui'

/**
 * Selección de la lista de sesiones, como en el Explorador de Windows: clic normal = abrir o
 * plegar (y vaciar la selección), `Ctrl`+clic = añadir o quitar, `Mayús`+clic = rango. Carpetas y
 * sesiones se seleccionan juntas; las marcas viven en `folders.selected` y `sessions.selected`
 * (los menús y diálogos de sesiones ya trabajan con esa lista) y aquí se coordinan.
 */
export const useSelectionStore = defineStore('selection', () => {
  const sessions = useSessionsStore()
  const folders = useFoldersStore()
  const projects = useProjectsStore()
  const ui = useUiStore()

  const anchor = ref<RowKey | null>(null)

  const keys = computed<RowKey[]>(() => [
    ...folders.selected.map(folderKey),
    ...sessions.selected.map(sessionKey)
  ])
  const count = computed(() => folders.selected.length + sessions.selected.length)
  const hasFolders = computed(() => folders.selected.length > 0)

  function has(key: RowKey): boolean {
    const { kind, id } = parseKey(key)
    return kind === 'folder' ? folders.isSelected(id) : sessions.isSelected(id)
  }

  function set(next: readonly RowKey[]): void {
    const f: string[] = []
    const s: string[] = []
    for (const key of next) {
      const { kind, id } = parseKey(key)
      ;(kind === 'folder' ? f : s).push(id)
    }
    folders.selected = f
    sessions.selected = s
  }

  function clear(): void {
    if (folders.selected.length > 0) folders.selected = []
    if (sessions.selected.length > 0) sessions.selected = []
  }

  /** Sesión abierta: ancla del primer `Mayús`+clic, como al hacer clic en ella. */
  function openKey(): RowKey | null {
    const route = router.currentRoute.value
    return route.name === 'session' ? sessionKey(String(route.params['id'] ?? '')) : null
  }

  /**
   * Clic en una fila. Devuelve `true` si el clic se ha usado para seleccionar: entonces la fila
   * no debe abrirse ni plegarse.
   */
  function click(key: RowKey, event: MouseEvent, order: readonly RowKey[]): boolean {
    const next = nextSelection(
      { keys: keys.value, anchor: anchor.value },
      key,
      { ctrl: event.ctrlKey || event.metaKey, shift: event.shiftKey },
      order,
      openKey()
    )
    anchor.value = next.anchor
    if (next.handled) set(next.keys)
    else clear()
    return next.handled
  }

  /** Clic derecho (o ⋯): en una fila fuera de la selección, el menú es solo suyo. */
  function onContextMenu(key: RowKey): void {
    if (!has(key)) {
      clear()
      anchor.value = key
    }
  }

  function all(order: readonly RowKey[]): void {
    set(order)
  }

  /** Todo lo seleccionado está archivado: el menú ofrece «Desarchivar». */
  const allArchived = computed(
    () =>
      folders.selected.every((id) => folders.byId(id)?.archived) &&
      sessions.selected.every((id) => sessions.items.find((i) => i.sessionId === id)?.hidden)
  )

  /** Todo lo seleccionado es favorito: el menú ofrece «Quitar de favoritas». */
  const allFavorite = computed(
    () =>
      folders.selected.every((id) => folders.byId(id)?.favorite) &&
      sessions.selected.every((id) => sessions.items.find((i) => i.sessionId === id)?.favorite)
  )

  /** Marcar o quitar de favoritas todo lo seleccionado; la selección se mantiene. */
  async function setFavorite(favorite: boolean): Promise<void> {
    for (const id of folders.selected) {
      if (Boolean(folders.byId(id)?.favorite) !== favorite) await folders.setFavorite(id, favorite)
    }
    if (sessions.selected.length > 0) await sessions.setFavoriteMany(sessions.selected, favorite)
  }

  /** Archivar o desarchivar todo lo seleccionado, con un solo aviso y «Deshacer». */
  async function archive(archived: boolean): Promise<void> {
    const folderIds = [...folders.selected]
    const sessionIds = sessions.selected.filter(
      (id) => Boolean(sessions.items.find((i) => i.sessionId === id)?.hidden) !== archived
    )
    clear()
    const changedFolders = await folders.setArchivedMany(folderIds, archived, { toast: false })
    if (sessionIds.length > 0) await sessions.setHiddenMany(sessionIds, archived)
    const n = changedFolders.length + sessionIds.length
    if (n === 0) return
    ui.toast(
      archived ? t('{n} elementos archivados', { n }) : t('{n} elementos desarchivados', { n }),
      {
        action: {
          label: t('Deshacer'),
          run: () => {
            set([...changedFolders.map(folderKey), ...sessionIds.map(sessionKey)])
            void archive(!archived)
          }
        }
      }
    )
  }

  /** Lo que espera la confirmación de «Eliminar…» cuando hay carpetas y sesiones a la vez. */
  const removeRequest = ref<{ folders: string[]; sessions: string[] } | null>(null)

  function askRemove(): void {
    const f = [...folders.selected]
    const s = [...sessions.selected]
    if (f.length > 0 && s.length > 0) removeRequest.value = { folders: f, sessions: s }
    else if (s.length > 0) sessions.askTrash(s)
    else if (f.length > 0) folders.askRemoveMany(f)
  }

  async function confirmRemove(): Promise<void> {
    const request = removeRequest.value
    removeRequest.value = null
    if (!request) return
    clear()
    await sessions.trash(request.sessions)
    await folders.removeMany(request.folders)
  }

  // Cambiar de proyecto o de vista vacía la selección.
  watch(
    () => [projects.activeId, sessions.view],
    () => {
      clear()
      anchor.value = null
    }
  )

  return {
    anchor,
    keys,
    count,
    hasFolders,
    has,
    click,
    onContextMenu,
    all,
    clear,
    allArchived,
    archive,
    allFavorite,
    setFavorite,
    removeRequest,
    askRemove,
    confirmRemove
  }
})

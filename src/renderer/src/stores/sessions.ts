import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import type {
  IndexStatus,
  IndexUpdated,
  SessionListItem,
  SessionMoveResult,
  SessionTrashResult
} from '../../../shared/projects'
import type { ProjectColor, ProjectIcon } from '../../../shared/types'
import { useLiveClock } from '../composables/useLiveClock'
import { t } from '../i18n'
import { applyTagEdit } from '../lib/session-tags'
import { router } from '../router'
import { useProjectsStore } from './projects'
import { useUiStore } from './ui'

/**
 * Lista de sesiones del proyecto activo y estado del índice. Se recarga al
 * cambiar de proyecto y cuando una pasada del índice cambia algo (`index:updated`).
 */
export const useSessionsStore = defineStore('sessions', () => {
  const projects = useProjectsStore()
  const ui = useUiStore()
  const items = ref<SessionListItem[]>([])
  const status = ref<IndexStatus | null>(null)
  /** Hay una carga de la lista en curso. */
  const loading = ref(false)
  /** La lista del proyecto activo ya se pidió al menos una vez. */
  const loaded = ref(false)
  const error = ref<string | null>(null)
  /** «Actualizar» pulsado y aún sin respuesta. */
  const refreshing = ref(false)

  let request = 0
  /** Reloj de la marca «en vivo»: se adelanta al siguiente vencimiento. */
  const clock = useLiveClock(() => items.value.map((i) => i.lastWriteAt))

  async function load(): Promise<void> {
    const projectId = projects.activeId
    const ticket = ++request
    if (!projectId) {
      items.value = []
      loaded.value = false
      return
    }
    loading.value = true
    const result = await window.api.sessions.list(projectId)
    // Una respuesta de un proyecto anterior no pisa la del actual.
    if (ticket !== request) return
    loading.value = false
    loaded.value = true
    if (result.ok) {
      // Marca de rendimiento: primera lista recibida del main.
      if (!performance.getEntriesByName('bitacora:lista-respondida').length) {
        performance.mark('bitacora:lista-respondida')
      }
      items.value = result.data
      error.value = null
      // La selección no conserva entradas que ya no están.
      const present = new Set(result.data.map((i) => i.sessionId))
      if (selected.value.some((id) => !present.has(id)))
        selected.value = selected.value.filter((id) => present.has(id))
    } else {
      error.value = result.error.message
    }
  }

  async function loadStatus(): Promise<void> {
    const result = await window.api.index.status()
    if (result.ok) status.value = result.data
  }

  async function refresh(): Promise<void> {
    refreshing.value = true
    const result = await window.api.index.refresh()
    refreshing.value = false
    if (!result.ok) error.value = result.error.message
  }

  /** Lo llama `App.vue` con cada `index:updated`. */
  function onIndexUpdated(event: IndexUpdated): void {
    status.value = event.status
    if (event.changed) {
      void load()
      void projects.load()
    }
  }

  // Al cambiar de proyecto: lista nueva y, si había una sesión abierta de otro, vuelta al inicio.
  watch(
    () => projects.activeId,
    async (id, previous) => {
      items.value = []
      clearSelection()
      loaded.value = false
      await load()
      const route = router.currentRoute.value
      if (previous !== undefined && route.name === 'session' && id !== previous) {
        const open = String(route.params['id'] ?? '')
        if (!items.value.some((i) => i.sessionId === open)) void router.push('/')
      }
    }
  )

  /** Vista de la lista: lo activo o lo archivado. Preferencia de esta ejecución, no se guarda. */
  const view = ref<'active' | 'archived'>('active')
  /** Se ve lo archivado: la búsqueda lo incluye. */
  const showHidden = computed(() => view.value === 'archived')

  /**
   * Renombrar, favorita o archivar (`hidden`). Recarga la lista; la vista abierta recarga su
   * cabecera al cambiar la lista. `title: null` o vacío vuelve al título calculado.
   */
  async function update(
    sessionId: string,
    patch: {
      title?: string | null
      favorite?: boolean
      hidden?: boolean
      icon?: ProjectIcon | null
      color?: ProjectColor | null
      folderId?: string | null
      tags?: string[]
    }
  ): Promise<SessionListItem | null> {
    // Copia: un array reactivo no se clona por IPC.
    const plain = patch.tags ? { ...patch, tags: [...patch.tags] } : patch
    const result = await window.api.sessions.update({ sessionId, ...plain })
    await load()
    if (!result.ok) {
      error.value = result.error.message
      return null
    }
    return result.data
  }

  /** Sesión que se está renombrando: la app tiene un solo diálogo (`RenameSessionDialog`). */
  const renaming = ref<{ sessionId: string; title: string } | null>(null)

  function startRename(sessionId: string, title: string): void {
    renaming.value = { sessionId, title }
  }

  // --- Selección múltiple y papelera -----------------------------
  /** Sesiones seleccionadas; el modo de seleccionar (clic, `Ctrl`, `Mayús`) está en `selection.ts`. */
  const selected = ref<string[]>([])

  function isSelected(sessionId: string): boolean {
    return selected.value.includes(sessionId)
  }

  function clearSelection(): void {
    selected.value = []
  }

  /** Archivar o desarchivar todas las seleccionadas de una vez. */
  async function setHiddenMany(sessionIds: readonly string[], hidden: boolean): Promise<void> {
    for (const sessionId of sessionIds) {
      const result = await window.api.sessions.update({ sessionId, hidden })
      if (!result.ok) error.value = result.error.message
    }
    // Cambian de grupo (o dejan de verse): la selección ya no tiene sentido.
    clearSelection()
    await load()
  }

  /** Marcar o quitar de favoritas varias a la vez; la selección se mantiene. */
  async function setFavoriteMany(sessionIds: readonly string[], favorite: boolean): Promise<void> {
    for (const sessionId of sessionIds) {
      const result = await window.api.sessions.update({ sessionId, favorite })
      if (!result.ok) error.value = result.error.message
    }
    await load()
  }

  /** Icono y color de varias a la vez (`null` los quita); la selección se mantiene. */
  async function setLookMany(
    sessionIds: readonly string[],
    look: { icon: ProjectIcon | null; color: ProjectColor | null }
  ): Promise<void> {
    for (const sessionId of sessionIds) {
      const result = await window.api.sessions.update({ sessionId, ...look })
      if (!result.ok) error.value = result.error.message
    }
    await load()
  }

  /** Meter en una carpeta (o sacar con `null`) varias a la vez. */
  async function setFolderMany(
    sessionIds: readonly string[],
    folderId: string | null
  ): Promise<void> {
    let failure: string | null = null
    for (const sessionId of sessionIds) {
      const result = await window.api.sessions.update({ sessionId, folderId })
      if (!result.ok) failure = result.error.message
    }
    // Aviso y no error de la lista: la recarga de abajo lo borraría (p. ej. carpeta archivada).
    if (failure) ui.toast(failure, { tone: 'danger' })
    // Cambian de sitio en la lista: la selección ya no tiene sentido.
    clearSelection()
    await load()
  }

  /**
   * Edición de etiquetas de varias a la vez: `initial` son las comunes que vio el diálogo y
   * `edited` cómo quedaron; cada sesión conserva las suyas propias. Avisa si alguna se recortó.
   */
  async function setTagsMany(
    sessionIds: readonly string[],
    initial: readonly string[],
    edited: readonly string[]
  ): Promise<void> {
    let failure: string | null = null
    let trimmed = 0
    for (const sessionId of sessionIds) {
      const current = items.value.find((i) => i.sessionId === sessionId)?.tags
      const next = applyTagEdit(current, initial, edited)
      if (next.trimmed) trimmed++
      const result = await window.api.sessions.update({ sessionId, tags: next.tags })
      if (!result.ok) failure = result.error.message
    }
    if (failure) ui.toast(failure, { tone: 'danger' })
    else if (trimmed > 0)
      ui.toast(
        t('{n} sesiones tenían más de 10 etiquetas: se guardaron las 10 primeras', { n: trimmed })
      )
    await load()
  }

  /** Entradas que esperan «Etiquetas…» (un solo diálogo, en `App.vue`). */
  const tagsRequest = ref<string[] | null>(null)
  /** Etiquetas de partida de una sola sesión que quizá no está en `items` (cabecera). */
  const tagsSeed = ref<string[] | undefined>(undefined)

  function askTags(sessionIds: readonly string[], current?: readonly string[]): void {
    if (sessionIds.length === 0) return
    tagsSeed.value = current ? [...current] : undefined
    tagsRequest.value = [...sessionIds]
  }

  // --- Filtro por etiqueta y estado ------------------------------
  /** Etiquetas marcadas (claves `tagKey`) por proyecto; solo en memoria. */
  const tagFilters = ref<Record<string, string[]>>({})
  const filterKeys = computed(() => tagFilters.value[projects.activeId ?? ''] ?? [])

  function setFilterKeys(keys: readonly string[]): void {
    const id = projects.activeId
    if (!id) return
    const next = { ...tagFilters.value }
    if (keys.length > 0) next[id] = [...keys]
    else delete next[id]
    tagFilters.value = next
  }

  function toggleFilterTag(key: string): void {
    const keys = filterKeys.value
    setFilterKeys(keys.includes(key) ? keys.filter((k) => k !== key) : [...keys, key])
  }

  /**
   * Estados marcados (id o `NO_STATUS`) por proyecto; solo en memoria. Sin filtrar: los que ya no
   * existen los quita `statuses.filterKeys`.
   */
  const statusFilters = ref<Record<string, string[]>>({})
  const statusFilter = computed(() => statusFilters.value[projects.activeId ?? ''] ?? [])

  function setFilterStatuses(keys: readonly string[]): void {
    const id = projects.activeId
    if (!id) return
    const next = { ...statusFilters.value }
    if (keys.length > 0) next[id] = [...keys]
    else delete next[id]
    statusFilters.value = next
  }

  function toggleFilterStatus(key: string): void {
    const keys = statusFilter.value
    setFilterStatuses(keys.includes(key) ? keys.filter((k) => k !== key) : [...keys, key])
  }

  /** Quita el filtro entero: etiquetas y estados. */
  function clearFilter(): void {
    setFilterKeys([])
    setFilterStatuses([])
  }

  /** Entradas que esperan «Personalizar…» (un solo diálogo, en `App.vue`). */
  const lookRequest = ref<string[] | null>(null)

  function askLook(sessionIds: readonly string[]): void {
    if (sessionIds.length > 0) lookRequest.value = [...sessionIds]
  }

  /** Entradas que esperan la confirmación de «Eliminar…» (un solo diálogo, en `App.vue`). */
  const trashRequest = ref<string[] | null>(null)

  function askTrash(sessionIds: readonly string[]): void {
    if (sessionIds.length > 0) trashRequest.value = [...sessionIds]
  }

  /** Entradas que esperan elegir destino en «Mover a proyecto…» (un solo diálogo, en `App.vue`). */
  const moveRequest = ref<string[] | null>(null)

  function askMove(sessionIds: readonly string[]): void {
    if (sessionIds.length > 0) moveRequest.value = [...sessionIds]
  }

  /** Mueve a otro proyecto; el main ya ha refrescado el índice al responder. */
  async function move(
    sessionIds: readonly string[],
    projectId: string
  ): Promise<SessionMoveResult | null> {
    const result = await window.api.sessions.move([...sessionIds], projectId)
    if (!result.ok) {
      error.value = result.error.message
      return null
    }
    const gone = new Set(result.data.moved)
    selected.value = selected.value.filter((id) => !gone.has(id))
    await load()
    return result.data
  }

  /** Mueve a la papelera; el main ya ha refrescado el índice al responder. */
  async function trash(sessionIds: readonly string[]): Promise<SessionTrashResult | null> {
    const result = await window.api.sessions.trash([...sessionIds])
    if (!result.ok) {
      error.value = result.error.message
      return null
    }
    const gone = new Set(result.data.trashed)
    selected.value = selected.value.filter((id) => !gone.has(id))
    await load()
    // Si la sesión abierta era de una conversación eliminada, a la bienvenida.
    const route = router.currentRoute.value
    if (gone.size > 0 && route.name === 'session') {
      const open = await window.api.sessions.get(String(route.params['id'] ?? ''))
      if (open.ok && open.data === null) void router.push('/')
    }
    return result.data
  }

  return {
    selected,
    isSelected,
    clearSelection,
    setHiddenMany,
    setFavoriteMany,
    setLookMany,
    setFolderMany,
    setTagsMany,
    tagsRequest,
    tagsSeed,
    askTags,
    filterKeys,
    setFilterKeys,
    toggleFilterTag,
    statusFilter,
    toggleFilterStatus,
    clearFilter,
    lookRequest,
    askLook,
    trashRequest,
    askTrash,
    moveRequest,
    askMove,
    move,
    trash,
    items,
    clock,
    status,
    view,
    showHidden,
    update,
    renaming,
    startRename,
    loading,
    loaded,
    error,
    refreshing,
    load,
    loadStatus,
    refresh,
    onIndexUpdated
  }
})

import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { tagKey } from '../../../shared/folder-tags'
import type { ProjectColor, ProjectIcon, SessionFolder } from '../../../shared/types'
import { t } from '../i18n'
import { router } from '../router'
import { useProjectsStore } from './projects'
import { useSessionsStore } from './sessions'
import { useUiStore } from './ui'

/**
 * Carpetas de sesiones del proyecto activo (datos propios en `state.json`). Se recargan al
 * cambiar de proyecto y con la lista de sesiones. También guarda la carpeta en la que nacerá la
 * próxima sesión nueva y qué carpeta hay que enseñar (búsqueda).
 */
export const useFoldersStore = defineStore('folders', () => {
  const projects = useProjectsStore()
  const sessions = useSessionsStore()
  const ui = useUiStore()

  const items = ref<SessionFolder[]>([])
  const error = ref<string | null>(null)
  let ticket = 0

  // --- Selección múltiple --------------------------------------------
  // Excluye la de sesiones: quien empieza una selección vacía la otra.
  const selected = ref<string[]>([])
  /** Última carpeta marcada: un extremo del rango de `Mayús+clic`. */
  let anchor: string | null = null
  const selecting = computed(() => selected.value.length > 0)

  function isSelected(id: string): boolean {
    return selected.value.includes(id)
  }

  function toggleSelect(id: string): void {
    selected.value = isSelected(id)
      ? selected.value.filter((x) => x !== id)
      : [...selected.value, id]
    anchor = id
  }

  /** `order`: ids de las carpetas en el orden en que se ven en la lista. */
  function selectRange(id: string, order: readonly string[]): void {
    const from = anchor ? order.indexOf(anchor) : -1
    const to = order.indexOf(id)
    if (from === -1 || to === -1) return toggleSelect(id)
    const range = order.slice(Math.min(from, to), Math.max(from, to) + 1)
    selected.value = [...new Set([...selected.value, ...range])]
  }

  function selectAll(order: readonly string[]): void {
    selected.value = [...order]
  }

  function clearSelection(): void {
    selected.value = []
    anchor = null
  }

  async function load(): Promise<void> {
    const projectId = projects.activeId
    const mine = ++ticket
    if (!projectId) {
      items.value = []
      return
    }
    const result = await window.api.folders.list(projectId)
    if (mine !== ticket) return
    if (result.ok) {
      items.value = result.data
      error.value = null
      // La selección no conserva carpetas que ya no están.
      const present = new Set(result.data.map((f) => f.id))
      if (selected.value.some((id) => !present.has(id)))
        selected.value = selected.value.filter((id) => present.has(id))
    } else {
      error.value = result.error.message
    }
  }

  watch(
    () => projects.activeId,
    () => {
      items.value = []
      clearSelection()
      void load()
    },
    { immediate: true }
  )
  // La lista de sesiones se recarga tras cada cambio: las carpetas con ella.
  watch(
    () => sessions.items,
    () => void load()
  )

  function byId(id: string | null | undefined): SessionFolder | null {
    return id ? (items.value.find((f) => f.id === id) ?? null) : null
  }

  /** Carpetas no archivadas: las únicas que admiten sesiones. */
  const active = computed(() => items.value.filter((f) => !f.archived))

  /** Etiquetas usadas en las carpetas del proyecto, sin duplicados; las más usadas primero. */
  const projectTags = computed(() => {
    const seen = new Map<string, { tag: string; count: number }>()
    for (const folder of items.value) {
      for (const tag of folder.tags ?? []) {
        const key = tagKey(tag)
        const entry = seen.get(key)
        if (entry) entry.count += 1
        else seen.set(key, { tag, count: 1 })
      }
    }
    return [...seen.values()]
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
      .map((e) => e.tag)
  })

  function fail(message: string): void {
    error.value = message
    ui.toast(message, { tone: 'danger' })
  }

  async function create(input: {
    name: string
    icon?: ProjectIcon | null
    color?: ProjectColor | null
    context?: string
    tags?: string[]
  }): Promise<SessionFolder | null> {
    const projectId = projects.activeId
    if (!projectId) return null
    const result = await window.api.folders.create({
      projectId,
      name: input.name,
      ...(input.icon ? { icon: input.icon } : {}),
      ...(input.color ? { color: input.color } : {}),
      ...(input.context ? { context: input.context } : {}),
      ...(input.tags && input.tags.length > 0 ? { tags: [...input.tags] } : {})
    })
    if (!result.ok) {
      fail(result.error.message)
      return null
    }
    await load()
    return result.data
  }

  async function update(input: {
    id: string
    name?: string
    icon?: ProjectIcon | null
    color?: ProjectColor | null
    context?: string
    collapsed?: boolean
    archived?: boolean
    tags?: string[]
  }): Promise<boolean> {
    // Copia: un array reactivo no se puede clonar para el IPC.
    const result = await window.api.folders.update(
      input.tags ? { ...input, tags: [...input.tags] } : input
    )
    if (!result.ok) {
      fail(result.error.message)
      await load()
      return false
    }
    items.value = items.value.map((f) => (f.id === input.id ? result.data : f))
    return true
  }

  /** Plegar o desplegar: se cambia al momento y se guarda después. */
  function toggle(id: string): void {
    const folder = byId(id)
    if (!folder) return
    const collapsed = !folder.collapsed
    items.value = items.value.map((f) => {
      if (f.id !== id) return f
      const next = { ...f }
      if (collapsed) next.collapsed = true
      else delete next.collapsed
      return next
    })
    void update({ id, collapsed })
  }

  /** Archivar o desarchivar, con aviso y «Deshacer». Las sesiones no cambian. */
  async function setArchived(id: string, archived: boolean): Promise<void> {
    const ok = await update({ id, archived })
    if (!ok) return
    if (archived && nextFolderId.value === id) nextFolderId.value = null
    await sessions.load()
    ui.toast(archived ? t('Carpeta archivada') : t('Carpeta desarchivada'), {
      action: { label: t('Deshacer'), run: () => void setArchived(id, !archived) }
    })
  }

  function archive(id: string): Promise<void> {
    return setArchived(id, true)
  }

  function unarchive(id: string): Promise<void> {
    return setArchived(id, false)
  }

  async function remove(id: string): Promise<void> {
    const result = await window.api.folders.remove(id)
    if (!result.ok) return fail(result.error.message)
    if (nextFolderId.value === id) nextFolderId.value = null
    await sessions.load()
    await load()
  }

  /** Archivar o desarchivar varias de una vez, con un solo aviso y «Deshacer». */
  async function setArchivedMany(ids: readonly string[], archived: boolean): Promise<void> {
    const changed: string[] = []
    for (const id of ids) {
      if (Boolean(byId(id)?.archived) === archived) continue
      const result = await window.api.folders.update({ id, archived })
      if (!result.ok) {
        fail(result.error.message)
        continue
      }
      changed.push(id)
      if (archived && nextFolderId.value === id) nextFolderId.value = null
    }
    await load()
    await sessions.load()
    if (changed.length === 0) return
    const n = changed.length
    const label = archived
      ? n === 1
        ? t('Carpeta archivada')
        : t('{n} carpetas archivadas', { n })
      : n === 1
        ? t('Carpeta desarchivada')
        : t('{n} carpetas desarchivadas', { n })
    ui.toast(label, {
      action: { label: t('Deshacer'), run: () => void setArchivedMany(changed, !archived) }
    })
  }

  /** Eliminar varias (ya confirmado). Sus sesiones vuelven a la lista del proyecto. */
  async function removeMany(ids: readonly string[]): Promise<void> {
    for (const id of ids) {
      const result = await window.api.folders.remove(id)
      if (!result.ok) {
        fail(result.error.message)
        continue
      }
      if (nextFolderId.value === id) nextFolderId.value = null
    }
    // `load()` quita de la selección las que ya no están.
    await sessions.load()
    await load()
  }

  // --- Diálogos ------------------------------------------------------
  /** Carpeta que se edita, `'new'` para crear una, o `null`. */
  const editing = ref<SessionFolder | 'new' | null>(null)
  /** Sesiones que se meterán en la carpeta que se cree con el diálogo. */
  const createWith = ref<string[]>([])
  /** Carpeta que espera la confirmación de «Eliminar…». */
  const removing = ref<SessionFolder | null>(null)
  /** Carpetas seleccionadas que esperan la confirmación de «Eliminar…». */
  const removingMany = ref<string[] | null>(null)

  function askRemoveMany(ids: readonly string[]): void {
    if (ids.length === 1) removing.value = byId(ids[0])
    else if (ids.length > 1) removingMany.value = [...ids]
  }

  function startCreate(sessionIds: readonly string[] = []): void {
    createWith.value = [...sessionIds]
    editing.value = 'new'
  }

  function startEdit(folder: SessionFolder): void {
    editing.value = folder
  }

  // --- Sesión nueva en una carpeta ----------------------------------
  /** Carpeta de la próxima sesión nueva (bienvenida). Se olvida al cambiar de proyecto. */
  const nextFolderId = ref<string | null>(null)
  /** Solo si sigue activa: una carpeta archivada no admite sesiones nuevas. */
  const nextFolder = computed(() => {
    const folder = byId(nextFolderId.value)
    return folder && !folder.archived ? folder : null
  })
  watch(
    () => projects.activeId,
    () => (nextFolderId.value = null)
  )

  function newSessionIn(folderId: string): void {
    nextFolderId.value = folderId
    void router.push('/')
  }

  // --- Mostrar una carpeta (búsqueda) -------------------------------
  /** Carpeta que la lista tiene que desplegar y enseñar; la lista la limpia al hacerlo. */
  const revealId = ref<string | null>(null)

  async function reveal(folder: Pick<SessionFolder, 'id' | 'projectId'>): Promise<void> {
    if (projects.activeId !== folder.projectId) await projects.select(folder.projectId)
    await load()
    // Una archivada solo se ve dentro de «Archivadas».
    if (byId(folder.id)?.archived) sessions.showHidden = true
    if (byId(folder.id)?.collapsed) toggle(folder.id)
    revealId.value = folder.id
  }

  return {
    items,
    error,
    load,
    byId,
    active,
    projectTags,
    create,
    update,
    toggle,
    remove,
    archive,
    unarchive,
    editing,
    createWith,
    removing,
    removingMany,
    askRemoveMany,
    setArchivedMany,
    removeMany,
    selected,
    selecting,
    isSelected,
    toggleSelect,
    selectRange,
    selectAll,
    clearSelection,
    startCreate,
    startEdit,
    nextFolderId,
    nextFolder,
    newSessionIn,
    revealId,
    reveal
  }
})

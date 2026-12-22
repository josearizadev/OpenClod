import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import type { ProjectStatuses, Status } from '../../../shared/statuses'
import { NO_STATUS } from '../lib/sessions-groups'
import { useFoldersStore } from './folders'
import { useProjectsStore } from './projects'
import { useSessionsStore } from './sessions'
import { useUiStore } from './ui'

/**
 * Estados del proyecto activo (`projectPrefs[id].statuses` en `state.json`). Se recargan al
 * cambiar de proyecto y tras guardar. `assign` clasifica carpetas y sesiones sueltas en lote.
 */
export const useStatusesStore = defineStore('statuses', () => {
  const projects = useProjectsStore()
  const ui = useUiStore()

  /** `null` = nunca activados en el proyecto activo. */
  const config = ref<ProjectStatuses | null>(null)
  const error = ref<string | null>(null)
  let ticket = 0

  const enabled = computed(() => config.value?.enabled === true)
  const items = computed<Status[]>(() => config.value?.items ?? [])

  /**
   * Filtro de estado de la lista (`sessions.statusFilter`) sin los estados que ya no existen. Solo
   * cuenta en «Activas» con los estados encendidos: es donde la lista se agrupa por estado.
   */
  const filterKeys = computed(() => {
    const sessions = useSessionsStore()
    if (!enabled.value || sessions.view !== 'active') return []
    const known = new Set([...items.value.map((s) => s.id), NO_STATUS])
    return sessions.statusFilter.filter((key) => known.has(key))
  })

  function byId(id: string | null | undefined): Status | null {
    return id ? (items.value.find((s) => s.id === id) ?? null) : null
  }

  async function load(): Promise<void> {
    const projectId = projects.activeId
    const mine = ++ticket
    if (!projectId) {
      config.value = null
      return
    }
    const result = await window.api.statuses.get(projectId)
    if (mine !== ticket) return
    if (result.ok) {
      config.value = result.data
      error.value = null
    } else {
      error.value = result.error.message
    }
  }

  watch(
    () => projects.activeId,
    () => {
      config.value = null
      void load()
    },
    { immediate: true }
  )

  function fail(message: string): void {
    error.value = message
    ui.toast(message, { tone: 'danger' })
  }

  /**
   * Guarda la configuración entera de un proyecto (los ajustes pueden ser de otro que el activo).
   * Devuelve la guardada, o `null` si falla.
   */
  async function save(projectId: string, next: ProjectStatuses): Promise<ProjectStatuses | null> {
    // Copia: un array reactivo no se puede clonar para el IPC.
    const result = await window.api.statuses.set(projectId, {
      enabled: next.enabled,
      items: next.items.map((s) => ({ ...s }))
    })
    if (!result.ok) {
      fail(result.error.message)
      if (projectId === projects.activeId) await load()
      return null
    }
    if (projectId === projects.activeId) {
      ticket++
      config.value = result.data
    }
    return result.data
  }

  /** Cambia el estado (o lo quita con `null`) de carpetas y sesiones sueltas del proyecto activo. */
  async function assign(
    statusId: string | null,
    input: { folderIds?: readonly string[]; sessionIds?: readonly string[]; detach?: boolean }
  ): Promise<boolean> {
    const projectId = projects.activeId
    const folderIds = [...(input.folderIds ?? [])]
    const sessionIds = [...(input.sessionIds ?? [])]
    if (!projectId || folderIds.length + sessionIds.length === 0) return false
    const sessions = useSessionsStore()
    const folders = useFoldersStore()
    const result = await window.api.statuses.assign({
      projectId,
      statusId,
      folderIds,
      sessionIds,
      ...(input.detach ? { detach: true } : {})
    })
    sessions.clearSelection()
    folders.clearSelection()
    if (!result.ok) fail(result.error.message)
    // Las carpetas se recargan con la lista de sesiones.
    await sessions.load()
    if (!result.ok) await load()
    return result.ok
  }

  return { config, error, enabled, items, filterKeys, byId, load, save, assign }
})

import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type {
  DiscoveredProject,
  ProjectRelocateCheck,
  ProjectRelocateResult,
  ProjectView
} from '../../../shared/projects'
import type { InvokeInput } from '../../../shared/ipc-contract'

/**
 * Proyectos importados y el activo. La verdad está en el main
 * (`state.json`); el store guarda la última lista y el último error de una acción.
 */
export const useProjectsStore = defineStore('projects', () => {
  const projects = ref<ProjectView[]>([])
  const activeId = ref<string | null>(null)
  const loaded = ref(false)
  /** Mensaje del último error de importar/quitar/seleccionar (se muestra en el selector). */
  const error = ref<string | null>(null)

  const active = computed(() => projects.value.find((p) => p.id === activeId.value) ?? null)
  /** «Mi PC» y los proyectos de carpeta, por separado (el selector los muestra así). */
  const computer = computed(() => projects.value.find((p) => p.kind === 'computer') ?? null)
  const folders = computed(() => projects.value.filter((p) => p.kind !== 'computer'))
  /** Proyecto en el diálogo de personalizar (hay uno solo, en la barra lateral). */
  const editing = ref<ProjectView | null>(null)

  async function load(): Promise<void> {
    const [list, current] = await Promise.all([
      window.api.projects.list(),
      window.api.projects.active()
    ])
    if (list.ok) projects.value = list.data
    else console.error('No se pudieron leer los proyectos:', list.error.message)
    if (current.ok) activeId.value = current.data
    loaded.value = true
  }

  async function importPath(path: string): Promise<boolean> {
    const result = await window.api.projects.import(path)
    if (!result.ok) {
      error.value = result.error.message
      return false
    }
    error.value = null
    await load()
    return true
  }

  /** Diálogo nativo → importar. `false` si se cancela o falla. */
  async function importFolder(): Promise<boolean> {
    const picked = await window.api.system.pickFolder()
    if (!picked.ok) {
      error.value = picked.error.message
      return false
    }
    if (!picked.data) return false
    return importPath(picked.data)
  }

  async function importMany(paths: string[]): Promise<boolean> {
    const result = await window.api.projects.importMany(paths)
    if (!result.ok) {
      error.value = result.error.message
      return false
    }
    error.value = null
    await load()
    return true
  }

  async function remove(id: string): Promise<void> {
    const result = await window.api.projects.remove(id)
    if (!result.ok) error.value = result.error.message
    await load()
  }

  /** Nombre, icono y color. `null` vuelve al valor por defecto. */
  async function customize(input: InvokeInput<'projects:customize'>): Promise<boolean> {
    const result = await window.api.projects.customize(input)
    if (!result.ok) {
      error.value = result.error.message
      return false
    }
    error.value = null
    await load()
    return true
  }

  /** Después de cerrar el menú que lo abre, para que el foco no cierre el diálogo. */
  function startEditing(project: ProjectView): void {
    setTimeout(() => (editing.value = project), 0)
  }

  /** Cambio de carpeta pendiente de confirmar (el diálogo está en la barra lateral). */
  const relocateRequest = ref<{ project: ProjectView; check: ProjectRelocateCheck } | null>(null)

  /**
   * «Cambiar carpeta…»: sin `path` abre el selector de carpetas. Valida en el main y abre la
   * confirmación. Devuelve el mensaje de error (o `null`) para que quien llama lo muestre;
   * `unchanged` si ya es su carpeta y no queda nada pendiente.
   */
  async function askRelocate(
    project: ProjectView,
    path?: string
  ): Promise<{ error: string } | 'unchanged' | 'cancelled' | 'asked'> {
    let target = path
    if (target === undefined) {
      const picked = await window.api.system.pickFolder()
      if (!picked.ok) return { error: picked.error.message }
      if (!picked.data) return 'cancelled'
      target = picked.data
    }
    const check = await window.api.projects.relocateCheck(project.id, target)
    if (!check.ok) return { error: check.error.message }
    if (check.data.sameFolder && check.data.conversations === 0 && check.data.path === project.path)
      return 'unchanged'
    // Después de cerrar el menú que lo abre, para que el foco no cierre el diálogo.
    setTimeout(() => (relocateRequest.value = { project, check: check.data }), 0)
    return 'asked'
  }

  async function relocate(
    id: string,
    path: string
  ): Promise<{ ok: true; data: ProjectRelocateResult } | { ok: false; error: string }> {
    const result = await window.api.projects.relocate(id, path)
    await load()
    return result.ok ? { ok: true, data: result.data } : { ok: false, error: result.error.message }
  }

  async function select(id: string): Promise<void> {
    if (id === activeId.value) return
    const result = await window.api.projects.select(id)
    if (!result.ok) {
      error.value = result.error.message
      return
    }
    error.value = null
    activeId.value = id
    await load()
  }

  async function discover(): Promise<DiscoveredProject[] | null> {
    const result = await window.api.projects.discover()
    if (result.ok) return result.data
    error.value = result.error.message
    return null
  }

  function clearError(): void {
    error.value = null
  }

  return {
    projects,
    activeId,
    active,
    computer,
    folders,
    editing,
    loaded,
    error,
    load,
    importPath,
    importFolder,
    importMany,
    remove,
    customize,
    startEditing,
    relocateRequest,
    askRelocate,
    relocate,
    select,
    discover,
    clearError
  }
})

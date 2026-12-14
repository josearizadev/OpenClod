import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type {
  AgentProfile,
  BuiltinTemplate,
  CheckCommand,
  ConnectionProfile,
  DelineanteProjectConfig,
  DelineanteStatus,
  DiscoveredServer,
  JobTemplate,
  LocalAiConfig,
  ProfileTestResult,
  ServerKind
} from '../../../shared/local-ai'
import type { MessageKey } from '../../../shared/i18n'
import type { Result } from '../../../shared/result'
import { t } from '../i18n'
import { useUiStore } from './ui'

/**
 * Delineante (IA local): perfiles de conexión, el perfil del agente, su estado para la cabecera y
 * la configuración de cada proyecto (plantillas y comprobaciones). Todo pasa por el main; aquí no
 * se guarda ninguna clave.
 */
/** Copia sin los proxies de Vue: el IPC no puede clonarlos. Todo es JSON. */
function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

export const useDelineanteStore = defineStore('delineante', () => {
  const ui = useUiStore()

  const config = ref<LocalAiConfig | null>(null)
  const status = ref<DelineanteStatus | null>(null)
  /** Configuración por proyecto, tal como la devolvió el main. */
  const projects = ref<Record<string, DelineanteProjectConfig>>({})

  const agent = computed(() => config.value?.agent ?? null)
  const connections = computed(() => config.value?.connections ?? [])
  /** El perfil que usa el Delineante, si sigue existiendo. */
  const connection = computed(
    () => connections.value.find((c) => c.id === agent.value?.connectionId) ?? null
  )

  /** Avisa del error con `message` (que lleva `{error}`) y devuelve `null`; si no, los datos. */
  function unwrap<T>(result: Result<T>, message: MessageKey): T | null {
    if (result.ok) return result.data
    ui.toast(t(message, { error: result.error.message }), { tone: 'danger' })
    return null
  }

  async function load(): Promise<void> {
    const result = await window.api.localAi.get()
    if (result.ok) config.value = result.data
    else console.error('No se pudo leer la IA local:', result.error.message)
  }

  /** Guarda el perfil (nuevo o editado) y lo deja en la lista. */
  async function saveConnection(
    profile: Omit<ConnectionProfile, 'hasKey'>
  ): Promise<Result<ConnectionProfile>> {
    const result = await window.api.localAi.saveConnection(plain(profile))
    if (result.ok && config.value) {
      const saved = result.data
      const list = config.value.connections
      config.value.connections = list.some((c) => c.id === saved.id)
        ? list.map((c) => (c.id === saved.id ? saved : c))
        : [...list, saved]
    }
    return result
  }

  async function deleteConnection(id: string): Promise<boolean> {
    const done = unwrap(
      await window.api.localAi.deleteConnection(id),
      'No se pudo eliminar el perfil: {error}'
    )
    if (done === null) return false
    // El main deja al Delineante sin conexión si usaba este perfil.
    await load()
    return true
  }

  /** `key: null` quita la clave guardada. */
  async function setKey(id: string, key: string | null): Promise<Result<{ hasKey: boolean }>> {
    const result = await window.api.localAi.setKey(id, key)
    if (result.ok && config.value) {
      config.value.connections = config.value.connections.map((c) =>
        c.id === id ? { ...c, hasKey: result.data.hasKey } : c
      )
    }
    return result
  }

  async function discover(): Promise<DiscoveredServer[]> {
    return unwrap(await window.api.localAi.discover(), 'No se pudo buscar: {error}') ?? []
  }

  /** Modelos del servidor; `[]` si no responde. */
  async function models(
    baseUrl: string,
    kind: ServerKind,
    connectionId?: string
  ): Promise<string[]> {
    const result = await window.api.localAi.models({ baseUrl, kind, connectionId })
    return result.ok ? result.data : []
  }

  async function test(connectionId: string): Promise<ProfileTestResult | null> {
    return unwrap(
      await window.api.localAi.test(connectionId),
      'No se pudo probar el perfil: {error}'
    )
  }

  async function saveAgent(next: AgentProfile): Promise<boolean> {
    const saved = unwrap(
      await window.api.localAi.saveAgent(plain(next)),
      'No se pudo guardar: {error}'
    )
    if (saved && config.value) config.value.agent = saved
    return saved !== null
  }

  /* ── Por proyecto ── */

  /** Lee la configuración del proyecto; la primera vez el main siembra las plantillas de serie. */
  async function loadProject(projectId: string): Promise<DelineanteProjectConfig | null> {
    const result = await window.api.delineante.projectConfig(projectId)
    if (!result.ok) {
      console.error('No se pudo leer el Delineante del proyecto:', result.error.message)
      return null
    }
    projects.value[projectId] = result.data
    return result.data
  }

  async function saveTemplates(projectId: string, templates: JobTemplate[]): Promise<boolean> {
    const saved = unwrap(
      await window.api.delineante.saveTemplates({ projectId, templates: plain(templates) }),
      'No se pudo guardar: {error}'
    )
    const current = projects.value[projectId]
    if (saved && current) projects.value[projectId] = { ...current, templates: saved }
    return saved !== null
  }

  async function restoreTemplate(projectId: string, builtin: BuiltinTemplate): Promise<boolean> {
    const restored = unwrap(
      await window.api.delineante.restoreTemplate({ projectId, builtin }),
      'No se pudo restaurar: {error}'
    )
    const current = projects.value[projectId]
    if (restored && current) projects.value[projectId] = { ...current, templates: restored }
    return restored !== null
  }

  /** Con `confirm`, los comandos quedan confirmados tal cual y se podrán ejecutar. */
  async function saveChecks(
    projectId: string,
    checks: CheckCommand[],
    confirm: boolean
  ): Promise<boolean> {
    const saved = unwrap(
      await window.api.delineante.saveChecks({ projectId, checks: plain(checks), confirm }),
      'No se pudo guardar: {error}'
    )
    const current = projects.value[projectId]
    if (saved && current) projects.value[projectId] = { ...current, ...saved, suggested: [] }
    return saved !== null
  }

  function init(): () => void {
    void window.api.delineante.status().then((r) => {
      if (r.ok) status.value = r.data
    })
    return window.api.delineante.onStatus((next) => (status.value = next))
  }

  return {
    config,
    status,
    projects,
    agent,
    connections,
    connection,
    load,
    saveConnection,
    deleteConnection,
    setKey,
    discover,
    models,
    test,
    saveAgent,
    loadProject,
    saveTemplates,
    restoreTemplate,
    saveChecks,
    init
  }
})

import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import type {
  AgentProfile,
  BuiltinTemplate,
  CheckCommand,
  ConnectionProfile,
  CreateJobRequest,
  DelineanteProjectConfig,
  DelineanteStatus,
  DiscoveredServer,
  Job,
  JobStepEvent,
  JobSummary,
  JobTemplate,
  LocalAiConfig,
  ProfileTestResult,
  ServerKind
} from '../../../shared/local-ai'
import type { MessageKey } from '../../../shared/i18n'
import type { Result } from '../../../shared/result'
import { t } from '../i18n'
import { router } from '../router'
import { useProjectsStore } from './projects'
import { useUiStore } from './ui'

/** Copia sin los proxies de Vue: el IPC no puede clonarlos. Todo es JSON. */
function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

/** Respuesta de «Rechazar» cuando hay archivos que cambiaron después del Delineante. */
export interface RejectConflict {
  conflicts: string[]
  job: JobSummary
}

function isRunning(job: JobSummary): boolean {
  return job.status === 'preparing' || job.status === 'working' || job.status === 'checking'
}

/** Cambia el orden de los ids de `mine` dentro de la cola global, sin mover los demás. */
function reorderedQueue(queue: readonly string[], mine: readonly string[]): string[] {
  const slots = queue.flatMap((id, i) => (mine.includes(id) ? [i] : []))
  const next = [...queue]
  slots.forEach((slot, i) => (next[slot] = mine[i]!))
  return next
}

/**
 * Delineante (IA local): perfiles de conexión, el perfil del agente, su estado para la cabecera,
 * la configuración de cada proyecto (plantillas y comprobaciones) y los encargos del proyecto
 * activo. Todo pasa por el main; aquí no se guarda ninguna clave.
 */
export const useDelineanteStore = defineStore('delineante', () => {
  const ui = useUiStore()
  const projectsStore = useProjectsStore()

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

  /* ── Encargos ── */

  /** Encargos del proyecto activo, más reciente primero. */
  const jobs = ref<JobSummary[]>([])
  /** Proyecto al que pertenecen `jobs`. */
  const jobsProject = ref<string | null>(null)
  const jobsLoading = ref(false)
  /** El encargo en marcha si es de otro proyecto: el panel lo enseña igual. */
  const foreignRunning = ref<JobSummary | null>(null)
  /** Último paso del encargo en marcha. */
  const step = ref<JobStepEvent | null>(null)
  /** Cuándo llegó `step` (ms): el tiempo sigue contando entre paso y paso. */
  const stepAt = ref(0)
  /** Encargo abierto en el detalle del panel. */
  const openJobId = ref<string | null>(null)

  const panelOpen = computed(() => ui.rightPanel === 'delineante')

  /** Encargo en marcha, de este proyecto o de otro. */
  const running = computed<JobSummary | null>(() => {
    const id = status.value?.running
    if (!id) return null
    return (
      jobs.value.find((j) => j.id === id) ??
      (foreignRunning.value?.id === id ? foreignRunning.value : null)
    )
  })

  async function loadJobs(projectId: string | null): Promise<void> {
    jobsProject.value = projectId
    if (!projectId) {
      jobs.value = []
      return
    }
    jobsLoading.value = true
    const result = await window.api.delineante.list({ projectId })
    if (jobsProject.value !== projectId) return
    jobsLoading.value = false
    if (result.ok) jobs.value = result.data
    else console.error('No se pudieron leer los encargos:', result.error.message)
  }

  function onChanged(job: JobSummary): void {
    if (job.projectId === jobsProject.value) {
      const at = jobs.value.findIndex((j) => j.id === job.id)
      if (at >= 0) jobs.value.splice(at, 1, job)
      else jobs.value = [job, ...jobs.value]
    } else if (job.id === status.value?.running || foreignRunning.value?.id === job.id) {
      foreignRunning.value = job
    }
    if (step.value?.jobId === job.id && !isRunning(job)) step.value = null
  }

  /** Un paso de un encargo de otro proyecto que aún no se conoce: se pide su ficha. */
  async function onStep(event: JobStepEvent): Promise<void> {
    step.value = event
    stepAt.value = Date.now()
    if (event.projectId === jobsProject.value || foreignRunning.value?.id === event.jobId) return
    const result = await window.api.delineante.list({
      projectId: event.projectId,
      status: ['preparing', 'working', 'checking']
    })
    const job = result.ok ? result.data.find((j) => j.id === event.jobId) : undefined
    if (job) foreignRunning.value = job
  }

  /** Abre el panel; con `jobId`, en el detalle de ese encargo. */
  function openPanel(jobId: string | null = null): void {
    openJobId.value = jobId
    ui.setRightPanel('delineante')
  }

  function togglePanel(): void {
    ui.toggleRightPanel('delineante')
  }

  /** Ajustes → IA local. */
  function openSettings(): void {
    void router.push({ path: '/ajustes', query: { seccion: 'ia-local' } })
  }

  /**
   * Crea el encargo. `{ overlap }` si toca archivos de otro encargo pendiente y no va `force`;
   * `null` si el main lo rechaza (ya avisado).
   */
  async function create(
    input: CreateJobRequest
  ): Promise<JobSummary | { overlap: string[] } | null> {
    const result = await window.api.delineante.create(plain(input))
    if (!result.ok) {
      ui.toast(
        result.error.message,
        result.error.code === 'NO_CONNECTION'
          ? { tone: 'danger', action: { label: t('Configurar IA local'), run: openSettings } }
          : { tone: 'danger' }
      )
      return null
    }
    if (!('overlap' in result.data)) onChanged(result.data)
    return result.data
  }

  async function getJob(projectId: string, jobId: string): Promise<Job | null> {
    return unwrap(
      await window.api.delineante.get(projectId, jobId),
      'No se pudo abrir el encargo: {error}'
    )
  }

  async function stop(jobId: string): Promise<void> {
    unwrap(await window.api.delineante.stop(jobId), 'No se pudo parar: {error}')
  }

  async function dequeue(jobId: string): Promise<void> {
    unwrap(await window.api.delineante.dequeue(jobId), 'No se pudo quitar de la cola: {error}')
  }

  /** `jobIds`: la cola del proyecto en el orden nuevo. */
  async function reorder(projectId: string, jobIds: string[]): Promise<void> {
    // Se ve al momento; el main lo confirma con `delineante:status`.
    if (status.value) {
      status.value = { ...status.value, queue: reorderedQueue(status.value.queue, jobIds) }
    }
    unwrap(
      await window.api.delineante.reorder(projectId, [...jobIds]),
      'No se pudo reordenar: {error}'
    )
  }

  /** Sin `paths`, todos los archivos pendientes. */
  async function accept(
    projectId: string,
    jobId: string,
    paths?: string[]
  ): Promise<JobSummary | null> {
    const result = unwrap(
      await window.api.delineante.accept({
        projectId,
        jobId,
        ...(paths ? { paths: [...paths] } : {})
      }),
      'No se pudo aceptar: {error}'
    )
    if (result) onChanged(result)
    return result
  }

  /** `RejectConflict` si hay archivos que cambiaron después; los demás ya se han restaurado. */
  async function reject(
    projectId: string,
    jobId: string,
    paths?: string[],
    force = false
  ): Promise<JobSummary | RejectConflict | null> {
    const result = unwrap(
      await window.api.delineante.reject({
        projectId,
        jobId,
        ...(paths ? { paths: [...paths] } : {}),
        ...(force ? { force } : {})
      }),
      'No se pudo rechazar: {error}'
    )
    if (result) onChanged('conflicts' in result ? result.job : result)
    return result
  }

  async function correct(projectId: string, jobId: string, feedback: string): Promise<boolean> {
    const result = unwrap(
      await window.api.delineante.correct({ projectId, jobId, feedback }),
      'No se pudo corregir: {error}'
    )
    if (result) onChanged(result)
    return result !== null
  }

  function init(): () => void {
    void window.api.delineante.status().then((r) => {
      if (r.ok) status.value = r.data
    })
    const offs = [
      window.api.delineante.onStatus((next) => {
        status.value = next
        if (!next.running) step.value = null
        if (foreignRunning.value && foreignRunning.value.id !== next.running) {
          foreignRunning.value = null
        }
      }),
      window.api.delineante.onChanged(onChanged),
      window.api.delineante.onStep((event) => void onStep(event)),
      watch(
        () => projectsStore.activeId,
        (id) => {
          openJobId.value = null
          void loadJobs(id)
        },
        { immediate: true }
      )
    ]
    return () => offs.forEach((off) => off())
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
    jobs,
    jobsProject,
    jobsLoading,
    running,
    step,
    stepAt,
    openJobId,
    panelOpen,
    loadJobs,
    openPanel,
    togglePanel,
    openSettings,
    create,
    getJob,
    stop,
    dequeue,
    reorder,
    accept,
    reject,
    correct,
    init
  }
})

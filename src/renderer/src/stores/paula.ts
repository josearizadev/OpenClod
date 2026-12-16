import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type {
  Brain,
  BrainTestStep,
  Fit,
  FitInfo,
  IdleUnloadMinutes,
  ModelOption,
  PaulaConfig,
  PaulaProgress,
  PaulaSettings,
  SaveServerInput,
  ServerId,
  ServerInfo
} from '../../../shared/local-ai'
import type { MessageKey } from '../../../shared/i18n'
import type { Result } from '../../../shared/result'
import { t } from '../i18n'
import { useUiStore } from './ui'

/** Copia sin los proxies de Vue: el IPC no puede clonarlos. Todo es JSON. */
function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

/** Clave de `fits`: el mismo modelo puede estar en dos servidores. */
export const fitKey = (server: ServerId, key: string): string => `${server}|${key}`

/** «Apodo · Etiqueta», o solo el apodo sin etiqueta. */
export function labelOf(brain: Pick<Brain, 'nickname' | 'tag'>): string {
  const tag = brain.tag.trim()
  return tag ? `${brain.nickname} · ${tag}` : brain.nickname
}

/**
 * Paula: sus ajustes, sus cerebros y los servidores (estado, modelos y «¿cabe?»), y el progreso de
 * encender o cargar. Todo pasa por el main; aquí no se guarda ninguna clave.
 */
export const usePaulaStore = defineStore('paula', () => {
  const ui = useUiStore()

  const config = ref<PaulaConfig | null>(null)
  const servers = ref<ServerInfo[]>([])
  /** Modelos de cada servidor, tal como llegaron de `paula:models`. */
  const models = ref<Partial<Record<ServerId, ModelOption[]>>>({})
  /** «¿Cabe?» por `fitKey`; falta mientras se calcula. */
  const fits = ref<Record<string, FitInfo>>({})
  const progress = ref<PaulaProgress | null>(null)
  /** Última prueba de cada cerebro. */
  const tests = ref<Record<string, BrainTestStep[]>>({})

  const brains = computed(() => config.value?.brains ?? [])
  /** El último usado o, si ya no existe, el primero. */
  const defaultBrain = computed<Brain | null>(
    () =>
      brains.value.find((brain) => brain.id === config.value?.lastBrainId) ??
      brains.value[0] ??
      null
  )

  /** Lo que se está haciendo ahora («Encendiendo LM Studio…», «Cargando Coder…»), o `null`. */
  const activity = computed<string | null>(() => {
    const now = progress.value
    if (now?.phase === 'starting') return t('Encendiendo {server}…', { server: now.label })
    if (now?.phase === 'loading') return t('Cargando {brain}…', { brain: now.label })
    return null
  })

  /**
   * «¿Cabe?» del modelo del cerebro (`fit: null` mientras se calcula), o `null` si aún no se han
   * pedido los modelos de su servidor: no se enciende nada solo por mirarlo.
   */
  function brainFit(brain: Brain): { fit: Fit | null } | null {
    if (!models.value[brain.server]?.some((m) => m.key === brain.model)) return null
    return { fit: fits.value[fitKey(brain.server, brain.model)]?.fit ?? null }
  }

  function brainLabel(id: string): string | null {
    const brain = brains.value.find((b) => b.id === id)
    return brain ? labelOf(brain) : null
  }

  /** Avisa del error con `message` (que lleva `{error}`) y devuelve `null`; si no, los datos. */
  function unwrap<T>(result: Result<T>, message: MessageKey): T | null {
    if (result.ok) return result.data
    ui.toast(t(message, { error: result.error.message }), { tone: 'danger' })
    return null
  }

  async function load(): Promise<void> {
    const result = await window.api.paula.get()
    if (result.ok) config.value = result.data
    else console.error('No se pudo leer la configuración de Paula:', result.error.message)
  }

  /** Estado de los servidores; con `refresh`, vuelve a detectarlos. */
  async function refreshServers(refresh = true): Promise<void> {
    const result = await window.api.paula.servers(refresh)
    if (result.ok) servers.value = result.data
  }

  /** Modelos del servidor (lo enciende si hace falta); `[]` si no responde. */
  async function loadModels(server: ServerId): Promise<ModelOption[]> {
    const result = await window.api.paula.models(server)
    const list = result.ok ? result.data : []
    models.value = { ...models.value, [server]: list }
    return list
  }

  async function saveBrain(brain: Omit<Brain, 'tools'>): Promise<Brain | null> {
    const saved = unwrap(
      await window.api.paula.saveBrain(plain(brain)),
      'No se pudo guardar: {error}'
    )
    if (saved) await load()
    return saved
  }

  async function deleteBrain(id: string): Promise<boolean> {
    const done = unwrap(await window.api.paula.deleteBrain(id), 'No se pudo eliminar: {error}')
    if (done === null) return false
    await load()
    return true
  }

  async function testBrain(id: string, allowFreeForeign = false): Promise<BrainTestStep[] | null> {
    const steps = unwrap(
      await window.api.paula.testBrain({ id, ...(allowFreeForeign ? { allowFreeForeign } : {}) }),
      'No se pudo probar: {error}'
    )
    if (steps) {
      tests.value = { ...tests.value, [id]: steps }
      await load()
    }
    return steps
  }

  async function savePaula(next: PaulaSettings): Promise<boolean> {
    const saved = unwrap(
      await window.api.paula.savePaula(plain(next)),
      'No se pudo guardar: {error}'
    )
    if (saved && config.value) config.value.paula = saved
    return saved !== null
  }

  async function setIdle(minutes: IdleUnloadMinutes): Promise<void> {
    const done = unwrap(await window.api.paula.setIdle(minutes), 'No se pudo guardar: {error}')
    if (done !== null && config.value) config.value.idleUnloadMin = minutes
  }

  async function unloadNow(): Promise<void> {
    unwrap(await window.api.paula.unloadNow(), 'No se pudo liberar: {error}')
    await refreshServers()
  }

  async function saveServer(input: SaveServerInput): Promise<Result<PaulaConfig['servers']>> {
    const result = await window.api.paula.saveServer(plain(input))
    if (result.ok && config.value) config.value.servers = result.data
    return result
  }

  async function deleteServer(id: string): Promise<boolean> {
    const done = unwrap(await window.api.paula.deleteServer(id), 'No se pudo eliminar: {error}')
    if (done === null) return false
    await load()
    return true
  }

  /** `key: null` quita la clave guardada. */
  async function setKey(
    server: ServerId,
    key: string | null
  ): Promise<Result<{ hasKey: boolean }>> {
    const result = await window.api.paula.setKey(server, key)
    if (result.ok) await load()
    return result
  }

  function init(): () => void {
    const offs = [
      window.api.paula.onServers((next) => (servers.value = next)),
      window.api.paula.onProgress((next) => (progress.value = next)),
      window.api.paula.onFit(({ server, key, fit }) => {
        fits.value = { ...fits.value, [fitKey(server, key)]: fit }
      }),
      window.api.paula.onBrainTested(({ id, steps }) => {
        tests.value = { ...tests.value, [id]: steps }
        void load()
      })
    ]
    return () => offs.forEach((off) => off())
  }

  return {
    config,
    servers,
    models,
    fits,
    progress,
    activity,
    tests,
    brains,
    defaultBrain,
    brainLabel,
    brainFit,
    load,
    refreshServers,
    loadModels,
    saveBrain,
    deleteBrain,
    testBrain,
    savePaula,
    setIdle,
    unloadNow,
    saveServer,
    deleteServer,
    setKey,
    init
  }
})

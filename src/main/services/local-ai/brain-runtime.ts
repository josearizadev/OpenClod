import type {
  Brain,
  FitInfo,
  ModelOption,
  PaulaProgress,
  ServerId,
  ServerInfo
} from '../../../shared/local-ai'
import { t } from '../../i18n'
import type { Logger } from '../logger'
import { chooseContext, memoryBudget } from './fit'
import type { MachineMemory } from './machine'
import type { Endpoint } from './openai-client'
import type { ChatFn, LoadedModel, ServerAdapter, ServerModel } from './servers/types'

/**
 * Gestor de cerebros: enciende el servidor, elige la memoria de trabajo, carga el modelo si no está
 * cargado como toca y devuelve la memoria real y la función de chat. No toca los modelos que cargó
 * otro: si estorban, devuelve sus nombres para preguntar. Al cerrar OpenClod no hace nada; libera
 * el temporizador del propio servidor.
 */

export type Prepared =
  | { ok: true; endpoint: Endpoint; chat: ChatFn; model: string; contextTokens: number }
  /** Modelos ajenos que impiden cargar; hay que preguntar antes de liberarlos. */
  | { ok: false; blocked: string[] }
  /** Ya traducido, en lenguaje claro. */
  | { ok: false; error: string }

export type ServerReady = { ok: true } | { ok: false; error: string }

export interface PrepareOptions {
  signal?: AbortSignal
  onProgress: (progress: PaulaProgress) => void
  /** El usuario aceptó liberar los modelos ajenos que estorban. */
  allowFreeForeign?: boolean
}

export interface BrainRuntime {
  /** Estado de los servidores; sin `refresh`, el último conocido si lo hay. No enciende nada. */
  servers(refresh?: boolean): Promise<ServerInfo[]>
  /** Enciende el servidor si hace falta y espera a que responda. */
  ensureServer(
    server: ServerId,
    options?: { signal?: AbortSignal; onProgress?: (progress: PaulaProgress) => void }
  ): Promise<ServerReady>
  /**
   * Modelos del servidor (encendiéndolo si hace falta). La lista vuelve enseguida; cada «¿cabe?»
   * llega después por `onFit`.
   */
  models(
    server: ServerId,
    onFit: (key: string, fit: FitInfo) => void,
    onProgress?: (progress: PaulaProgress) => void
  ): Promise<ModelOption[]>
  /** Prepara el cerebro para un encargo o una prueba. Una preparación a la vez. */
  prepare(brain: Brain, options: PrepareOptions): Promise<Prepared>
  /** Libera los modelos que cargó OpenClod, salvo el de clave `except`. */
  unloadOwned(except?: string): Promise<void>
  /** Segundos sin uso tras los que el servidor libera el cerebro (0 = nunca). */
  idleSeconds(): number
  /** Empieza a sondear los servidores con cerebros. */
  start(): void
  /** Deja de sondear. No libera nada. */
  dispose(): void
}

export interface BrainRuntimeDeps {
  /** Adaptadores actuales: LM Studio, Ollama y uno por cada «otro» servidor. */
  adapters: () => ServerAdapter[]
  machine: () => Promise<MachineMemory>
  /** Minutos de «Liberar la gráfica tras»; 0 = «No liberar». */
  idleMinutes: () => number
  /** Cerebros guardados: para saber qué servidores sondear y qué cerebro está cargado. */
  brains: () => Brain[]
  /** Nombre visible del servidor; por defecto «LM Studio», «Ollama» o el id. */
  label?: (server: ServerId) => string
  log: Pick<Logger, 'warn'>
  /** Avisa cuando cambia el estado de los servidores. */
  onServers?: (servers: ServerInfo[]) => void
  focused?: () => boolean
  /** Paula activada en Ajustes; desactivada, no se habla con ningún servidor. Por defecto, sí. */
  enabled?: () => boolean
  /** Repite `fn` cada `ms`; devuelve cómo cancelarlo. */
  schedule?: (fn: () => void, ms: number) => () => void
}

const POLL_MS = 30_000
/** Estimaciones de «¿cabe?» a la vez: cada una puede lanzar `lms`. */
const FIT_CONCURRENCY = 2
const PENDING_FIT: FitInfo = { fit: 'unknown', contextTokens: null }

function every(fn: () => void, ms: number): () => void {
  const handle = setInterval(fn, ms)
  handle.unref?.()
  return () => clearInterval(handle)
}

function defaultLabel(server: ServerId): string {
  if (server === 'lmstudio') return 'LM Studio'
  if (server === 'ollama') return 'Ollama'
  return server
}

/** Palabras que no forman parte del apodo: tamaño («30B», «A3B»), cuantización o formato. */
const SIZE_WORD = /^(a?\d+(\.\d+)?[bm]|\d+x\d+(\.\d+)?b|q\d.*|f(p)?16|bf16|gguf|mlx)$/i

/**
 * Apodo propuesto: el nombre sin publicador, sin la etiqueta de Ollama y cortado en la primera
 * palabra de tamaño o variante («Qwen3 Coder 30B» → «Qwen3 Coder», `qwen3:14b` → «qwen3»).
 */
export function suggestNickname(name: string): string {
  const base = (name.split('/').at(-1) ?? name).split(':')[0] ?? ''
  const words = base.split(/[\s_-]+/).filter(Boolean)
  const cut = words.findIndex((word) => SIZE_WORD.test(word))
  const kept = (cut === -1 ? words : words.slice(0, cut)).join(' ').trim()
  return (kept || name.trim()).slice(0, 30).trim()
}

function createLimiter(max: number): <T>(fn: () => Promise<T>) => Promise<T> {
  let active = 0
  const waiting: (() => void)[] = []
  return async (fn) => {
    while (active >= max) await new Promise<void>((resolve) => waiting.push(resolve))
    active++
    try {
      return await fn()
    } finally {
      active--
      waiting.shift()?.()
    }
  }
}

export function createBrainRuntime(deps: BrainRuntimeDeps): BrainRuntime {
  const label = deps.label ?? defaultLabel
  const schedule = deps.schedule ?? every
  const limit = createLimiter(FIT_CONCURRENCY)
  let last: ServerInfo[] | null = null
  let cancel: (() => void) | null = null
  let tail: Promise<unknown> = Promise.resolve()

  const adapterOf = (server: ServerId): ServerAdapter | undefined =>
    deps.adapters().find((adapter) => adapter.id === server)

  const enabled = (): boolean => deps.enabled?.() ?? true
  const disabled = (): { ok: false; error: string } => ({
    ok: false,
    error: t('Paula está desactivada.')
  })

  const idleSeconds = (): number => Math.max(0, Math.round(deps.idleMinutes() * 60))

  /** Una preparación o liberación a la vez: una prueba y un encargo no cargan a la vez. */
  function serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = tail.then(fn, fn)
    tail = run.catch(() => undefined)
    return run
  }

  /* ── Estado de los servidores ── */

  async function info(adapter: ServerAdapter): Promise<ServerInfo> {
    const status = await adapter.detect()
    const result: ServerInfo = {
      id: adapter.id,
      kind: adapter.kind,
      label: label(adapter.id),
      installed: status.installed,
      running: status.running,
      outdated: status.outdated,
      loaded: null,
      foreign: []
    }
    if (!status.running || status.outdated || adapter.kind === 'other') return result
    const [loaded, models] = await Promise.all([adapter.loaded(), adapter.listModels()])
    const names = new Map(models.map((model) => [model.key, model.name]))
    const own = loaded.find((model) => model.owned)
    if (own) {
      const brain = deps
        .brains()
        .find((candidate) => candidate.server === adapter.id && candidate.model === own.key)
      result.loaded = {
        brainId: brain?.id ?? null,
        model: own.key,
        contextTokens: own.contextTokens
      }
    }
    result.foreign = [
      ...new Set(loaded.filter((m) => !m.owned).map((m) => names.get(m.key) ?? m.key))
    ]
    return result
  }

  function publish(list: ServerInfo[]): void {
    const changed = JSON.stringify(list) !== JSON.stringify(last)
    last = list
    if (changed) deps.onServers?.(list)
  }

  /** Vuelve a detectar `ids` (o todos) y conserva lo último conocido de los demás. */
  async function update(ids?: ServerId[]): Promise<ServerInfo[]> {
    const adapters = deps.adapters()
    const targets = ids ? adapters.filter((adapter) => ids.includes(adapter.id)) : adapters
    let fresh: ServerInfo[]
    try {
      fresh = await Promise.all(targets.map(info))
    } catch (error) {
      deps.log.warn('local-ai', `No se pudo comprobar los servidores: ${String(error)}`)
      return last ?? []
    }
    const list = adapters
      .map(
        (adapter) =>
          fresh.find((item) => item.id === adapter.id) ??
          last?.find((item) => item.id === adapter.id)
      )
      .filter((item): item is ServerInfo => item !== undefined)
    publish(list)
    return list
  }

  /** Tras cargar o liberar, para la tarjeta de estado; sin quien escuche, no se pregunta. */
  function changed(ids: ServerId[]): void {
    if (deps.onServers) void update(ids)
  }

  function poll(): void {
    if (!enabled()) return
    const known = new Set(deps.adapters().map((adapter) => adapter.id))
    const ids = [...new Set(deps.brains().map((brain) => brain.server))].filter((id) =>
      known.has(id)
    )
    if (ids.length > 0) void update(ids)
  }

  /* ── Encender ── */

  async function ensure(
    adapter: ServerAdapter,
    signal?: AbortSignal,
    onProgress?: (progress: PaulaProgress) => void
  ): Promise<ServerReady> {
    const name = label(adapter.id)
    const status = await adapter.detect()
    if (status.outdated) {
      return {
        ok: false,
        error: t('Hay que actualizar {server}: esta versión no tiene lo que OpenClod necesita.', {
          server: name
        })
      }
    }
    if (status.running) return { ok: true }
    if (!status.installed) {
      return { ok: false, error: t('{server} no está instalado en este equipo.', { server: name }) }
    }
    if (adapter.kind !== 'other')
      onProgress?.({ phase: 'starting', server: adapter.id, label: name })
    const started = await adapter.start(signal)
    if (!started.ok) return { ok: false, error: started.reason }
    changed([adapter.id])
    return { ok: true }
  }

  /* ── Liberar ── */

  async function unloadOwnedNow(except?: string): Promise<void> {
    for (const adapter of deps.adapters()) {
      if (adapter.kind === 'other') continue
      const keys = new Set(
        (await adapter.loaded())
          .filter((model) => model.owned && model.key !== except)
          .map((model) => model.key)
      )
      for (const key of keys) await adapter.unload(key, 'owned')
      if (keys.size > 0) changed([adapter.id])
    }
  }

  /* ── Preparar ── */

  async function prepareNow(brain: Brain, options: PrepareOptions): Promise<Prepared> {
    const { signal, onProgress } = options
    const stopped = (): Prepared => ({ ok: false, error: t('Parado a mano') })
    const adapter = adapterOf(brain.server)
    const fixed = adapter?.fixedContext() ?? null
    if (!adapter || (adapter.kind === 'other' && fixed === null)) {
      return { ok: false, error: t('El servidor de este cerebro ya no existe.') }
    }
    const idleS = idleSeconds()
    const ready = (
      target: ReturnType<ServerAdapter['chat']>,
      contextTokens: number,
      model = target.model
    ): Prepared => {
      onProgress({ phase: 'ready' })
      return { ok: true, endpoint: target.endpoint, chat: target.chat, model, contextTokens }
    }

    // 1. Servidor: «otro» no se enciende ni se carga; su memoria es la escrita a mano.
    if (adapter.kind === 'other' && fixed !== null)
      return ready(adapter.chat(brain.model, idleS), fixed)
    const server = await ensure(adapter, signal, onProgress)
    if (!server.ok) return server
    if (signal?.aborted) return stopped()

    // 2. Modelo.
    const model = (await adapter.listModels()).find((candidate) => candidate.key === brain.model)
    if (!model) {
      return {
        ok: false,
        error: t('El modelo {model} ya no está en {server}.', {
          model: brain.model,
          server: label(adapter.id)
        })
      }
    }

    // 3. Memoria de trabajo elegida.
    const machine = await deps.machine()
    const estimates = new Map<number, number | null>()
    const estimate = async (contextTokens: number): Promise<number | null> => {
      if (!estimates.has(contextTokens))
        estimates.set(contextTokens, await adapter.estimate(model, contextTokens))
      return estimates.get(contextTokens) ?? null
    }
    const fit = await chooseContext(model.maxContext, estimate, machine)
    if (fit.contextTokens === null) return { ok: false, error: t('No cabe en este equipo') }
    const wanted = fit.contextTokens

    // 4–5. Ya cargado con memoria suficiente: propio primero; el ajeno se usa sin tocarlo.
    const loaded = await adapter.loaded()
    const same = loaded.filter((m) => m.key === model.key && m.contextTokens >= wanted)
    const usable = same.find((m) => m.owned) ?? same[0]
    if (usable) {
      const target = adapter.chat(model.key, idleS)
      return ready(target, usable.contextTokens, usable.owned ? target.model : usable.instanceId)
    }

    // 5–6. Ajenos que estorban: el mismo modelo con menos memoria y, si no queda sitio, los demás
    // (de mayor a menor hasta que quepa).
    const budget = memoryBudget(machine)
    const needed = await estimate(wanted)
    const foreign = loaded.filter((m) => !m.owned)
    const blockers: LoadedModel[] = foreign.filter((m) => m.key === model.key)
    if (needed !== null) {
      const others = foreign
        .filter((m) => m.key !== model.key)
        .sort((a, b) => (b.bytes ?? 0) - (a.bytes ?? 0))
      let occupied = others.reduce((sum, m) => sum + (m.bytes ?? 0), 0)
      for (const other of others) {
        if (needed + occupied <= budget) break
        blockers.push(other)
        occupied -= other.bytes ?? 0
      }
    }

    // 7. Preguntar antes de liberar lo ajeno.
    if (blockers.length > 0) {
      if (!options.allowFreeForeign) {
        const names = await displayNames(adapter, blockers)
        return { ok: false, blocked: names }
      }
      for (const key of new Set(blockers.map((m) => m.key))) await adapter.unload(key, 'foreign')
    }
    if (signal?.aborted) return stopped()

    // 8. Cargar, tras liberar el cerebro propio anterior.
    await unloadOwnedNow(model.key)
    onProgress({ phase: 'loading', brainId: brain.id, label: brain.nickname })
    const result = await adapter.load(model.key, wanted, idleS, signal)
    changed([adapter.id])
    if (!result.ok) {
      if (needed !== null) {
        const occupied = (await adapter.loaded())
          .filter((m) => m.key !== model.key)
          .reduce((sum, m) => sum + (m.bytes ?? 0), 0)
        if (needed + occupied > budget) return { ok: false, error: t('No cabe en este equipo') }
      }
      return { ok: false, error: result.reason }
    }
    const real = (await adapter.loaded()).find((m) => m.owned && m.key === model.key)
    return ready(adapter.chat(model.key, idleS), real?.contextTokens ?? wanted)
  }

  async function displayNames(adapter: ServerAdapter, models: LoadedModel[]): Promise<string[]> {
    const names = new Map((await adapter.listModels()).map((m) => [m.key, m.name]))
    return [...new Set(models.map((m) => names.get(m.key) ?? m.key))]
  }

  async function fitOf(adapter: ServerAdapter, model: ServerModel): Promise<FitInfo> {
    const machine = await deps.machine()
    return chooseContext(model.maxContext, (n) => adapter.estimate(model, n), machine)
  }

  return {
    async servers(refresh = false) {
      if (!enabled()) return []
      if (!refresh && last) return last
      return update()
    },

    async ensureServer(server, options = {}) {
      if (!enabled()) return disabled()
      const adapter = adapterOf(server)
      if (!adapter) return { ok: false, error: t('El servidor de este cerebro ya no existe.') }
      try {
        return await ensure(adapter, options.signal, options.onProgress)
      } catch (error) {
        deps.log.warn('local-ai', `No se pudo encender ${server}: ${String(error)}`)
        return { ok: false, error: String(error) }
      }
    },

    async models(server, onFit, onProgress) {
      if (!enabled()) {
        onProgress?.({ phase: 'error', message: disabled().error })
        return []
      }
      const adapter = adapterOf(server)
      if (!adapter) return []
      const ready = await ensure(adapter, undefined, onProgress).catch(
        (error: unknown): ServerReady => ({ ok: false, error: String(error) })
      )
      if (!ready.ok) {
        onProgress?.({ phase: 'error', message: ready.error })
        return []
      }
      onProgress?.({ phase: 'ready' })
      const models = await adapter.listModels()
      const fixed = adapter.fixedContext()
      return models.map((model) => {
        const option: ModelOption = {
          server,
          key: model.key,
          name: model.name,
          suggestedNickname: suggestNickname(model.name),
          toolsHint: model.toolsHint,
          fit: PENDING_FIT
        }
        if (adapter.kind === 'other') {
          // No hay estimación posible: se carga lo que el usuario escribió a mano.
          option.fit = { fit: 'unknown', contextTokens: fixed }
          onFit(model.key, option.fit)
        } else {
          void limit(() => fitOf(adapter, model))
            .catch((): FitInfo => ({ fit: 'unknown', contextTokens: null }))
            .then((fit) => onFit(model.key, fit))
        }
        return option
      })
    },

    prepare(brain, options) {
      return serial(async () => {
        let result: Prepared
        try {
          result = enabled() ? await prepareNow(brain, options) : disabled()
        } catch (error) {
          deps.log.warn('local-ai', `No se pudo preparar el cerebro: ${String(error)}`)
          result = { ok: false, error: String(error) }
        }
        if (!result.ok && 'error' in result)
          options.onProgress({ phase: 'error', message: result.error })
        return result
      })
    },

    unloadOwned(except) {
      return serial(() =>
        unloadOwnedNow(except).catch((error: unknown) => {
          deps.log.warn('local-ai', `No se pudo liberar: ${String(error)}`)
        })
      )
    },

    idleSeconds,

    start() {
      if (cancel) return
      cancel = schedule(() => {
        if (deps.focused?.() ?? true) poll()
      }, POLL_MS)
      poll()
    },

    dispose() {
      cancel?.()
      cancel = null
    }
  }
}

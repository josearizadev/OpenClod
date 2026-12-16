import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { DEFAULT_SERVER_URL, normalizeBaseUrl } from '../../../../shared/local-ai'
import { t } from '../../../i18n'
import type { Logger } from '../../logger'
import {
  createLmsRunner,
  estimateArgs,
  isSafeModelKey,
  lmsPath,
  loadArgs,
  parseEstimate,
  type LmsRunner
} from '../lms-cli'
import { chatStream, type Endpoint } from '../openai-client'
import type {
  LoadedModel,
  LoadResult,
  ServerAdapter,
  ServerModel,
  ServerStatus,
  StartResult
} from './types'

/**
 * LM Studio (≥ 0.4.0): estado y modelos por la API v1 (`/api/v1/models`); encender, cargar y
 * estimar con `lms`. OpenClod carga siempre con el identificador `openclod/<clave>`: así reconoce
 * sus instancias aunque se reinicie, y no toca las que cargue el usuario. Liberar va por REST.
 *
 * Sin `lms` pero con el servidor encendido, carga por `POST /api/v1/models/load`, que no admite ni
 * identificador ni tiempo de liberación: esas instancias se apuntan como propias en memoria.
 */

const OWN_PREFIX = 'openclod/'
const DETECT_TIMEOUT_MS = 800
const REST_TIMEOUT_MS = 5_000
const START_TIMEOUT_MS = 30_000
const POLL_MS = 500
const LOAD_TIMEOUT_MS = 180_000
const ESTIMATE_TIMEOUT_MS = 30_000
const MAX_CACHED_ESTIMATES = 500

export interface LmStudioDeps {
  /** Dirección configurada; sin ella, la de serie. */
  baseUrl?: () => string | undefined
  /** Clave del servidor, descifrada justo antes de usarla. */
  apiKey?: () => string | null
  /** `null` = no hay `lms` en este equipo. Por defecto, el de la instalación si existe. */
  runLms?: LmsRunner | null
  /** `userData/delineante/estimates.json`; `null` = sin caché en disco. */
  cacheFile: string | null
  log: Pick<Logger, 'warn'>
  /** Para los tests. */
  pollMs?: number
  startTimeoutMs?: number
}

/* ── Lectura tolerante de `/api/v1/models` ── */

interface V1Instance {
  id: string
  contextTokens: number
}

interface V1Model {
  key: string
  type: string | null
  name: string
  bytes: number | null
  maxContext: number | null
  toolsHint: boolean | null
  instances: V1Instance[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const positive = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null

function parseModels(json: unknown): V1Model[] | null {
  const list = isRecord(json) ? json.models : null
  if (!Array.isArray(list)) return null
  const models: V1Model[] = []
  for (const item of list) {
    if (!isRecord(item) || typeof item.key !== 'string' || !item.key) continue
    const capabilities = isRecord(item.capabilities) ? item.capabilities : {}
    const instances: V1Instance[] = []
    for (const raw of Array.isArray(item.loaded_instances) ? item.loaded_instances : []) {
      if (!isRecord(raw) || typeof raw.id !== 'string' || !raw.id) continue
      const config = isRecord(raw.config) ? raw.config : {}
      const contextTokens = positive(config.context_length)
      if (contextTokens !== null) instances.push({ id: raw.id, contextTokens })
    }
    models.push({
      key: item.key,
      type: typeof item.type === 'string' ? item.type : null,
      name:
        typeof item.display_name === 'string' && item.display_name.trim()
          ? item.display_name.trim()
          : item.key,
      bytes: positive(item.size_bytes),
      maxContext: positive(item.max_context_length),
      toolsHint:
        typeof capabilities.trained_for_tool_use === 'boolean'
          ? capabilities.trained_for_tool_use
          : null,
      instances
    })
  }
  return models
}

/* ── Caché de estimaciones ── */

interface EstimateCache {
  get(key: string): number | undefined
  set(key: string, bytes: number): void
}

function createEstimateCache(file: string | null, log: Pick<Logger, 'warn'>): EstimateCache {
  let entries: Map<string, number> | null = null

  function load(): Map<string, number> {
    if (entries) return entries
    entries = new Map()
    if (!file) return entries
    try {
      const raw: unknown = JSON.parse(readFileSync(file, 'utf8'))
      if (isRecord(raw)) {
        for (const [key, value] of Object.entries(raw)) {
          if (positive(value) !== null) entries.set(key, value as number)
        }
      }
    } catch {
      // Sin caché todavía, o no se entiende: se empieza de cero.
    }
    return entries
  }

  function save(map: Map<string, number>): void {
    if (!file) return
    const tmp = `${file}.tmp`
    try {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(tmp, `${JSON.stringify(Object.fromEntries(map))}\n`, 'utf8')
      renameSync(tmp, file)
    } catch (error) {
      rmSync(tmp, { force: true })
      log.warn('local-ai', `No se pudo guardar la caché de estimaciones: ${String(error)}`)
    }
  }

  return {
    get: (key) => load().get(key),
    set(key, bytes) {
      const map = load()
      map.delete(key)
      map.set(key, bytes)
      // Se olvidan las más antiguas.
      while (map.size > MAX_CACHED_ESTIMATES) map.delete(map.keys().next().value as string)
      save(map)
    }
  }
}

/* ── Adaptador ── */

const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const timer = setTimeout(done, ms)
    function done(): void {
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    signal?.addEventListener('abort', done, { once: true })
  })

/** Última línea con texto de la salida de `lms`, para el mensaje de error. */
function lastLine(output: string): string {
  const lines = output
    .split(/[\r\n]+/)
    .map((line) => line.trim())
    .filter(Boolean)
  const line = lines.at(-1) ?? ''
  return line.length > 200 ? `${line.slice(0, 200)}…` : line
}

export function createLmStudioAdapter(deps: LmStudioDeps): ServerAdapter {
  const installedRunner = createLmsRunner(lmsPath())
  /** `lms`, si está; se mira cada vez por si se instala con OpenClod abierto. */
  const lms = (): LmsRunner | null =>
    deps.runLms !== undefined ? deps.runLms : existsSync(lmsPath()) ? installedRunner : null
  const pollMs = deps.pollMs ?? POLL_MS
  const startTimeoutMs = deps.startTimeoutMs ?? START_TIMEOUT_MS
  const cache = createEstimateCache(deps.cacheFile, deps.log)
  /** Instancias cargadas por REST (sin `lms`): clave → `instance_id`. Solo mientras dure el arranque. */
  const restOwned = new Map<string, string>()

  function endpoint(): Endpoint {
    return {
      baseUrl: normalizeBaseUrl(deps.baseUrl?.() ?? DEFAULT_SERVER_URL.lmstudio),
      apiKey: deps.apiKey?.() ?? null
    }
  }

  async function request(
    method: 'GET' | 'POST',
    path: string,
    options: { body?: unknown; timeoutMs: number; signal?: AbortSignal }
  ): Promise<{ status: number; json: unknown } | null> {
    const target = endpoint()
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (options.body !== undefined) headers['Content-Type'] = 'application/json'
    if (target.apiKey) headers.Authorization = `Bearer ${target.apiKey}`
    const timeout = AbortSignal.timeout(options.timeoutMs)
    try {
      const response = await fetch(`${target.baseUrl}${path}`, {
        method,
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: options.signal ? AbortSignal.any([timeout, options.signal]) : timeout
      })
      const text = await response.text()
      let json: unknown = null
      try {
        json = JSON.parse(text)
      } catch {
        // Cuerpo que no es JSON: solo cuenta el código.
      }
      return { status: response.status, json }
    } catch {
      return null
    }
  }

  async function models(timeoutMs = REST_TIMEOUT_MS): Promise<V1Model[] | null> {
    const response = await request('GET', '/api/v1/models', { timeoutMs })
    if (response?.status !== 200) return null
    return parseModels(response.json)
  }

  const isOwned = (instanceId: string): boolean =>
    instanceId.startsWith(OWN_PREFIX) || [...restOwned.values()].includes(instanceId)

  async function loadedList(): Promise<LoadedModel[]> {
    const list = await models()
    if (!list) return []
    return list.flatMap((model) =>
      model.instances.map((instance) => ({
        key: model.key,
        instanceId: instance.id,
        contextTokens: instance.contextTokens,
        owned: isOwned(instance.id),
        bytes: model.bytes
      }))
    )
  }

  async function unloadInstance(instanceId: string): Promise<boolean> {
    const response = await request('POST', '/api/v1/models/unload', {
      body: { instance_id: instanceId },
      timeoutMs: REST_TIMEOUT_MS * 6
    })
    const ok = response?.status === 200
    if (!ok)
      deps.log.warn(
        'local-ai',
        `LM Studio no liberó ${instanceId} (${response?.status ?? 'sin respuesta'})`
      )
    for (const [key, id] of restOwned) if (id === instanceId) restOwned.delete(key)
    return ok
  }

  async function unload(key: string, which: 'owned' | 'foreign'): Promise<void> {
    const targets = (await loadedList()).filter(
      (model) => model.key === key && model.owned === (which === 'owned')
    )
    for (const target of targets) await unloadInstance(target.instanceId)
  }

  async function loadWithLms(
    run: LmsRunner,
    key: string,
    contextTokens: number,
    idleS: number,
    signal?: AbortSignal
  ): Promise<LoadResult> {
    // El identificador tiene que estar libre: si ya hay una instancia propia, se libera antes.
    await unload(key, 'owned')
    const result = await run(loadArgs(key, contextTokens, idleS), {
      timeoutMs: LOAD_TIMEOUT_MS,
      signal
    })
    if (result.ok) return { ok: true }
    if (result.reason === 'aborted') return { ok: false, reason: t('Parado a mano') }
    if (result.reason === 'timeout') {
      return { ok: false, reason: t('LM Studio ha tardado demasiado en cargar el modelo.') }
    }
    deps.log.warn('local-ai', `lms load ${key} falló: ${lastLine(result.output)}`)
    return {
      ok: false,
      reason: t('LM Studio no ha podido cargar el modelo: {detail}', {
        detail: lastLine(result.output) || result.reason
      })
    }
  }

  async function loadWithRest(
    key: string,
    contextTokens: number,
    signal?: AbortSignal
  ): Promise<LoadResult> {
    const response = await request('POST', '/api/v1/models/load', {
      body: { model: key, context_length: contextTokens },
      timeoutMs: LOAD_TIMEOUT_MS,
      signal
    })
    if (signal?.aborted) return { ok: false, reason: t('Parado a mano') }
    const json = response?.json
    if (response?.status === 200 && isRecord(json) && typeof json.instance_id === 'string') {
      restOwned.set(key, json.instance_id)
      return { ok: true }
    }
    const error = isRecord(json) && isRecord(json.error) ? json.error.message : null
    const detail = typeof error === 'string' ? error : String(response?.status ?? '')
    deps.log.warn('local-ai', `LM Studio no cargó ${key} por REST: ${detail}`)
    return { ok: false, reason: t('LM Studio no ha podido cargar el modelo: {detail}', { detail }) }
  }

  return {
    id: 'lmstudio',
    kind: 'lmstudio',

    async detect(): Promise<ServerStatus> {
      const v1 = await request('GET', '/api/v1/models', { timeoutMs: DETECT_TIMEOUT_MS })
      let running = v1?.status === 200
      let outdated = false
      if (!running && v1?.status === 404) {
        // Responde, pero sin la API v1: versión anterior a la 0.4.0.
        const compat = await request('GET', '/v1/models', { timeoutMs: DETECT_TIMEOUT_MS })
        outdated = compat?.status === 200
        running = outdated
      }
      // Sin `lms` pero encendido cuenta como instalado: se puede usar, aunque no encender.
      return { installed: lms() !== null || running, running, outdated }
    },

    async start(signal?: AbortSignal): Promise<StartResult> {
      const deadline = Date.now() + startTimeoutMs
      if (await models(DETECT_TIMEOUT_MS)) return { ok: true }
      const runLms = lms()
      if (!runLms) return { ok: false, reason: t('LM Studio no está instalado en este equipo.') }
      const options = { timeoutMs: startTimeoutMs, signal }
      let started = await runLms(['server', 'start'], options)
      if (!started.ok && started.reason !== 'aborted') {
        // Sin proceso de LM Studio: se levanta el servicio y se repite.
        await runLms(['daemon', 'up'], options)
        started = await runLms(['server', 'start'], options)
      }
      while (!signal?.aborted) {
        if (await models(DETECT_TIMEOUT_MS)) return { ok: true }
        if (Date.now() >= deadline) break
        await sleep(pollMs, signal)
      }
      if (signal?.aborted) return { ok: false, reason: t('Parado a mano') }
      if (!started.ok)
        deps.log.warn('local-ai', `lms server start falló: ${lastLine(started.output)}`)
      return {
        ok: false,
        reason: t('LM Studio no ha arrancado. Ábrelo a mano una vez y pulsa Reintentar.')
      }
    },

    async listModels(): Promise<ServerModel[]> {
      const list = await models()
      if (!list) return []
      return list
        .filter((model) => model.type !== 'embedding')
        .map(({ key, name, bytes, maxContext, toolsHint }) => ({
          key,
          name,
          bytes,
          maxContext,
          toolsHint
        }))
    },

    loaded: loadedList,

    async estimate(model: ServerModel, contextTokens: number): Promise<number | null> {
      const runLms = lms()
      if (!runLms || !isSafeModelKey(model.key)) return null
      const cacheKey = `lmstudio|${model.key}|${model.bytes ?? ''}|${contextTokens}`
      const cached = cache.get(cacheKey)
      if (cached !== undefined) return cached
      const result = await runLms(estimateArgs(model.key, contextTokens), {
        timeoutMs: ESTIMATE_TIMEOUT_MS
      })
      const bytes = result.ok ? parseEstimate(result.output) : null
      if (bytes === null) {
        deps.log.warn('local-ai', `Sin estimación de ${model.key} con ${contextTokens}`)
        return null
      }
      cache.set(cacheKey, bytes)
      return bytes
    },

    async load(key, contextTokens, idleS, signal): Promise<LoadResult> {
      if (!isSafeModelKey(key))
        return { ok: false, reason: t('El nombre del modelo no es válido.') }
      const runLms = lms()
      return runLms
        ? loadWithLms(runLms, key, contextTokens, idleS, signal)
        : loadWithRest(key, contextTokens, signal)
    },

    unload,

    chat(key) {
      // LM Studio reinicia el temporizador de liberación con cada petición.
      return {
        endpoint: endpoint(),
        chat: chatStream,
        model: restOwned.get(key) ?? `${OWN_PREFIX}${key}`
      }
    },

    fixedContext: () => null
  }
}

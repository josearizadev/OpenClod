import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DEFAULT_SERVER_URL, normalizeBaseUrl } from '../../../../shared/local-ai'
import { t } from '../../../i18n'
import type { Logger } from '../../logger'
import { ollamaChat } from '../ollama-chat'
import { isRecord, type Endpoint } from '../openai-client'
import type {
  ChatFn,
  LoadedModel,
  LoadResult,
  ServerAdapter,
  ServerModel,
  ServerStatus,
  StartResult
} from './types'

/**
 * Ollama, por su API propia: `/api/tags` y `/api/show` para los modelos, `/api/ps` para lo cargado
 * y `/api/chat` para cargar (con `messages: []`), liberar (`keep_alive: 0`) y conversar. Ollama no
 * pone nombre a lo que carga cada cual, así que OpenClod apunta en `owned.json` lo que cargó él.
 * Tampoco estima memoria: se calcula con el tamaño del modelo y su caché de atención.
 */

const DETECT_TIMEOUT_MS = 800
const REST_TIMEOUT_MS = 5_000
const START_TIMEOUT_MS = 30_000
const POLL_MS = 500
const LOAD_TIMEOUT_MS = 180_000
const GIB = 1024 ** 3
/** Margen para el resto de la memoria que usa el modelo al cargarse. */
const ESTIMATE_MARGIN = 0.5 * GIB

/** `%LOCALAPPDATA%\Programs\Ollama`; fuera de Windows, `null` (solo se mira si responde). */
export function ollamaDir(
  platform: NodeJS.Platform = process.platform,
  localAppData = process.env.LOCALAPPDATA
): string | null {
  return platform === 'win32' && localAppData ? join(localAppData, 'Programs', 'Ollama') : null
}

/** Lanza un programa desligado de OpenClod, sin ventana ni shell; `false` si no se pudo. */
export type Spawner = (file: string, args: string[]) => boolean

const spawnDetached: Spawner = (file, args) => {
  try {
    const child = spawn(file, args, {
      detached: true,
      windowsHide: true,
      stdio: 'ignore',
      shell: false
    })
    child.on('error', () => undefined)
    child.unref()
    return true
  } catch {
    return false
  }
}

export interface OllamaDeps {
  /** Dirección configurada; sin ella, la de serie. */
  baseUrl?: () => string | undefined
  /** Clave del servidor, descifrada justo antes de usarla. */
  apiKey?: () => string | null
  /** Carpeta del programa; `null` = no se busca. Por defecto, `ollamaDir()`. */
  programDir?: string | null
  spawn?: Spawner
  /** `userData/delineante/owned.json`; `null` = solo en memoria. */
  ownedFile: string | null
  log: Pick<Logger, 'warn'>
  /** Para los tests. */
  pollMs?: number
  startTimeoutMs?: number
  now?: () => number
}

/* ── Lectura tolerante de la API ── */

interface TagModel {
  key: string
  bytes: number | null
  digest: string | null
}

/** Datos de `/api/show` que importan. */
interface ShowInfo {
  maxContext: number | null
  toolsHint: boolean | null
  embedding: boolean
  layers: number | null
  kvHeads: number | null
  keyDim: number | null
}

const positive = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null

/** Algunos modelos dan un valor por capa: se toma el mayor. */
const positiveOrMax = (value: unknown): number | null =>
  Array.isArray(value)
    ? value.reduce<number | null>((max, v) => {
        const n = positive(v)
        return n !== null && (max === null || n > max) ? n : max
      }, null)
    : positive(value)

function parseTags(json: unknown): TagModel[] | null {
  const list = isRecord(json) ? json.models : null
  if (!Array.isArray(list)) return null
  const models: TagModel[] = []
  for (const item of list) {
    if (!isRecord(item)) continue
    const key =
      typeof item.model === 'string' && item.model
        ? item.model
        : typeof item.name === 'string'
          ? item.name
          : ''
    if (!key) continue
    models.push({
      key,
      bytes: positive(item.size),
      digest: typeof item.digest === 'string' && item.digest ? item.digest : null
    })
  }
  return models
}

export function parseShow(json: unknown): ShowInfo | null {
  if (!isRecord(json)) return null
  const info = isRecord(json.model_info) ? json.model_info : {}
  const capabilities = Array.isArray(json.capabilities)
    ? json.capabilities.filter((c): c is string => typeof c === 'string')
    : null
  const arch = typeof info['general.architecture'] === 'string' ? info['general.architecture'] : ''
  const field = (name: string): unknown => (arch ? info[`${arch}.${name}`] : undefined)
  const embeddingLength = positive(field('embedding_length'))
  const heads = positiveOrMax(field('attention.head_count'))
  const keyDim =
    positive(field('attention.key_length')) ??
    (embeddingLength !== null && heads !== null ? embeddingLength / heads : null)
  return {
    maxContext: positive(field('context_length')),
    toolsHint: capabilities ? capabilities.includes('tools') : null,
    embedding:
      capabilities !== null &&
      capabilities.includes('embedding') &&
      !capabilities.includes('completion'),
    layers: positive(field('block_count')),
    kvHeads: positiveOrMax(field('attention.head_count_kv')),
    keyDim
  }
}

/**
 * Memoria del modelo con `contextTokens`: el archivo más la caché de atención en f16 (claves y
 * valores, 2 B cada uno) y un margen. `null` si falta algún dato.
 */
export function estimateBytes(
  bytes: number | null,
  info: Pick<ShowInfo, 'layers' | 'kvHeads' | 'keyDim'> | null,
  contextTokens: number
): number | null {
  if (bytes === null || !info || !info.layers || !info.kvHeads || !info.keyDim) return null
  const cache = 2 * info.layers * info.kvHeads * info.keyDim * 2 * contextTokens
  return Math.round(bytes + cache + ESTIMATE_MARGIN)
}

/** `idleS` → `keep_alive`: `"10m"`, `"90s"` o `-1` (no liberar). */
export function keepAlive(idleS: number): string | number {
  if (idleS <= 0) return -1
  return idleS % 60 === 0 ? `${idleS / 60}m` : `${idleS}s`
}

/* ── Lo que cargó OpenClod ── */

interface OwnedRecord {
  model: string
  contextTokens: number
  loadedAt: number
}

function readOwned(file: string | null): OwnedRecord | null {
  if (!file) return null
  try {
    const raw: unknown = JSON.parse(readFileSync(file, 'utf8'))
    const record = isRecord(raw) && isRecord(raw.ollama) ? raw.ollama : null
    if (!record || typeof record.model !== 'string' || !record.model) return null
    const contextTokens = positive(record.contextTokens)
    if (contextTokens === null) return null
    return { model: record.model, contextTokens, loadedAt: positive(record.loadedAt) ?? 0 }
  } catch {
    return null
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

function errorText(json: unknown, status: number | undefined): string {
  if (isRecord(json) && typeof json.error === 'string') return json.error
  return String(status ?? '')
}

export function createOllamaAdapter(deps: OllamaDeps): ServerAdapter {
  const programDir = deps.programDir !== undefined ? deps.programDir : ollamaDir()
  const launch = deps.spawn ?? spawnDetached
  const pollMs = deps.pollMs ?? POLL_MS
  const startTimeoutMs = deps.startTimeoutMs ?? START_TIMEOUT_MS
  const now = deps.now ?? Date.now
  /** `/api/show` por `digest` (o por clave si no hay). */
  const shows = new Map<string, ShowInfo>()
  /** Último `listModels`: clave → datos para estimar. */
  const known = new Map<string, ShowInfo>()
  /** Memoria de trabajo con la que está cargado cada modelo, para mandarla en cada petición. */
  const contexts = new Map<string, number>()
  let owned: OwnedRecord | null | undefined

  const program = (name: string): string | null => {
    if (!programDir) return null
    const file = join(programDir, name)
    return existsSync(file) ? file : null
  }

  function endpoint(): Endpoint {
    return {
      baseUrl: normalizeBaseUrl(deps.baseUrl?.() ?? DEFAULT_SERVER_URL.ollama),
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

  async function running(timeoutMs = DETECT_TIMEOUT_MS): Promise<boolean> {
    const response = await request('GET', '/api/version', { timeoutMs })
    return response?.status === 200
  }

  function getOwned(): OwnedRecord | null {
    if (owned === undefined) owned = readOwned(deps.ownedFile)
    return owned
  }

  function setOwned(record: OwnedRecord | null): void {
    owned = record
    const file = deps.ownedFile
    if (!file) return
    const tmp = `${file}.tmp`
    try {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(tmp, `${JSON.stringify({ ollama: record })}\n`, 'utf8')
      renameSync(tmp, file)
    } catch (error) {
      rmSync(tmp, { force: true })
      deps.log.warn('local-ai', `No se pudo guardar owned.json: ${String(error)}`)
    }
  }

  async function show(model: TagModel): Promise<ShowInfo | null> {
    const cacheKey = model.digest ?? model.key
    const cached = shows.get(cacheKey)
    if (cached) return cached
    const response = await request('POST', '/api/show', {
      body: { model: model.key },
      timeoutMs: REST_TIMEOUT_MS
    })
    const info = response?.status === 200 ? parseShow(response.json) : null
    if (info) shows.set(cacheKey, info)
    else deps.log.warn('local-ai', `Ollama no dio los datos de ${model.key}`)
    return info
  }

  async function loaded(): Promise<LoadedModel[]> {
    const response = await request('GET', '/api/ps', { timeoutMs: REST_TIMEOUT_MS })
    const list = response?.status === 200 && isRecord(response.json) ? response.json.models : null
    if (!Array.isArray(list)) return []
    const mine = getOwned()
    const result: LoadedModel[] = []
    for (const item of list) {
      if (!isRecord(item)) continue
      const key =
        typeof item.model === 'string' && item.model
          ? item.model
          : typeof item.name === 'string'
            ? item.name
            : ''
      if (!key) continue
      const isOwned = mine?.model === key
      // Versiones antiguas no dicen la memoria: 0 = «menos de la que hace falta».
      const contextTokens =
        positive(item.context_length) ?? (isOwned && mine ? mine.contextTokens : 0)
      if (contextTokens > 0) contexts.set(key, contextTokens)
      result.push({
        key,
        instanceId: key,
        contextTokens,
        owned: isOwned,
        bytes: positive(item.size)
      })
    }
    return result
  }

  async function release(key: string): Promise<boolean> {
    const response = await request('POST', '/api/chat', {
      body: { model: key, messages: [], keep_alive: 0 },
      timeoutMs: REST_TIMEOUT_MS * 6
    })
    const ok = response?.status === 200
    if (!ok)
      deps.log.warn('local-ai', `Ollama no liberó ${key} (${response?.status ?? 'sin respuesta'})`)
    return ok
  }

  const chat: (key: string, idleS: number) => ChatFn = (key, idleS) => (target, req, options) =>
    ollamaChat(
      target,
      {
        ...req,
        numCtx: req.numCtx ?? contexts.get(key),
        keepAlive: req.keepAlive ?? keepAlive(idleS)
      },
      options
    )

  return {
    id: 'ollama',
    kind: 'ollama',

    async detect(): Promise<ServerStatus> {
      const up = await running()
      // Encendido sin el programa a la vista (otra instalación) también cuenta como instalado.
      const installed = up || program('ollama.exe') !== null || program('ollama app.exe') !== null
      return { installed, running: up, outdated: false }
    },

    async start(signal?: AbortSignal): Promise<StartResult> {
      const deadline = now() + startTimeoutMs
      if (await running()) return { ok: true }
      // La app de la bandeja arranca el servidor; si no está, el servidor directamente.
      const app = program('ollama app.exe')
      const cli = program('ollama.exe')
      const launched = app ? launch(app, []) : cli ? launch(cli, ['serve']) : null
      if (launched === null) {
        return { ok: false, reason: t('Ollama no está instalado en este equipo.') }
      }
      if (!launched) deps.log.warn('local-ai', 'No se pudo lanzar Ollama')
      while (!signal?.aborted) {
        if (await running()) return { ok: true }
        if (now() >= deadline) break
        await sleep(pollMs, signal)
      }
      if (signal?.aborted) return { ok: false, reason: t('Parado a mano') }
      return {
        ok: false,
        reason: t('Ollama no ha arrancado. Ábrelo a mano una vez y pulsa Reintentar.')
      }
    },

    async listModels(): Promise<ServerModel[]> {
      const response = await request('GET', '/api/tags', { timeoutMs: REST_TIMEOUT_MS })
      const tags = response?.status === 200 ? parseTags(response.json) : null
      if (!tags) return []
      const infos = await Promise.all(tags.map((tag) => show(tag)))
      const models: ServerModel[] = []
      tags.forEach((tag, i) => {
        const info = infos[i] ?? null
        if (info?.embedding) return
        if (info) known.set(tag.key, info)
        models.push({
          key: tag.key,
          name: tag.key,
          bytes: tag.bytes,
          maxContext: info?.maxContext ?? null,
          toolsHint: info?.toolsHint ?? null
        })
      })
      return models
    },

    loaded,

    async estimate(model: ServerModel, contextTokens: number): Promise<number | null> {
      let info = known.get(model.key) ?? null
      if (!info) {
        info = await show({ key: model.key, bytes: model.bytes, digest: null })
        if (info) known.set(model.key, info)
      }
      return estimateBytes(model.bytes, info, contextTokens)
    },

    async load(key, contextTokens, idleS, signal): Promise<LoadResult> {
      const response = await request('POST', '/api/chat', {
        body: {
          model: key,
          messages: [],
          keep_alive: keepAlive(idleS),
          options: { num_ctx: contextTokens }
        },
        timeoutMs: LOAD_TIMEOUT_MS,
        signal
      })
      if (signal?.aborted) return { ok: false, reason: t('Parado a mano') }
      if (response?.status === 200) {
        contexts.set(key, contextTokens)
        setOwned({ model: key, contextTokens, loadedAt: now() })
        return { ok: true }
      }
      if (!response) {
        // Sin respuesta en 180 s o servidor caído.
        deps.log.warn('local-ai', `Ollama no respondió al cargar ${key}`)
        return { ok: false, reason: t('Ollama no ha respondido al cargar el modelo.') }
      }
      const detail = errorText(response.json, response.status)
      deps.log.warn('local-ai', `Ollama no cargó ${key}: ${detail}`)
      return { ok: false, reason: t('Ollama no ha podido cargar el modelo: {detail}', { detail }) }
    },

    async unload(key, which): Promise<void> {
      const targets = (await loaded()).filter(
        (model) => model.key === key && model.owned === (which === 'owned')
      )
      for (const target of targets) {
        const ok = await release(target.key)
        if (ok) contexts.delete(target.key)
        if (ok && target.owned) setOwned(null)
      }
    },

    chat(key, idleS) {
      return { endpoint: endpoint(), chat: chat(key, idleS), model: key }
    },

    fixedContext: () => null
  }
}

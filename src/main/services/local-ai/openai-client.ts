import { normalizeBaseUrl } from '../../../shared/local-ai'

/**
 * Cliente mínimo de la API compatible con OpenAI (LM Studio, Ollama, llama.cpp, vLLM…): lista de
 * modelos y `chat/completions` con streaming SSE. Nunca lanza: todo fallo vuelve como un error
 * tipado. La clave solo viaja en la cabecera y no entra en ningún error.
 */

export interface Endpoint {
  baseUrl: string
  /** Clave del perfil, descifrada justo antes de la llamada. */
  apiKey?: string | null
}

/**
 * `server`: el servidor contesta 200 pero manda un objeto `error` (LM Studio lo hace dentro del
 * flujo SSE, p. ej. cuando la petición no cabe en el contexto cargado).
 */
export type ClientErrorCode =
  'unreachable' | 'http' | 'server' | 'timeout' | 'bad-response' | 'aborted'

export interface ClientError {
  code: ClientErrorCode
  /** Solo en `http`. */
  status?: number
  /** Texto corto del servidor o del fallo, sin cabeceras ni claves. */
  detail?: string
}

export type ClientResult<T> = ({ ok: true } & T) | ({ ok: false } & ClientError)

export interface ModelInfo {
  id: string
  /** `owned_by`: sirve para reconocer el servidor. */
  ownedBy: string | null
}

export type ChatMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: AssistantToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string }

export interface AssistantToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

export interface ToolDefinition {
  type: 'function'
  function: { name: string; description: string; parameters: Record<string, unknown> }
}

export interface ToolCall {
  id: string
  name: string
  /** Argumentos tal como llegaron, para devolverlos en el historial. */
  rawArgs: string
  /** Argumentos leídos; `undefined` si `argsError`. */
  args: unknown
  /** Por qué no se pudieron leer los argumentos. */
  argsError: string | null
}

export interface ChatRequest {
  model: string
  messages: ChatMessage[]
  tools?: ToolDefinition[]
  temperature?: number
  maxTokens?: number
  /** Memoria de trabajo con la que cargar el modelo (solo Ollama; `chatStream` lo ignora). */
  numCtx?: number
  /** Cuánto mantenerlo cargado tras la petición: `"10m"` o `-1` (solo Ollama). */
  keepAlive?: string | number
}

export interface ChatOptions {
  signal?: AbortSignal
  /** Tiempo máximo **sin recibir datos**, no total. */
  idleTimeoutMs: number
  /** Cada trozo de texto según llega. */
  onText?: (delta: string) => void
}

export interface ChatResponse {
  text: string
  toolCalls: ToolCall[]
  /** Las llamadas venían en el texto (`<tool_call>`), no en `tool_calls`. */
  fallback: boolean
  usage: { promptTokens: number; completionTokens: number } | null
  finish: string | null
}

const MODELS_TIMEOUT_MS = 3000
/** Tope de lo que se acepta de una respuesta. */
export const MAX_RESPONSE_BYTES = 2 * 1024 * 1024
const MAX_DETAIL = 300

function url(endpoint: Endpoint, path: string): string {
  return `${normalizeBaseUrl(endpoint.baseUrl)}/v1/${path}`
}

function headers(endpoint: Endpoint, json: boolean): Record<string, string> {
  const result: Record<string, string> = { Accept: json ? 'application/json' : 'text/event-stream' }
  if (!json) result['Content-Type'] = 'application/json'
  if (endpoint.apiKey) result.Authorization = `Bearer ${endpoint.apiKey}`
  return result
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function short(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > MAX_DETAIL ? `${flat.slice(0, MAX_DETAIL)}…` : flat
}

/** Mensaje de error del cuerpo (`{ error: "…" }` o `{ error: { message } }`) o el texto tal cual. */
export function errorDetail(body: string): string | undefined {
  try {
    const json: unknown = JSON.parse(body)
    if (isRecord(json)) {
      const error = json.error
      if (typeof error === 'string') return short(error)
      if (isRecord(error) && typeof error.message === 'string') return short(error.message)
      if (typeof json.message === 'string') return short(json.message)
    }
  } catch {
    // No es JSON.
  }
  return body.trim() ? short(body) : undefined
}

/**
 * Controla el tiempo sin datos y la señal de quien llama. `touch()` reinicia la cuenta; `reason`
 * dice por qué se abortó.
 */
export function watchdog(
  idleMs: number,
  outer?: AbortSignal
): {
  signal: AbortSignal
  touch: () => void
  done: () => void
  reason: () => 'timeout' | 'aborted' | null
} {
  const controller = new AbortController()
  let reason: 'timeout' | 'aborted' | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  const abort = (why: 'timeout' | 'aborted'): void => {
    if (reason) return
    reason = why
    controller.abort()
  }
  const onOuter = (): void => abort('aborted')
  if (outer?.aborted) abort('aborted')
  else outer?.addEventListener('abort', onOuter, { once: true })
  const touch = (): void => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => abort('timeout'), idleMs)
  }
  touch()
  return {
    signal: controller.signal,
    touch,
    done: () => {
      if (timer) clearTimeout(timer)
      outer?.removeEventListener('abort', onOuter)
    },
    reason: () => reason
  }
}

export function fetchFailure(error: unknown, reason: 'timeout' | 'aborted' | null): ClientError {
  if (reason) return { code: reason }
  const cause = error instanceof Error && isRecord(error.cause) ? error.cause : null
  const code = cause && typeof cause.code === 'string' ? cause.code : null
  return { code: 'unreachable', ...(code ? { detail: code } : {}) }
}

/** `GET /v1/models`. */
export async function listModels(
  endpoint: Endpoint,
  options: { timeoutMs?: number; signal?: AbortSignal } = {}
): Promise<ClientResult<{ models: ModelInfo[] }>> {
  const guard = watchdog(options.timeoutMs ?? MODELS_TIMEOUT_MS, options.signal)
  try {
    const response = await fetch(url(endpoint, 'models'), {
      headers: headers(endpoint, true),
      signal: guard.signal
    })
    const body = await response.text()
    if (!response.ok) {
      const detail = errorDetail(body)
      return { ok: false, code: 'http', status: response.status, ...(detail ? { detail } : {}) }
    }
    let json: unknown
    try {
      json = JSON.parse(body)
    } catch {
      return { ok: false, code: 'bad-response', detail: 'invalid JSON' }
    }
    const data = isRecord(json) ? json.data : null
    if (!Array.isArray(data)) return { ok: false, code: 'bad-response', detail: 'missing data' }
    const models: ModelInfo[] = []
    for (const item of data) {
      if (!isRecord(item) || typeof item.id !== 'string' || !item.id) continue
      models.push({
        id: item.id,
        ownedBy: typeof item.owned_by === 'string' ? item.owned_by : null
      })
    }
    return { ok: true, models }
  } catch (error) {
    return { ok: false, ...fetchFailure(error, guard.reason()) }
  } finally {
    guard.done()
  }
}

/* ── Acumulación de la respuesta ── */

interface PartialCall {
  id: string
  name: string
  args: string
}

interface Accumulator {
  text: string
  calls: PartialCall[]
  usage: ChatResponse['usage']
  finish: string | null
}

function readUsage(value: unknown): ChatResponse['usage'] {
  if (!isRecord(value)) return null
  const prompt = value.prompt_tokens
  const completion = value.completion_tokens
  if (typeof prompt !== 'number' || typeof completion !== 'number') return null
  return { promptTokens: prompt, completionTokens: completion }
}

function argsText(value: unknown): string {
  if (typeof value === 'string') return value
  if (value === undefined || value === null) return ''
  return JSON.stringify(value)
}

/** Junta un trozo de `tool_calls`: por índice, o por id si el servidor no manda índice. */
function mergeToolCall(acc: Accumulator, raw: unknown): void {
  if (!isRecord(raw)) return
  const fn = isRecord(raw.function) ? raw.function : {}
  const id = typeof raw.id === 'string' ? raw.id : ''
  let index = typeof raw.index === 'number' ? raw.index : -1
  if (index < 0) {
    index = id ? acc.calls.findIndex((call) => call.id === id) : acc.calls.length - 1
    if (index < 0) index = acc.calls.length
  }
  const call = (acc.calls[index] ??= { id: '', name: '', args: '' })
  if (id && !call.id) call.id = id
  const name = typeof fn.name === 'string' ? fn.name : ''
  // Algunos servidores repiten el nombre en cada trozo.
  if (name && name !== call.name) call.name += name
  call.args += argsText(fn.arguments)
}

/** Aplica un objeto `chat.completion.chunk` (o `chat.completion` entero). Devuelve un error si trae uno. */
function applyChunk(
  acc: Accumulator,
  chunk: unknown,
  onText?: (delta: string) => void
): ClientError | null {
  if (!isRecord(chunk)) return { code: 'bad-response', detail: 'invalid chunk' }
  if (chunk.error !== undefined) {
    return { code: 'server', detail: errorDetail(JSON.stringify(chunk)) ?? 'server error' }
  }
  const usage = readUsage(chunk.usage)
  if (usage) acc.usage = usage
  const choices = Array.isArray(chunk.choices) ? chunk.choices : []
  const choice: unknown = choices[0]
  if (!isRecord(choice)) return null
  const delta = isRecord(choice.delta)
    ? choice.delta
    : isRecord(choice.message)
      ? choice.message
      : {}
  if (typeof delta.content === 'string' && delta.content) {
    acc.text += delta.content
    onText?.(delta.content)
  }
  if (Array.isArray(delta.tool_calls)) for (const call of delta.tool_calls) mergeToolCall(acc, call)
  if (typeof choice.finish_reason === 'string') acc.finish = choice.finish_reason
  return null
}

export function parseArgs(raw: string): { args: unknown; argsError: string | null } {
  if (!raw.trim()) return { args: {}, argsError: null }
  try {
    const args: unknown = JSON.parse(raw)
    if (typeof args === 'string') {
      // Argumentos codificados dos veces.
      const inner: unknown = JSON.parse(args)
      return { args: inner, argsError: null }
    }
    return { args, argsError: null }
  } catch (error) {
    return { args: undefined, argsError: error instanceof Error ? error.message : 'invalid JSON' }
  }
}

const TOOL_CALL_TAG = /<tool_call>([\s\S]*?)(?:<\/tool_call>|$)/g

/**
 * Respaldo para modelos que escriben las llamadas en el texto (`<tool_call>{"name", "arguments"}`)
 * cuando el servidor no las traduce. Devuelve las llamadas y el texto sin ellas.
 */
export function extractTextToolCalls(text: string): { text: string; calls: ToolCall[] } {
  const calls: ToolCall[] = []
  if (!text.includes('<tool_call>')) return { text, calls }
  const rest = text.replace(TOOL_CALL_TAG, (_match, body: string) => {
    const id = `call_text_${calls.length}`
    const inner = body.trim()
    let parsed: unknown
    try {
      parsed = JSON.parse(inner)
    } catch (error) {
      const name = /"name"\s*:\s*"([^"]+)"/.exec(inner)?.[1] ?? ''
      const argsError = error instanceof Error ? error.message : 'invalid JSON'
      calls.push({ id, name, rawArgs: inner, args: undefined, argsError })
      return ''
    }
    const name = isRecord(parsed) && typeof parsed.name === 'string' ? parsed.name : ''
    const rawArgs = isRecord(parsed) ? argsText(parsed.arguments ?? parsed.parameters) : ''
    calls.push({ id, name, rawArgs, ...parseArgs(rawArgs) })
    return ''
  })
  return { text: rest.trim(), calls }
}

function finish(acc: Accumulator): ChatResponse {
  const native = acc.calls
    .filter((call) => call.name || call.args)
    .map((call, i): ToolCall => ({
      id: call.id || `call_${i}`,
      name: call.name,
      rawArgs: call.args,
      ...parseArgs(call.args)
    }))
  if (native.length > 0) {
    return {
      text: acc.text,
      toolCalls: native,
      fallback: false,
      usage: acc.usage,
      finish: acc.finish
    }
  }
  const extracted = extractTextToolCalls(acc.text)
  return {
    text: extracted.text,
    toolCalls: extracted.calls,
    fallback: extracted.calls.length > 0,
    usage: acc.usage,
    finish: acc.finish
  }
}

/**
 * Lee el cuerpo SSE: eventos separados por una línea en blanco, con una o varias líneas `data:`.
 * Termina con `[DONE]`; un corte antes de `[DONE]` y sin `finish_reason` es `bad-response`.
 */
async function readStream(
  body: ReadableStream<Uint8Array>,
  acc: Accumulator,
  touch: () => void,
  onText?: (delta: string) => void
): Promise<ClientError | null> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let data: string[] = []
  let received = 0
  let done = false
  const bad = (detail: string): ClientError => ({ code: 'bad-response', detail })

  const dispatch = (): ClientError | null => {
    if (data.length === 0) return null
    const payload = data.join('\n')
    data = []
    if (payload.trim() === '[DONE]') {
      done = true
      return null
    }
    let chunk: unknown
    try {
      chunk = JSON.parse(payload)
    } catch {
      return bad('invalid JSON in stream')
    }
    return applyChunk(acc, chunk, onText)
  }

  const line = (raw: string): ClientError | null => {
    if (raw === '') return dispatch()
    if (raw.startsWith(':')) return null
    const colon = raw.indexOf(':')
    const field = colon < 0 ? raw : raw.slice(0, colon)
    if (field !== 'data') return null
    let value = colon < 0 ? '' : raw.slice(colon + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    data.push(value)
    return null
  }

  try {
    while (!done) {
      const { value, done: ended } = await reader.read()
      if (ended) break
      touch()
      received += value.byteLength
      if (received > MAX_RESPONSE_BYTES) return bad('response too large')
      buffer += decoder.decode(value, { stream: true })
      let newline: number
      while (!done && (newline = buffer.indexOf('\n')) >= 0) {
        const raw = buffer.slice(0, newline).replace(/\r$/, '')
        buffer = buffer.slice(newline + 1)
        const error = line(raw)
        if (error) return error
      }
    }
    if (!done) {
      // Último evento sin línea en blanco final.
      buffer += decoder.decode()
      for (const raw of buffer.split(/\r?\n/)) {
        const error = line(raw)
        if (error) return error
      }
      const error = dispatch()
      if (error) return error
    }
  } finally {
    reader.cancel().catch(() => undefined)
  }
  if (!done && acc.finish === null) return bad('stream ended early')
  return null
}

/** `POST /v1/chat/completions` con `stream: true`. */
export async function chatStream(
  endpoint: Endpoint,
  request: ChatRequest,
  options: ChatOptions
): Promise<ClientResult<ChatResponse>> {
  const guard = watchdog(options.idleTimeoutMs, options.signal)
  const body: Record<string, unknown> = {
    model: request.model,
    messages: request.messages,
    stream: true,
    stream_options: { include_usage: true }
  }
  if (request.tools && request.tools.length > 0) {
    body.tools = request.tools
    body.tool_choice = 'auto'
  }
  if (request.temperature !== undefined) body.temperature = request.temperature
  if (request.maxTokens !== undefined) body.max_tokens = request.maxTokens
  const acc: Accumulator = { text: '', calls: [], usage: null, finish: null }
  let started = false
  try {
    const response = await fetch(url(endpoint, 'chat/completions'), {
      method: 'POST',
      headers: headers(endpoint, false),
      body: JSON.stringify(body),
      signal: guard.signal
    })
    started = true
    guard.touch()
    if (!response.ok) {
      const detail = errorDetail(await response.text())
      return { ok: false, code: 'http', status: response.status, ...(detail ? { detail } : {}) }
    }
    const type = response.headers.get('content-type') ?? ''
    if (type.includes('application/json')) {
      // El servidor no hace streaming: una sola respuesta `chat.completion`.
      const text = await response.text()
      if (text.length > MAX_RESPONSE_BYTES) {
        return { ok: false, code: 'bad-response', detail: 'response too large' }
      }
      let json: unknown
      try {
        json = JSON.parse(text)
      } catch {
        return { ok: false, code: 'bad-response', detail: 'invalid JSON' }
      }
      const error = applyChunk(acc, json, options.onText)
      if (error) return { ok: false, ...error }
      return { ok: true, ...finish(acc) }
    }
    if (!response.body) return { ok: false, code: 'bad-response', detail: 'empty body' }
    const error = await readStream(response.body, acc, guard.touch, options.onText)
    if (error) return { ok: false, ...error }
    return { ok: true, ...finish(acc) }
  } catch (error) {
    const reason = guard.reason()
    // Un corte de la respuesta ya empezada (sin aborto nuestro) es una respuesta incompleta.
    if (!reason && started) {
      return { ok: false, code: 'bad-response', detail: 'stream ended early' }
    }
    return { ok: false, ...fetchFailure(error, reason) }
  } finally {
    guard.done()
  }
}

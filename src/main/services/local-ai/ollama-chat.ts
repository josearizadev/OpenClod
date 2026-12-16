import { normalizeBaseUrl } from '../../../shared/local-ai'
import {
  errorDetail,
  extractTextToolCalls,
  fetchFailure,
  isRecord,
  MAX_RESPONSE_BYTES,
  parseArgs,
  watchdog,
  type ChatMessage,
  type ChatOptions,
  type ChatRequest,
  type ChatResponse,
  type ClientError,
  type ClientResult,
  type Endpoint,
  type ToolCall
} from './openai-client'

/**
 * Cliente de `POST /api/chat` de Ollama, con la misma firma y resultado que `chatStream`. Se usa
 * la API propia y no la compatible con OpenAI porque solo esta deja fijar la memoria de trabajo
 * (`options.num_ctx`) y el tiempo de liberación (`keep_alive`) en cada petición; sin ellos, Ollama
 * recargaría el modelo con los suyos. Nunca lanza.
 */

/** `arguments` de OpenAI (texto JSON) → objeto, como lo espera Ollama. */
function argsObject(raw: string): Record<string, unknown> {
  const { args } = parseArgs(raw)
  return isRecord(args) ? args : {}
}

/**
 * Historial en formato OpenAI → formato de Ollama: argumentos en objeto y, en las respuestas de
 * herramientas, `tool_name` en vez de `tool_call_id`.
 */
export function toOllamaMessages(messages: ChatMessage[]): Record<string, unknown>[] {
  const names = new Map<string, string>()
  return messages.map((message) => {
    if (message.role === 'assistant') {
      const out: Record<string, unknown> = { role: 'assistant', content: message.content ?? '' }
      if (message.tool_calls && message.tool_calls.length > 0) {
        out.tool_calls = message.tool_calls.map((call) => {
          names.set(call.id, call.function.name)
          return {
            function: { name: call.function.name, arguments: argsObject(call.function.arguments) }
          }
        })
      }
      return out
    }
    if (message.role === 'tool') {
      return {
        role: 'tool',
        content: message.content,
        tool_name: names.get(message.tool_call_id) ?? ''
      }
    }
    return { role: message.role, content: message.content }
  })
}

export function ollamaChatBody(request: ChatRequest): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: request.model,
    messages: toOllamaMessages(request.messages),
    stream: true
  }
  const options: Record<string, number> = {}
  if (request.numCtx !== undefined) options.num_ctx = request.numCtx
  if (request.temperature !== undefined) options.temperature = request.temperature
  if (request.maxTokens !== undefined) options.num_predict = request.maxTokens
  if (Object.keys(options).length > 0) body.options = options
  if (request.tools && request.tools.length > 0) body.tools = request.tools
  if (request.keepAlive !== undefined) body.keep_alive = request.keepAlive
  return body
}

/* ── Acumulación de la respuesta ── */

interface Accumulator {
  text: string
  calls: { id: string; name: string; args: string }[]
  usage: ChatResponse['usage']
  finish: string | null
  done: boolean
}

function applyLine(
  acc: Accumulator,
  chunk: unknown,
  onText?: (delta: string) => void
): ClientError | null {
  if (!isRecord(chunk)) return { code: 'bad-response', detail: 'invalid chunk' }
  if (chunk.error !== undefined) {
    return { code: 'server', detail: errorDetail(JSON.stringify(chunk)) ?? 'server error' }
  }
  const message = isRecord(chunk.message) ? chunk.message : {}
  if (typeof message.content === 'string' && message.content) {
    acc.text += message.content
    onText?.(message.content)
  }
  if (Array.isArray(message.tool_calls)) {
    for (const raw of message.tool_calls) {
      if (!isRecord(raw)) continue
      const fn = isRecord(raw.function) ? raw.function : {}
      const name = typeof fn.name === 'string' ? fn.name : ''
      const args =
        typeof fn.arguments === 'string'
          ? fn.arguments
          : fn.arguments === undefined || fn.arguments === null
            ? ''
            : JSON.stringify(fn.arguments)
      if (!name && !args) continue
      acc.calls.push({ id: typeof raw.id === 'string' ? raw.id : '', name, args })
    }
  }
  if (chunk.done === true) {
    acc.done = true
    acc.finish = typeof chunk.done_reason === 'string' ? chunk.done_reason : 'stop'
    const prompt = chunk.prompt_eval_count
    const completion = chunk.eval_count
    if (typeof prompt === 'number' && typeof completion === 'number') {
      acc.usage = { promptTokens: prompt, completionTokens: completion }
    }
  }
  return null
}

function finish(acc: Accumulator): ChatResponse {
  // Ollama no da ids a las llamadas: se inventan para casar las respuestas.
  const native = acc.calls.map((call, i): ToolCall => ({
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

/** Lee el NDJSON: un objeto por línea, hasta el que trae `done: true`. */
async function readNdjson(
  body: ReadableStream<Uint8Array>,
  acc: Accumulator,
  touch: () => void,
  onText?: (delta: string) => void
): Promise<ClientError | null> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let received = 0
  const bad = (detail: string): ClientError => ({ code: 'bad-response', detail })

  const line = (raw: string): ClientError | null => {
    if (!raw.trim()) return null
    let chunk: unknown
    try {
      chunk = JSON.parse(raw)
    } catch {
      return bad('invalid JSON in stream')
    }
    return applyLine(acc, chunk, onText)
  }

  try {
    while (!acc.done) {
      const { value, done } = await reader.read()
      if (done) break
      touch()
      received += value.byteLength
      if (received > MAX_RESPONSE_BYTES) return bad('response too large')
      buffer += decoder.decode(value, { stream: true })
      let newline: number
      while (!acc.done && (newline = buffer.indexOf('\n')) >= 0) {
        const raw = buffer.slice(0, newline)
        buffer = buffer.slice(newline + 1)
        const error = line(raw)
        if (error) return error
      }
    }
    if (!acc.done) {
      // Última línea sin salto final.
      const error = line(buffer + decoder.decode())
      if (error) return error
    }
  } finally {
    reader.cancel().catch(() => undefined)
  }
  if (!acc.done) return bad('stream ended early')
  return null
}

/** `POST /api/chat` con `stream: true`. */
export async function ollamaChat(
  endpoint: Endpoint,
  request: ChatRequest,
  options: ChatOptions
): Promise<ClientResult<ChatResponse>> {
  const guard = watchdog(options.idleTimeoutMs, options.signal)
  const headers: Record<string, string> = {
    Accept: 'application/x-ndjson',
    'Content-Type': 'application/json'
  }
  if (endpoint.apiKey) headers.Authorization = `Bearer ${endpoint.apiKey}`
  const acc: Accumulator = { text: '', calls: [], usage: null, finish: null, done: false }
  let started = false
  try {
    const response = await fetch(`${normalizeBaseUrl(endpoint.baseUrl)}/api/chat`, {
      method: 'POST',
      headers,
      body: JSON.stringify(ollamaChatBody(request)),
      signal: guard.signal
    })
    started = true
    guard.touch()
    if (!response.ok) {
      const detail = errorDetail(await response.text())
      return { ok: false, code: 'http', status: response.status, ...(detail ? { detail } : {}) }
    }
    if (!response.body) return { ok: false, code: 'bad-response', detail: 'empty body' }
    const error = await readNdjson(response.body, acc, guard.touch, options.onText)
    if (error) return { ok: false, ...error }
    return { ok: true, ...finish(acc) }
  } catch (error) {
    const reason = guard.reason()
    if (!reason && started) {
      return { ok: false, code: 'bad-response', detail: 'stream ended early' }
    }
    return { ok: false, ...fetchFailure(error, reason) }
  } finally {
    guard.done()
  }
}

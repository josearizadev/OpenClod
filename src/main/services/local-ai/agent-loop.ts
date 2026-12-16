import type { JobOutcomeReason, JobStep } from '../../../shared/local-ai'
import { t } from '../../i18n'
import {
  chatStream,
  type AssistantToolCall,
  type ChatMessage,
  type ChatResponse,
  type ClientResult,
  type Endpoint,
  type ToolCall
} from './openai-client'
import { tokensForChars, workLimit } from './prompt'
import { isToolName, runTool, TOOL_DEFINITIONS, type ToolContext } from './tools'

/**
 * Bucle del Delineante: pide una respuesta al modelo, ejecuta las herramientas que llama y le
 * devuelve los resultados, hasta que contesta sin herramientas (ese texto es el resumen) o se
 * acaban los pasos. Los errores de las llamadas vuelven al modelo para que las corrija; el bucle
 * nunca lanza. La conversación se devuelve para reanudarla en reintentos y correcciones.
 */

/**
 * Parte del límite de trabajo que la poda deja libre para el siguiente resultado. Sin ella, cada
 * lectura cabe por poco en lo que queda, la conversación nunca pasa del límite y nada libera las
 * lecturas viejas: las partes se encogen hasta no caber.
 */
export const KEEP_FREE = 0.25
/** Misma llamada seguida: a la tercera se avisa al modelo, a la quinta se para. */
const REPEAT_WARN = 3
const REPEAT_FAIL = 5
/** Pausa antes de reintentar si el servidor no está accesible. */
const RETRY_DELAY_MS = 2000
const NOTE_MAX = 200
/** Margen entre la conversación y la respuesta para no rozar el contexto cargado. */
const CONTEXT_MARGIN = 256
/** Por debajo de esto, la respuesta no da para nada útil. */
const MIN_REPLY_TOKENS = 512
const PRUNABLE = new Set(['read_file', 'search'])

export interface AgentConnection {
  model: string
  temperature: number
  maxOutputTokens: number
  responseTimeoutS: number
  contextTokens: number
}

export interface AgentOptions {
  endpoint: Endpoint
  connection: AgentConnection
  maxSteps: number
  /** El bucle añade `room`, que depende de la conversación. */
  tools: Omit<ToolContext, 'room'>
  /** Parar: aborta la respuesta en curso y corta entre herramientas. */
  signal?: AbortSignal
  onStep?: (step: JobStep) => void
  /** Cliente del servidor; se sustituye en los tests. */
  chat?: typeof chatStream
  now?: () => Date
  /** Espera antes de reintentar una conexión fallida. */
  retryDelayMs?: number
}

export interface AgentResult {
  /** `done` = el modelo ha terminado con un resumen. */
  status: 'done' | 'failed' | 'stopped'
  outcome?: { reason: JobOutcomeReason; detail?: string }
  /** Último texto del modelo. */
  summary: string | null
  steps: JobStep[]
  /** Conversación completa, para reanudarla. */
  messages: ChatMessage[]
  /** Tokens de esta ronda, sumados de todas las respuestas. */
  usage: { promptTokens: number; completionTokens: number } | null
}

/** Conversación nueva: sistema y mensaje del encargo. */
export function startConversation(system: string, request: string): ChatMessage[] {
  return [
    { role: 'system', content: system },
    { role: 'user', content: request }
  ]
}

/** Reanuda la conversación de la ronda anterior con los errores o la corrección del usuario. */
export function resumeConversation(
  messages: readonly ChatMessage[],
  feedback: string
): ChatMessage[] {
  return [...messages, { role: 'user', content: feedback }]
}

function messageChars(message: ChatMessage): number {
  let chars = message.content?.length ?? 0
  if (message.role === 'assistant') {
    for (const call of message.tool_calls ?? []) {
      chars += call.function.name.length + call.function.arguments.length + 20
    }
  }
  return chars + 10
}

export function conversationTokens(messages: readonly ChatMessage[]): number {
  return tokensForChars(messages.reduce((sum, m) => sum + messageChars(m), 0))
}

const PRUNED = (): string =>
  t('[Resultado omitido para ahorrar contexto: vuelve a leerlo si lo necesitas.]')

/**
 * Si la conversación pasa de `limit` tokens, cambia los resultados de `read_file` y `search` más
 * viejos por un aviso, sin tocar los de la última respuesta del modelo. Devuelve cuántos ha omitido.
 */
export function pruneConversation(messages: ChatMessage[], limit: number): number {
  let tokens = conversationTokens(messages)
  if (tokens <= limit) return 0
  const names = new Map<string, string>()
  let lastAssistant = -1
  messages.forEach((m, i) => {
    if (m.role !== 'assistant') return
    lastAssistant = i
    for (const call of m.tool_calls ?? []) names.set(call.id, call.function.name)
  })
  const placeholder = PRUNED()
  let pruned = 0
  for (let i = 0; i < lastAssistant && tokens > limit; i++) {
    const m = messages[i]!
    if (m.role !== 'tool' || m.content === placeholder) continue
    if (!PRUNABLE.has(names.get(m.tool_call_id) ?? '')) continue
    const before = conversationTokens([m])
    messages[i] = { ...m, content: placeholder }
    tokens -= before - conversationTokens([messages[i]!])
    pruned++
  }
  return pruned
}

/** Clave de una llamada para detectar repeticiones: nombre y argumentos normalizados. */
function callKey(call: ToolCall): string {
  return `${call.name}\u0000${call.argsError === null ? JSON.stringify(call.args) : call.rawArgs}`
}

function shortNote(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > NOTE_MAX ? `${flat.slice(0, NOTE_MAX)}…` : flat
}

const CONTEXT_FULL = /context|n_ctx|too many tokens|too long|exceed/i
/** Contexto cargado en el servidor, si lo dice el error (LM Studio / llama.cpp). */
const SERVER_CTX = /n_ctx\\?"?\s*:\s*(\d+)|context size \((\d+) tokens\)/i

type Failure = Extract<ClientResult<ChatResponse>, { ok: false }>

function contextFull(detail: string): { reason: JobOutcomeReason; detail: string } {
  const match = SERVER_CTX.exec(detail)
  const n = match?.[1] ?? match?.[2]
  return {
    reason: 'server',
    detail: n
      ? t('La memoria de trabajo cargada ({n} tokens) se ha quedado corta.', { n })
      : t('El encargo no cabe en el contexto del modelo.')
  }
}

/** Motivo de un fallo del servidor para el encargo. */
function serverOutcome(
  error: Failure,
  timeoutS: number
): { reason: JobOutcomeReason; detail: string } {
  switch (error.code) {
    case 'server':
      if (CONTEXT_FULL.test(error.detail ?? '')) return contextFull(error.detail ?? '')
      return {
        reason: 'server',
        detail: t('El servidor ha devuelto un error: {detail}', { detail: error.detail ?? '' })
      }
    case 'timeout':
      return {
        reason: 'timeout',
        detail: t('El servidor no ha enviado nada en {s} s.', { s: timeoutS })
      }
    case 'unreachable':
      return { reason: 'server', detail: t('Servidor no accesible.') }
    case 'http':
      if (error.status === 400 && CONTEXT_FULL.test(error.detail ?? '')) {
        return contextFull(error.detail ?? '')
      }
      return {
        reason: 'server',
        detail: t('El servidor ha respondido con un error {status}: {detail}', {
          status: error.status ?? 0,
          detail: error.detail ?? ''
        })
      }
    default:
      return {
        reason: 'server',
        detail: t('La respuesta del servidor está cortada o no es válida.')
      }
  }
}

const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        resolve()
      },
      { once: true }
    )
  })

export async function runAgent(
  conversation: readonly ChatMessage[],
  options: AgentOptions
): Promise<AgentResult> {
  const chat = options.chat ?? chatStream
  const now = options.now ?? ((): Date => new Date())
  const { connection, signal } = options
  const messages = [...conversation]
  const steps: JobStep[] = []
  let usage = null as AgentResult['usage']
  let summary: string | null = null
  const usedIds = new Set<string>()
  for (const m of messages) {
    if (m.role === 'assistant') for (const call of m.tool_calls ?? []) usedIds.add(call.id)
  }
  let lastKey = ''
  let repeats = 0
  // Hasta aquí pueden llegar los resultados de las herramientas; antes de cada petición se liberan
  // las lecturas viejas hasta dejar sitio para la siguiente.
  const limit = workLimit(connection.contextTokens, connection.maxOutputTokens)
  const tools: ToolContext = {
    ...options.tools,
    room: () => Math.max(0, Math.floor(limit - conversationTokens(messages)))
  }

  const record = (step: Omit<JobStep, 'at'>): void => {
    const full: JobStep = { at: now().toISOString(), ...step }
    steps.push(full)
    options.onStep?.(full)
  }
  const result = (
    status: AgentResult['status'],
    outcome?: AgentResult['outcome']
  ): AgentResult => ({
    status,
    ...(outcome ? { outcome } : {}),
    summary,
    steps,
    messages,
    usage
  })
  const stopped = (): AgentResult => result('stopped', { reason: 'stopped' })

  for (let step = 1; step <= options.maxSteps; step++) {
    if (signal?.aborted) return stopped()
    pruneConversation(messages, limit * (1 - KEEP_FREE))
    const maxTokens = Math.min(
      connection.maxOutputTokens,
      connection.contextTokens - conversationTokens(messages) - CONTEXT_MARGIN
    )
    if (maxTokens < MIN_REPLY_TOKENS) {
      const detail = t('El encargo no cabe en el contexto del modelo.')
      record({ tool: 'error', ok: false, note: detail })
      return result('failed', { reason: 'server', detail })
    }

    const request = {
      model: connection.model,
      messages,
      tools: TOOL_DEFINITIONS,
      temperature: connection.temperature,
      maxTokens
    }
    const chatOptions = { idleTimeoutMs: connection.responseTimeoutS * 1000, signal }
    let response = await chat(options.endpoint, request, chatOptions)
    if (!response.ok && response.code === 'unreachable' && !signal?.aborted) {
      await sleep(options.retryDelayMs ?? RETRY_DELAY_MS, signal)
      if (signal?.aborted) return stopped()
      response = await chat(options.endpoint, request, chatOptions)
    }
    if (!response.ok) {
      if (response.code === 'aborted' || signal?.aborted) return stopped()
      const outcome = serverOutcome(response, connection.responseTimeoutS)
      record({ tool: 'error', ok: false, note: outcome.detail })
      return result('failed', outcome)
    }

    if (response.usage) {
      usage = {
        promptTokens: (usage?.promptTokens ?? 0) + response.usage.promptTokens,
        completionTokens: (usage?.completionTokens ?? 0) + response.usage.completionTokens
      }
    }
    const text = response.text.trim()
    if (text) summary = text

    if (response.toolCalls.length === 0) {
      messages.push({ role: 'assistant', content: response.text })
      record({ tool: 'message', ok: true, ...(text ? { note: shortNote(text) } : {}) })
      return result('done')
    }

    // Ids únicos en toda la conversación: el respaldo `<tool_call>` repite `call_text_0`.
    const calls = response.toolCalls.map((call, i) => {
      let id = call.id
      if (!id || usedIds.has(id)) id = `call_${step}_${i}`
      usedIds.add(id)
      return { ...call, id }
    })
    const toolCalls: AssistantToolCall[] = calls.map((call) => ({
      id: call.id,
      type: 'function',
      function: { name: call.name, arguments: call.rawArgs || '{}' }
    }))
    messages.push({ role: 'assistant', content: response.text || null, tool_calls: toolCalls })

    for (let i = 0; i < calls.length; i++) {
      const call = calls[i]!
      if (signal?.aborted) {
        // Cada llamada necesita su resultado para poder reanudar la conversación.
        for (const rest of calls.slice(i)) {
          messages.push({
            role: 'tool',
            tool_call_id: rest.id,
            content: t('Llamada cancelada: el usuario ha parado el encargo.')
          })
        }
        return stopped()
      }

      const key = callKey(call)
      repeats = key === lastKey ? repeats + 1 : 1
      lastKey = key
      if (repeats >= REPEAT_FAIL) {
        const detail = t('El modelo repite la misma llamada sin avanzar.')
        messages.push({ role: 'tool', tool_call_id: call.id, content: detail })
        record({ tool: 'error', target: call.name, ok: false, note: detail })
        return result('failed', { reason: 'steps', detail })
      }

      let content: string
      if (repeats >= REPEAT_WARN) {
        content = t(
          'Ya has hecho esta misma llamada {n} veces seguidas y el resultado no cambia. Haz otra cosa o termina con el resumen.',
          { n: repeats }
        )
        record({ tool: 'error', target: call.name, ok: false, note: shortNote(content) })
      } else if (call.argsError !== null) {
        content = t(
          'Los argumentos de {name} no son JSON válido ({detail}). Vuelve a enviar la llamada con JSON válido.',
          { name: call.name || '?', detail: call.argsError }
        )
        record({ tool: 'error', target: call.name, ok: false, note: shortNote(content) })
      } else {
        const outcome = await runTool(call.name, call.args, tools)
        content = outcome.content
        record({
          tool: isToolName(call.name) ? call.name : 'error',
          ...(outcome.target
            ? { target: outcome.target }
            : !isToolName(call.name)
              ? { target: call.name }
              : {}),
          ok: outcome.ok,
          ...(outcome.ok ? {} : { note: shortNote(outcome.content) })
        })
      }
      messages.push({ role: 'tool', tool_call_id: call.id, content })
    }
  }

  const detail = t('Se ha llegado al límite de {n} pasos.', { n: options.maxSteps })
  record({ tool: 'error', ok: false, note: detail })
  return result('failed', { reason: 'steps', detail })
}

import type { Brain, BrainTestStep, PaulaProgress } from '../../../shared/local-ai'
import { t } from '../../i18n'
import type { BrainRuntime } from './brain-runtime'
import type { ChatResponse, ClientError, ToolDefinition } from './openai-client'

/**
 * «Probar» un cerebro: el servidor está encendido (encendiéndolo si hace falta), el modelo se
 * carga, contesta y sabe usar una herramienta, en ese orden. Si un paso falla, los siguientes
 * quedan sin probar.
 */

export interface BrainTestDeps {
  signal?: AbortSignal
  onProgress?: (progress: PaulaProgress) => void
  /** El usuario aceptó liberar los modelos ajenos que estorban. */
  allowFreeForeign?: boolean
  now?: () => number
}

export const WEATHER_TOOL: ToolDefinition = {
  type: 'function',
  function: {
    name: 'get_weather',
    description: 'Get the current weather for a city.',
    parameters: {
      type: 'object',
      properties: { city: { type: 'string', description: 'City name' } },
      required: ['city']
    }
  }
}

export const TOOLS_PROMPT = 'What is the weather like in Madrid? Use the get_weather tool.'

/** Mensaje claro para un fallo de conexión o del servidor. */
export function clientErrorMessage(error: ClientError): string {
  switch (error.code) {
    case 'unreachable':
      return t('El servidor no está encendido o el puerto no es ese.')
    case 'timeout':
      return t('El servidor no responde a tiempo.')
    case 'aborted':
      return t('Prueba cancelada.')
    case 'bad-response':
      return t('Lo que responde no parece un servidor compatible con OpenAI.')
    case 'server':
      return t('El servidor ha devuelto un error: {detail}', { detail: error.detail ?? '' })
    case 'http': {
      const status = error.status ?? 0
      if (status === 401 || status === 403) {
        return t('El servidor pide una clave o la clave no es válida.')
      }
      return error.detail
        ? t('Error {status} del servidor: {detail}', {
            status: String(status),
            detail: error.detail
          })
        : t('Error {status} del servidor.', { status: String(status) })
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Cómo respondió el modelo a `TOOLS_PROMPT`: sin herramientas, con argumentos mal formados, con
 * la llamada escrita en el texto (`fallback`) o bien.
 */
export function checkToolCall(response: ChatResponse): 'none' | 'malformed' | 'fallback' | 'ok' {
  if (response.toolCalls.length === 0) return 'none'
  const call = response.toolCalls.find((c) => c.name === WEATHER_TOOL.function.name)
  const wellFormed =
    call !== undefined &&
    call.argsError === null &&
    isRecord(call.args) &&
    typeof call.args.city === 'string' &&
    call.args.city.trim() !== ''
  if (!wellFormed) return 'malformed'
  return response.fallback ? 'fallback' : 'ok'
}

/** Resultado de la prueba de herramientas para guardar en el cerebro; `null` si no se llegó. */
export function toolsVerdict(steps: BrainTestStep[]): 'ok' | 'failed' | null {
  const tools = steps.find((step) => step.key === 'tools')
  if (!tools || tools.status === 'skipped') return null
  return tools.status === 'fail' ? 'failed' : 'ok'
}

function seconds(ms: number): number {
  return Math.round(ms / 100) / 10
}

const ORDER: BrainTestStep['key'][] = ['server', 'load', 'reply', 'tools']

export async function testBrain(
  brain: Brain,
  runtime: BrainRuntime,
  deps: BrainTestDeps = {}
): Promise<BrainTestStep[]> {
  const now = deps.now ?? Date.now
  const onProgress = deps.onProgress ?? ((): void => undefined)
  const steps: BrainTestStep[] = []
  const push = (
    key: BrainTestStep['key'],
    status: BrainTestStep['status'],
    ms: number | null,
    message: string
  ): void => {
    steps.push({ key, status, ms, message })
  }
  const result = (): BrainTestStep[] => {
    for (const key of ORDER.slice(steps.length)) {
      steps.push({ key, status: 'skipped', ms: null, message: t('Sin probar') })
    }
    return steps
  }

  // 1. Servidor, encendiéndolo si hace falta.
  let started = now()
  const server = await runtime.ensureServer(brain.server, { signal: deps.signal, onProgress })
  if (!server.ok) {
    push('server', 'fail', null, server.error)
    return result()
  }
  push('server', 'ok', now() - started, t('Servidor accesible'))

  // 2. Cargar el modelo.
  started = now()
  const prepared = await runtime.prepare(brain, {
    signal: deps.signal,
    onProgress,
    allowFreeForeign: deps.allowFreeForeign
  })
  if (!prepared.ok) {
    if ('blocked' in prepared) {
      steps.push({
        key: 'load',
        status: 'fail',
        ms: null,
        message: t('Hay otro modelo ocupando la gráfica ({name}). ¿Lo libero?', {
          name: prepared.blocked.join(', ')
        }),
        blocked: prepared.blocked
      })
    } else push('load', 'fail', null, prepared.error)
    return result()
  }
  const loadMs = now() - started
  push('load', 'ok', loadMs, t('Cargado en {s} s', { s: seconds(loadMs) }))

  const target = prepared.endpoint
  const options = { idleTimeoutMs: brain.responseTimeoutS * 1000, signal: deps.signal }

  // 3. Respuesta corta.
  started = now()
  const reply = await prepared.chat(
    target,
    {
      model: prepared.model,
      messages: [{ role: 'user', content: 'Responde solo OK' }],
      temperature: brain.temperature,
      maxTokens: 256
    },
    options
  )
  if (!reply.ok) {
    push('reply', 'fail', null, clientErrorMessage(reply))
    return result()
  }
  const replyMs = now() - started
  if (!reply.text.trim() && reply.toolCalls.length === 0) {
    push('reply', 'fail', replyMs, t('El modelo no ha devuelto texto.'))
    return result()
  }
  push('reply', 'ok', replyMs, t('Responde en {s} s', { s: seconds(replyMs) }))

  // 4. Herramientas.
  started = now()
  const tools = await prepared.chat(
    target,
    {
      model: prepared.model,
      messages: [{ role: 'user', content: TOOLS_PROMPT }],
      tools: [WEATHER_TOOL],
      temperature: brain.temperature,
      maxTokens: 512
    },
    options
  )
  if (!tools.ok) {
    push('tools', 'fail', null, clientErrorMessage(tools))
    return result()
  }
  const toolsMs = now() - started
  switch (checkToolCall(tools)) {
    case 'none':
      push(
        'tools',
        'fail',
        toolsMs,
        t('El modelo responde pero no usa herramientas: prueba otro modelo.')
      )
      break
    case 'malformed':
      push(
        'tools',
        'fail',
        toolsMs,
        t('El modelo intenta usar herramientas, pero los argumentos llegan mal formados.')
      )
      break
    case 'fallback':
      push(
        'tools',
        'warn',
        toolsMs,
        t('Usa herramientas, aunque las escribe en el texto; OpenClod las reconoce igualmente.')
      )
      break
    case 'ok':
      push('tools', 'ok', toolsMs, t('Usa herramientas · {s} s', { s: seconds(toolsMs) }))
  }
  return result()
}

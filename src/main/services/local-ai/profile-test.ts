import type {
  ConnectionProfile,
  ProfileTestResult,
  ProfileTestStep,
  ProfileTestStepKey
} from '../../../shared/local-ai'
import { t } from '../../i18n'
import {
  chatStream,
  listModels,
  type ClientError,
  type Endpoint,
  type ToolDefinition
} from './openai-client'
import { loadsOnDemand } from './server-presets'

/**
 * «Probar perfil»: servidor accesible, modelo disponible, una respuesta corta y una llamada a
 * herramienta bien formada, en ese orden. Si un paso falla, los siguientes quedan sin probar.
 */

export type ProfileTarget = Pick<ConnectionProfile, 'kind' | 'baseUrl' | 'model' | 'temperature'>

export interface ProfileTestOptions {
  apiKey?: string | null
  /** Tiempo máximo sin datos de cada respuesta del modelo. */
  replyTimeoutMs?: number
  modelsTimeoutMs?: number
  signal?: AbortSignal
  now?: () => number
}

const REPLY_TIMEOUT_MS = 120_000
const MODELS_TIMEOUT_MS = 5000

const WEATHER_TOOL: ToolDefinition = {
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

function seconds(ms: number): number {
  return Math.round(ms / 100) / 10
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export async function testProfile(
  target: ProfileTarget,
  options: ProfileTestOptions = {}
): Promise<ProfileTestResult> {
  const now = options.now ?? Date.now
  const endpoint: Endpoint = { baseUrl: target.baseUrl, apiKey: options.apiKey ?? null }
  const replyTimeoutMs = options.replyTimeoutMs ?? REPLY_TIMEOUT_MS
  const steps: ProfileTestStep[] = []
  const push = (
    key: ProfileTestStepKey,
    status: ProfileTestStep['status'],
    ms: number | null,
    message: string
  ): boolean => {
    steps.push({ key, status, ms, message })
    return status !== 'fail'
  }
  const result = (): ProfileTestResult => {
    const order: ProfileTestStepKey[] = ['server', 'model', 'reply', 'tools']
    for (const key of order.slice(steps.length)) {
      steps.push({ key, status: 'skipped', ms: null, message: t('Sin probar') })
    }
    return { steps, ok: steps.every((s) => s.status !== 'fail') }
  }

  // 1. Servidor.
  let started = now()
  const models = await listModels(endpoint, {
    timeoutMs: options.modelsTimeoutMs ?? MODELS_TIMEOUT_MS,
    signal: options.signal
  })
  if (!models.ok) {
    push('server', 'fail', null, clientErrorMessage(models))
    return result()
  }
  push(
    'server',
    'ok',
    now() - started,
    t('Servidor accesible · {n} modelos', { n: models.models.length })
  )

  // 2. Modelo.
  if (models.models.some((m) => m.id === target.model)) {
    push('model', 'ok', null, t('Modelo disponible'))
  } else if (loadsOnDemand(target.kind)) {
    push(
      'model',
      'warn',
      null,
      t('El modelo no está en la lista; LM Studio lo cargará al usarlo si está descargado.')
    )
  } else {
    push(
      'model',
      'fail',
      null,
      t('El servidor no tiene el modelo «{model}».', { model: target.model })
    )
    return result()
  }

  // 3. Respuesta corta.
  started = now()
  const reply = await chatStream(
    endpoint,
    {
      model: target.model,
      messages: [{ role: 'user', content: 'Responde solo OK' }],
      temperature: target.temperature,
      maxTokens: 256
    },
    { idleTimeoutMs: replyTimeoutMs, signal: options.signal }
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
  const tools = await chatStream(
    endpoint,
    {
      model: target.model,
      messages: [
        { role: 'user', content: 'What is the weather like in Madrid? Use the get_weather tool.' }
      ],
      tools: [WEATHER_TOOL],
      temperature: target.temperature,
      maxTokens: 512
    },
    { idleTimeoutMs: replyTimeoutMs, signal: options.signal }
  )
  if (!tools.ok) {
    push('tools', 'fail', null, clientErrorMessage(tools))
    return result()
  }
  const toolsMs = now() - started
  if (tools.toolCalls.length === 0) {
    push(
      'tools',
      'fail',
      toolsMs,
      target.kind === 'llamacpp'
        ? t(
            'El modelo responde pero no usa herramientas: prueba otro modelo o arranca llama-server con --jinja.'
          )
        : t('El modelo responde pero no usa herramientas: prueba otro modelo.')
    )
    return result()
  }
  const call = tools.toolCalls.find((c) => c.name === WEATHER_TOOL.function.name)
  const wellFormed =
    call !== undefined &&
    call.argsError === null &&
    isRecord(call.args) &&
    typeof call.args.city === 'string' &&
    call.args.city.trim() !== ''
  if (!wellFormed) {
    push(
      'tools',
      'fail',
      toolsMs,
      t('El modelo intenta usar herramientas, pero los argumentos llegan mal formados.')
    )
    return result()
  }
  if (tools.fallback) {
    push(
      'tools',
      'warn',
      toolsMs,
      t('Usa herramientas, aunque las escribe en el texto; OpenClod las reconoce igualmente.')
    )
  } else {
    push('tools', 'ok', toolsMs, t('Usa herramientas · {s} s', { s: seconds(toolsMs) }))
  }
  return result()
}

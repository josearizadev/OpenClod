import type {
  ConnectionProfile,
  ProfileTestResult,
  ProfileTestStep,
  ProfileTestStepKey
} from '../../../shared/local-ai'
import { t } from '../../i18n'
import { checkToolCall, clientErrorMessage, TOOLS_PROMPT, WEATHER_TOOL } from './brain-test'
import { chatStream, listModels, type Endpoint } from './openai-client'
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

function seconds(ms: number): number {
  return Math.round(ms / 100) / 10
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
      messages: [{ role: 'user', content: TOOLS_PROMPT }],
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
  const verdict = checkToolCall(tools)
  if (verdict === 'none') {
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
  if (verdict === 'malformed') {
    push(
      'tools',
      'fail',
      toolsMs,
      t('El modelo intenta usar herramientas, pero los argumentos llegan mal formados.')
    )
    return result()
  }
  if (verdict === 'fallback') {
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

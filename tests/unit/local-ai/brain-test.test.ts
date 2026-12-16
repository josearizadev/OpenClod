import { describe, expect, it } from 'vitest'
import type { Brain } from '../../../src/shared/local-ai'
import type { BrainRuntime, Prepared } from '../../../src/main/services/local-ai/brain-runtime'
import { testBrain, toolsVerdict } from '../../../src/main/services/local-ai/brain-test'
import type { ChatRequest, ChatResponse } from '../../../src/main/services/local-ai/openai-client'
import type { ChatFn } from '../../../src/main/services/local-ai/servers/types'

const BRAIN: Brain = {
  id: '22222222-2222-4222-8222-222222222222',
  nickname: 'Kali',
  tag: 'Hacking ético',
  server: 'lmstudio',
  model: 'huihui-ai_qwen3-14b-abliterated',
  temperature: 0.2,
  maxOutputTokens: 8192,
  responseTimeoutS: 300
}

const response = (overrides: Partial<ChatResponse> = {}): ChatResponse => ({
  text: '',
  toolCalls: [],
  fallback: false,
  usage: null,
  finish: 'stop',
  ...overrides
})

const weather = (args: unknown, argsError: string | null = null): ChatResponse =>
  response({
    toolCalls: [{ id: 'c1', name: 'get_weather', rawArgs: JSON.stringify(args), args, argsError }],
    finish: 'tool_calls'
  })

/** Chat falso: «OK» sin herramientas y `tools` con ellas; apunta lo que se le pide. */
function chat(tools: ChatResponse = weather({ city: 'Madrid' })): ChatFn & {
  requests: ChatRequest[]
} {
  const requests: ChatRequest[] = []
  const fn: ChatFn = async (_endpoint, request) => {
    requests.push(request)
    return { ok: true, ...(request.tools ? tools : response({ text: 'OK' })) }
  }
  return Object.assign(fn, { requests })
}

function fakeRuntime(
  prepared: Prepared | (() => Prepared),
  server: { ok: true } | { ok: false; error: string } = { ok: true }
): BrainRuntime & { allowFree: (boolean | undefined)[] } {
  const allowFree: (boolean | undefined)[] = []
  return {
    allowFree,
    servers: async () => [],
    ensureServer: async () => server,
    models: async () => [],
    prepare: async (_brain, options) => {
      allowFree.push(options.allowFreeForeign)
      return typeof prepared === 'function' ? prepared() : prepared
    },
    unloadOwned: async () => undefined,
    idleSeconds: () => 600,
    start: () => undefined,
    dispose: () => undefined
  }
}

const ready = (fn: ChatFn): Prepared => ({
  ok: true,
  endpoint: { baseUrl: 'http://fake' },
  chat: fn,
  model: 'openclod/huihui-ai_qwen3-14b-abliterated',
  contextTokens: 16_384
})

describe('testBrain', () => {
  it('los cuatro pasos en orden, con tiempos, por el chat que da prepare', async () => {
    const fn = chat()
    let clock = 0
    const steps = await testBrain(BRAIN, fakeRuntime(ready(fn)), { now: () => (clock += 1500) })
    expect(steps.map((s) => [s.key, s.status, s.message])).toEqual([
      ['server', 'ok', 'Servidor accesible'],
      ['load', 'ok', 'Cargado en 1,5 s'],
      ['reply', 'ok', 'Responde en 1,5 s'],
      ['tools', 'ok', 'Usa herramientas · 1,5 s']
    ])
    expect(fn.requests.map((r) => r.model)).toEqual([
      'openclod/huihui-ai_qwen3-14b-abliterated',
      'openclod/huihui-ai_qwen3-14b-abliterated'
    ])
    expect(fn.requests[1]?.tools).toHaveLength(1)
    expect(toolsVerdict(steps)).toBe('ok')
  })

  it('servidor que no arranca: falla el primero y el resto queda sin probar', async () => {
    const steps = await testBrain(
      BRAIN,
      fakeRuntime(ready(chat()), {
        ok: false,
        error: 'LM Studio no ha arrancado. Ábrelo a mano una vez y pulsa Reintentar.'
      })
    )
    expect(steps.map((s) => [s.key, s.status])).toEqual([
      ['server', 'fail'],
      ['load', 'skipped'],
      ['reply', 'skipped'],
      ['tools', 'skipped']
    ])
    expect(steps[1]).toEqual({ key: 'load', status: 'skipped', ms: null, message: 'Sin probar' })
    expect(toolsVerdict(steps)).toBeNull()
  })

  it('ajeno que estorba: el paso de carga falla con su nombre', async () => {
    const runtime = fakeRuntime({ ok: false, blocked: ['Qwen3 Coder 30B'] })
    const steps = await testBrain(BRAIN, runtime)
    expect(steps.map((s) => s.status)).toEqual(['ok', 'fail', 'skipped', 'skipped'])
    expect(steps[1]?.message).toBe(
      'Hay otro modelo ocupando la gráfica (Qwen3 Coder 30B). ¿Lo libero?'
    )
    expect(steps[1]?.blocked).toEqual(['Qwen3 Coder 30B'])

    await testBrain(BRAIN, runtime, { allowFreeForeign: true })
    expect(runtime.allowFree).toEqual([undefined, true])
  })

  it('carga que falla: el error ya en claro', async () => {
    const steps = await testBrain(
      BRAIN,
      fakeRuntime({ ok: false, error: 'No cabe en este equipo' })
    )
    expect(steps[1]).toMatchObject({ status: 'fail', message: 'No cabe en este equipo' })
  })

  it('no usa herramientas o las manda mal: queda «failed»', async () => {
    const none = await testBrain(BRAIN, fakeRuntime(ready(chat(response({ text: 'Hace sol' })))))
    expect(none[3]).toMatchObject({
      status: 'fail',
      message: 'El modelo responde pero no usa herramientas: prueba otro modelo.'
    })
    expect(toolsVerdict(none)).toBe('failed')

    const bad = await testBrain(BRAIN, fakeRuntime(ready(chat(weather(undefined, 'JSON')))))
    expect(bad[3]?.message).toMatch(/mal formados/)
  })

  it('herramientas escritas en el texto: pasa con aviso', async () => {
    const steps = await testBrain(
      BRAIN,
      fakeRuntime(ready(chat({ ...weather({ city: 'Madrid' }), fallback: true })))
    )
    expect(steps[3]?.status).toBe('warn')
    expect(toolsVerdict(steps)).toBe('ok')
  })

  it('el modelo no contesta: falla la respuesta con el motivo claro', async () => {
    const fn: ChatFn = async () => ({ ok: false, code: 'timeout' })
    const steps = await testBrain(BRAIN, fakeRuntime(ready(fn)))
    expect(steps.map((s) => s.status)).toEqual(['ok', 'ok', 'fail', 'skipped'])
    expect(steps[2]?.message).toBe('El servidor no responde a tiempo.')
  })
})

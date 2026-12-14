import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServerResponse } from 'node:http'
import { testProfile, type ProfileTarget } from '../../../src/main/services/local-ai/profile-test'
import {
  fixture,
  json,
  sendSse,
  sse,
  startFakeServer,
  type FakeServer,
  type Handler
} from './fake-server'

let server: FakeServer
beforeEach(async () => {
  server = await startFakeServer()
})
afterEach(async () => {
  await server.close()
})

function weatherCall(args: string): string {
  return sse([
    {
      choices: [
        {
          index: 0,
          delta: {
            tool_calls: [{ index: 0, id: 'c1', function: { name: 'get_weather', arguments: args } }]
          },
          finish_reason: 'tool_calls'
        }
      ]
    }
  ])
}

/** LM Studio falso: modelos reales, «OK» y, con herramientas, lo que diga `tools`. */
function lmStudio(
  tools: (res: ServerResponse) => unknown = (res) => sendSse(res, weatherCall('{"city":"Madrid"}')),
  models = 'lmstudio-models.json'
): Handler {
  return (req, res) => {
    if (req.url === '/v1/models') return json(res, 200, fixture(models))
    if (req.url === '/v1/chat/completions') {
      const body = JSON.parse(req.body) as { tools?: unknown[] }
      return body.tools ? tools(res) : sendSse(res, fixture('lmstudio-text.sse'))
    }
    return json(res, 404, { error: 'not found' })
  }
}

function target(overrides: Partial<ProfileTarget> = {}): ProfileTarget {
  return {
    kind: 'lmstudio',
    baseUrl: server.baseUrl,
    model: 'qwen/qwen3-coder-30b',
    temperature: 0.2,
    ...overrides
  }
}

const statuses = (r: { steps: { status: string }[] }): string[] => r.steps.map((s) => s.status)

describe('testProfile', () => {
  it('los cuatro pasos en orden, con tiempos', async () => {
    server.handler = lmStudio()
    let clock = 0
    const result = await testProfile(target(), { now: () => (clock += 1500), apiKey: 'sk-x' })
    expect(result.ok).toBe(true)
    expect(result.steps.map((s) => [s.key, s.status, s.message])).toEqual([
      ['server', 'ok', 'Servidor accesible · 3 modelos'],
      ['model', 'ok', 'Modelo disponible'],
      ['reply', 'ok', 'Responde en 1,5 s'],
      ['tools', 'ok', 'Usa herramientas · 1,5 s']
    ])
    expect(result.steps[0]?.ms).toBe(1500)
    expect(server.requests.every((r) => r.headers.authorization === 'Bearer sk-x')).toBe(true)
    const toolsBody = JSON.parse(server.requests[2]!.body) as { model: string; tools: unknown[] }
    expect(toolsBody.model).toBe('qwen/qwen3-coder-30b')
    expect(toolsBody.tools).toHaveLength(1)
  })

  it('herramientas en el texto (<tool_call>): pasa con aviso', async () => {
    server.handler = lmStudio((res) => sendSse(res, fixture('lmstudio-text-tool-call.sse')))
    const result = await testProfile(target())
    expect(result.ok).toBe(true)
    expect(result.steps[3]).toMatchObject({
      status: 'warn',
      message: expect.stringMatching(/texto/)
    })
  })

  it('modelo que responde pero no usa herramientas', async () => {
    server.handler = lmStudio((res) => sendSse(res, fixture('lmstudio-text.sse')))
    const result = await testProfile(target())
    expect(result.ok).toBe(false)
    expect(result.steps[3]).toMatchObject({
      status: 'fail',
      message: 'El modelo responde pero no usa herramientas: prueba otro modelo.'
    })

    const llama = await testProfile(target({ kind: 'llamacpp', model: 'qwen/qwen3-coder-30b' }))
    expect(llama.steps[3]?.message).toMatch(/--jinja/)
  })

  it('argumentos mal formados', async () => {
    server.handler = lmStudio((res) => sendSse(res, weatherCall('{"city": ')))
    const result = await testProfile(target())
    expect(statuses(result)).toEqual(['ok', 'ok', 'ok', 'fail'])
    expect(result.steps[3]?.message).toMatch(/mal formados/)
  })

  it('servidor apagado: falla el primero y el resto queda sin probar', async () => {
    const port = server.port
    await server.close()
    const result = await testProfile(target({ baseUrl: `http://127.0.0.1:${port}` }))
    expect(result.ok).toBe(false)
    expect(statuses(result)).toEqual(['fail', 'skipped', 'skipped', 'skipped'])
    expect(result.steps[0]?.message).toBe('El servidor no está encendido o el puerto no es ese.')
    expect(result.steps[1]).toEqual({
      key: 'model',
      status: 'skipped',
      ms: null,
      message: 'Sin probar'
    })
    server = await startFakeServer()
  })

  it('clave que falta o no vale', async () => {
    server.handler = (_req, res) => json(res, 401, { error: 'Unauthorized' })
    const result = await testProfile(target())
    expect(result.steps[0]?.message).toBe('El servidor pide una clave o la clave no es válida.')
  })

  it('modelo que no está: aviso en LM Studio (carga bajo demanda), fallo en Ollama', async () => {
    server.handler = lmStudio()
    const lm = await testProfile(target({ model: 'otro/modelo' }))
    expect(statuses(lm)).toEqual(['ok', 'warn', 'ok', 'ok'])
    expect(lm.ok).toBe(true)

    server.handler = lmStudio(undefined, 'ollama-models.json')
    const ollama = await testProfile(target({ kind: 'ollama', model: 'otro/modelo' }))
    expect(statuses(ollama)).toEqual(['ok', 'fail', 'skipped', 'skipped'])
    expect(ollama.steps[1]?.message).toBe('El servidor no tiene el modelo «otro/modelo».')
  })

  it('el modelo no contesta a tiempo', async () => {
    server.handler = (req, res) => {
      if (req.url === '/v1/models') return json(res, 200, fixture('lmstudio-models.json'))
      // Cabeceras y silencio.
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.write(': cargando\n\n')
    }
    const result = await testProfile(target(), { replyTimeoutMs: 150 })
    expect(statuses(result)).toEqual(['ok', 'ok', 'fail', 'skipped'])
    expect(result.steps[2]?.message).toBe('El servidor no responde a tiempo.')
  })

  it('error del servidor al responder, con su mensaje', async () => {
    server.handler = (req, res) => {
      if (req.url === '/v1/models') return json(res, 200, fixture('lmstudio-models.json'))
      return json(res, 400, { error: { message: 'Failed to load model' } })
    }
    const result = await testProfile(target())
    expect(result.steps[2]?.message).toBe('Error 400 del servidor: Failed to load model')
  })
})

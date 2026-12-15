import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  chatStream,
  extractTextToolCalls,
  listModels
} from '../../../src/main/services/local-ai/openai-client'
import {
  fixture,
  json,
  sendSse,
  sse,
  startFakeServer,
  textChunk,
  type FakeServer
} from './fake-server'

let server: FakeServer

beforeEach(async () => {
  server = await startFakeServer()
})
afterEach(async () => {
  await server.close()
})

const request = {
  model: 'qwen/qwen3-coder-30b',
  messages: [{ role: 'user' as const, content: 'Hola' }]
}

describe('listModels', () => {
  it('lee los modelos de LM Studio y de Ollama con su owned_by', async () => {
    server.handler = (_req, res) => json(res, 200, fixture('lmstudio-models.json'))
    const lm = await listModels({ baseUrl: `${server.baseUrl}/v1/` })
    expect(lm.ok && lm.models[0]).toEqual({
      id: 'qwen/qwen3-coder-30b',
      ownedBy: 'organization_owner'
    })
    expect(server.requests[0]!.url).toBe('/v1/models')

    server.handler = (_req, res) => json(res, 200, fixture('ollama-models.json'))
    const ollama = await listModels({ baseUrl: server.baseUrl })
    expect(ollama.ok && ollama.models.map((m) => m.ownedBy)).toEqual(['library', 'library'])
  })

  it('manda la clave solo si la hay', async () => {
    server.handler = (_req, res) => json(res, 200, { data: [] })
    await listModels({ baseUrl: server.baseUrl })
    await listModels({ baseUrl: server.baseUrl, apiKey: 'sk-secreta' })
    expect(server.requests[0]!.headers.authorization).toBeUndefined()
    expect(server.requests[1]!.headers.authorization).toBe('Bearer sk-secreta')
  })

  it('errores tipados: http, bad-response, timeout y unreachable', async () => {
    server.handler = (_req, res) => json(res, 401, { error: { message: 'Invalid API key' } })
    expect(await listModels({ baseUrl: server.baseUrl })).toEqual({
      ok: false,
      code: 'http',
      status: 401,
      detail: 'Invalid API key'
    })

    server.handler = (_req, res) => json(res, 200, '<html>hola</html>')
    expect(await listModels({ baseUrl: server.baseUrl })).toMatchObject({
      ok: false,
      code: 'bad-response'
    })

    server.handler = () => undefined // no contesta nunca
    expect(await listModels({ baseUrl: server.baseUrl }, { timeoutMs: 100 })).toEqual({
      ok: false,
      code: 'timeout'
    })

    const port = server.port
    await server.close()
    const down = await listModels({ baseUrl: `http://127.0.0.1:${port}` })
    expect(down).toMatchObject({ ok: false, code: 'unreachable' })
    server = await startFakeServer()
  })
})

describe('chatStream', () => {
  it('texto real de LM Studio, con usage', async () => {
    server.handler = (_req, res) => sendSse(res, fixture('lmstudio-text.sse'))
    const texts: string[] = []
    const result = await chatStream({ baseUrl: server.baseUrl }, request, {
      idleTimeoutMs: 1000,
      onText: (t) => texts.push(t)
    })
    expect(result).toEqual({
      ok: true,
      text: 'OK',
      toolCalls: [],
      fallback: false,
      usage: { promptTokens: 12, completionTokens: 2 },
      finish: 'stop'
    })
    expect(texts).toEqual(['OK'])
    const body = JSON.parse(server.requests[0]!.body)
    expect(body).toMatchObject({ stream: true, stream_options: { include_usage: true } })
    expect(body.tools).toBeUndefined()
  })

  it('tool_calls troceados de LM Studio, aunque los eventos lleguen partidos', async () => {
    server.handler = (_req, res) =>
      sendSse(res, fixture('lmstudio-tool-calls.sse'), { chunkSize: 37, delayMs: 1 })
    const tools = [
      {
        type: 'function' as const,
        function: { name: 'read_file', description: 'Read', parameters: { type: 'object' } }
      }
    ]
    const result = await chatStream(
      { baseUrl: server.baseUrl },
      { ...request, tools, temperature: 0.2, maxTokens: 256 },
      { idleTimeoutMs: 1000 }
    )
    expect(result.ok && result.toolCalls).toEqual([
      {
        id: 'fKIPGAWrXlI5972NuwQPcm45DnVp2Mpf',
        name: 'read_file',
        rawArgs: '{"path":"src/Cliente.ts"}',
        args: { path: 'src/Cliente.ts' },
        argsError: null
      }
    ])
    expect(result.ok && result.finish).toBe('tool_calls')
    expect(result.ok && result.usage).toEqual({ promptTokens: 382, completionTokens: 24 })
    expect(JSON.parse(server.requests[0]!.body)).toMatchObject({
      tool_choice: 'auto',
      temperature: 0.2,
      max_tokens: 256
    })
  })

  it('tool_calls de Ollama en un solo trozo', async () => {
    server.handler = (_req, res) => sendSse(res, fixture('ollama-tool-calls.sse'))
    const result = await chatStream({ baseUrl: server.baseUrl }, request, { idleTimeoutMs: 1000 })
    expect(result.ok && result.toolCalls.map((c) => [c.id, c.name, c.args])).toEqual([
      ['call_k2v9x1qa', 'read_file', { path: 'src/Cliente.ts' }]
    ])
    expect(result.ok && result.text).toBe('')
  })

  it('respaldo <tool_call> en el texto (respuesta real de Qwen)', async () => {
    server.handler = (_req, res) => sendSse(res, fixture('lmstudio-text-tool-call.sse'))
    const result = await chatStream({ baseUrl: server.baseUrl }, request, { idleTimeoutMs: 1000 })
    expect(result.ok && result.fallback).toBe(true)
    expect(result.ok && result.text).toBe('')
    expect(result.ok && result.toolCalls[0]).toMatchObject({
      name: 'get_weather',
      args: { city: 'Madrid' },
      argsError: null
    })
  })

  it('argumentos con JSON roto: error en la llamada, no excepción', async () => {
    server.handler = (_req, res) =>
      sendSse(
        res,
        sse([
          {
            choices: [
              {
                index: 0,
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: 'c1',
                      function: { name: 'write_file', arguments: '{"path": "a' }
                    }
                  ]
                },
                finish_reason: 'tool_calls'
              }
            ]
          }
        ])
      )
    const result = await chatStream({ baseUrl: server.baseUrl }, request, { idleTimeoutMs: 1000 })
    expect(result.ok && result.toolCalls[0]?.name).toBe('write_file')
    expect(result.ok && result.toolCalls[0]?.args).toBeUndefined()
    expect(result.ok && result.toolCalls[0]?.argsError).toBeTruthy()
  })

  it('flujo cortado a mitad → bad-response', async () => {
    const body = fixture('lmstudio-tool-calls.sse')
    server.handler = (_req, res) => sendSse(res, body, { cut: Math.floor(body.length / 2) })
    const result = await chatStream({ baseUrl: server.baseUrl }, request, { idleTimeoutMs: 1000 })
    expect(result).toMatchObject({ ok: false, code: 'bad-response' })
  })

  it('flujo que termina sin [DONE] ni finish_reason → bad-response', async () => {
    server.handler = (_req, res) => sendSse(res, `data: ${JSON.stringify(textChunk('Ho'))}\n\n`)
    const result = await chatStream({ baseUrl: server.baseUrl }, request, { idleTimeoutMs: 1000 })
    expect(result).toEqual({ ok: false, code: 'bad-response', detail: 'stream ended early' })
  })

  it('evento con JSON no válido → bad-response', async () => {
    server.handler = (_req, res) => sendSse(res, 'data: {roto\n\n')
    const result = await chatStream({ baseUrl: server.baseUrl }, request, { idleTimeoutMs: 1000 })
    expect(result).toMatchObject({ ok: false, code: 'bad-response' })
  })

  it('`event: error` dentro del flujo (LM Studio, contexto lleno) → server con el mensaje', async () => {
    server.handler = (_req, res) => sendSse(res, fixture('lmstudio-context-error.sse'))
    const result = await chatStream({ baseUrl: server.baseUrl }, request, { idleTimeoutMs: 1000 })
    expect(result).toMatchObject({ ok: false, code: 'server' })
    expect(!result.ok && result.detail).toContain(
      'exceeds the available context size (8192 tokens)'
    )
  })

  it('error 500 con el mensaje del servidor', async () => {
    server.handler = (_req, res) => json(res, 500, { error: 'Model crashed' })
    const result = await chatStream({ baseUrl: server.baseUrl }, request, { idleTimeoutMs: 1000 })
    expect(result).toEqual({ ok: false, code: 'http', status: 500, detail: 'Model crashed' })
  })

  it('el tiempo máximo cuenta sin datos, no en total', async () => {
    // 6 trozos cada 60 ms: 360 ms en total, nunca 150 ms seguidos sin datos.
    const body = sse(
      ['O', 'K', '.', '.', '.'].map((t) => textChunk(t)).concat(textChunk('', 'stop'))
    )
    server.handler = (_req, res) => {
      const parts = body.split('\n\n').filter(Boolean)
      return sendSse(res, parts.map((p) => `${p}\n\n`).join(''), {
        chunkSize: Math.ceil(body.length / 6),
        delayMs: 60
      })
    }
    const slow = await chatStream({ baseUrl: server.baseUrl }, request, { idleTimeoutMs: 150 })
    expect(slow).toMatchObject({ ok: true, text: 'OK...' })

    // Silencio más largo que el tiempo máximo.
    server.handler = (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.write(`data: ${JSON.stringify(textChunk('Hola'))}\n\n`)
    }
    const silent = await chatStream({ baseUrl: server.baseUrl }, request, { idleTimeoutMs: 150 })
    expect(silent).toEqual({ ok: false, code: 'timeout' })
  })

  it('Parar aborta la llamada en curso', async () => {
    server.handler = (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.write(`data: ${JSON.stringify(textChunk('Hola'))}\n\n`)
    }
    const controller = new AbortController()
    const pending = chatStream({ baseUrl: server.baseUrl }, request, {
      idleTimeoutMs: 5000,
      signal: controller.signal
    })
    setTimeout(() => controller.abort(), 50)
    expect(await pending).toEqual({ ok: false, code: 'aborted' })
  })

  it('servidor apagado → unreachable', async () => {
    const port = server.port
    await server.close()
    const result = await chatStream({ baseUrl: `http://127.0.0.1:${port}` }, request, {
      idleTimeoutMs: 1000
    })
    expect(result).toMatchObject({ ok: false, code: 'unreachable' })
    server = await startFakeServer()
  })

  it('servidor que responde sin streaming (JSON entero)', async () => {
    server.handler = (_req, res) =>
      json(res, 200, {
        choices: [
          { index: 0, message: { role: 'assistant', content: 'Hecho' }, finish_reason: 'stop' }
        ],
        usage: { prompt_tokens: 5, completion_tokens: 1 }
      })
    const result = await chatStream({ baseUrl: server.baseUrl }, request, { idleTimeoutMs: 1000 })
    expect(result).toMatchObject({ ok: true, text: 'Hecho', usage: { promptTokens: 5 } })
  })
})

describe('extractTextToolCalls', () => {
  it('varias llamadas, arguments como texto y etiqueta sin cerrar', () => {
    const text =
      'Voy.\n<tool_call>{"name":"read_file","arguments":"{\\"path\\":\\"a.ts\\"}"}</tool_call>\n' +
      '<tool_call>{"name":"list_files","arguments":{}}'
    const { text: rest, calls } = extractTextToolCalls(text)
    expect(rest).toBe('Voy.')
    expect(calls.map((c) => [c.id, c.name, c.args])).toEqual([
      ['call_text_0', 'read_file', { path: 'a.ts' }],
      ['call_text_1', 'list_files', {}]
    ])
  })

  it('JSON roto: conserva el nombre y marca el error', () => {
    const { calls } = extractTextToolCalls(
      '<tool_call>{"name": "edit_file", "arguments": {</tool_call>'
    )
    expect(calls[0]).toMatchObject({ name: 'edit_file', args: undefined })
    expect(calls[0]?.argsError).toBeTruthy()
  })

  it('sin etiquetas, el texto no cambia', () => {
    expect(extractTextToolCalls('Listo.')).toEqual({ text: 'Listo.', calls: [] })
  })
})

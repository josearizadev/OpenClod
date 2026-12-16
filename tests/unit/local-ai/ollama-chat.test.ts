import type { ServerResponse } from 'node:http'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ollamaChat } from '../../../src/main/services/local-ai/ollama-chat'
import type { ChatRequest } from '../../../src/main/services/local-ai/openai-client'
import { json, startFakeServer, type FakeServer } from './fake-server'

const FIXTURES = join(__dirname, '..', '..', 'fixtures', 'local-ai', 'ollama')
const fixture = (name: string): string => readFileSync(join(FIXTURES, name), 'utf8')

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** Manda el NDJSON en trozos de `chunkSize` caracteres; con `cut`, corta la conexión ahí. */
async function sendNdjson(
  res: ServerResponse,
  body: string,
  options: { chunkSize?: number; delayMs?: number; cut?: number } = {}
): Promise<void> {
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson' })
  const text = options.cut === undefined ? body : body.slice(0, options.cut)
  const size = options.chunkSize ?? text.length
  for (let i = 0; i < text.length; i += size) {
    res.write(text.slice(i, i + size))
    if (options.delayMs) await sleep(options.delayMs)
  }
  if (options.cut === undefined) return void res.end()
  await sleep(30)
  res.socket?.destroy()
}

let server: FakeServer

beforeEach(async () => {
  server = await startFakeServer()
})

afterEach(async () => {
  await server.close()
})

const request: ChatRequest = {
  model: 'qwen3:14b',
  messages: [{ role: 'user', content: 'Hola' }],
  temperature: 0.2,
  maxTokens: 4096,
  numCtx: 16_384,
  keepAlive: '10m'
}

const sentBody = (): Record<string, unknown> =>
  JSON.parse(server.requests.at(-1)!.body) as Record<string, unknown>

describe('ollamaChat', () => {
  it('texto en trozos, uso y motivo de fin', async () => {
    const body = fixture('chat-text.ndjson')
    server.handler = (_req, res) =>
      sendNdjson(res, body, { chunkSize: Math.ceil(body.length / 7), delayMs: 5 })
    const deltas: string[] = []
    const result = await ollamaChat({ baseUrl: server.baseUrl }, request, {
      idleTimeoutMs: 5000,
      onText: (delta) => deltas.push(delta)
    })
    expect(result).toEqual({
      ok: true,
      text: 'Hola, soy Paula.',
      toolCalls: [],
      fallback: false,
      usage: { promptTokens: 26, completionTokens: 8 },
      finish: 'stop'
    })
    expect(deltas).toEqual(['Hola, ', 'soy ', 'Paula.'])
    expect(server.requests.at(-1)?.url).toBe('/api/chat')
  })

  it('num_ctx, keep_alive y el resto de opciones van en el cuerpo', async () => {
    server.handler = (_req, res) => sendNdjson(res, fixture('chat-text.ndjson'))
    await ollamaChat({ baseUrl: `${server.baseUrl}/v1/`, apiKey: 'secreto' }, request, {
      idleTimeoutMs: 5000
    })
    expect(sentBody()).toEqual({
      model: 'qwen3:14b',
      messages: [{ role: 'user', content: 'Hola' }],
      stream: true,
      options: { num_ctx: 16_384, temperature: 0.2, num_predict: 4096 },
      keep_alive: '10m'
    })
    expect(server.requests.at(-1)?.headers.authorization).toBe('Bearer secreto')
  })

  it('herramientas con argumentos en objeto y en texto, con ids inventados', async () => {
    server.handler = (_req, res) => sendNdjson(res, fixture('chat-tools.ndjson'))
    const tools = [
      {
        type: 'function' as const,
        function: { name: 'read_file', description: 'Lee', parameters: { type: 'object' } }
      }
    ]
    const result = await ollamaChat(
      { baseUrl: server.baseUrl },
      { ...request, tools },
      { idleTimeoutMs: 5000 }
    )
    expect(result).toMatchObject({
      ok: true,
      fallback: false,
      usage: { promptTokens: 412, completionTokens: 41 },
      toolCalls: [
        {
          id: 'call_0',
          name: 'read_file',
          rawArgs: '{"path":"src/tareas.ts","offset":1}',
          args: { path: 'src/tareas.ts', offset: 1 },
          argsError: null
        },
        {
          id: 'call_1',
          name: 'search',
          rawArgs: '{"pattern":"TODO"}',
          args: { pattern: 'TODO' },
          argsError: null
        }
      ]
    })
    expect(sentBody().tools).toEqual(tools)
  })

  it('el historial pasa al formato de Ollama: argumentos en objeto y tool_name', async () => {
    server.handler = (_req, res) => sendNdjson(res, fixture('chat-text.ndjson'))
    await ollamaChat(
      { baseUrl: server.baseUrl },
      {
        model: 'qwen3:14b',
        messages: [
          { role: 'system', content: 'Eres Paula.' },
          { role: 'user', content: 'Lee el archivo' },
          {
            role: 'assistant',
            content: null,
            tool_calls: [
              {
                id: 'call_0',
                type: 'function',
                function: { name: 'read_file', arguments: '{"path":"a.ts"}' }
              },
              { id: 'call_1', type: 'function', function: { name: 'search', arguments: 'roto' } }
            ]
          },
          { role: 'tool', tool_call_id: 'call_0', content: 'contenido' },
          { role: 'tool', tool_call_id: 'call_1', content: 'sin resultados' }
        ]
      },
      { idleTimeoutMs: 5000 }
    )
    const body = sentBody()
    expect(body.messages).toEqual([
      { role: 'system', content: 'Eres Paula.' },
      { role: 'user', content: 'Lee el archivo' },
      {
        role: 'assistant',
        content: '',
        tool_calls: [
          { function: { name: 'read_file', arguments: { path: 'a.ts' } } },
          { function: { name: 'search', arguments: {} } }
        ]
      },
      { role: 'tool', content: 'contenido', tool_name: 'read_file' },
      { role: 'tool', content: 'sin resultados', tool_name: 'search' }
    ])
    // Sin num_ctx ni keep_alive en la petición, no se mandan.
    expect(body).not.toHaveProperty('keep_alive')
    expect(body).not.toHaveProperty('options')
  })

  it('{ error } dentro del flujo → server', async () => {
    server.handler = (_req, res) => sendNdjson(res, fixture('chat-error.ndjson'))
    expect(await ollamaChat({ baseUrl: server.baseUrl }, request, { idleTimeoutMs: 5000 })).toEqual(
      {
        ok: false,
        code: 'server',
        detail: 'model requires more system memory (14.2 GiB) than is available (9.8 GiB)'
      }
    )
  })

  it('error HTTP con su mensaje', async () => {
    server.handler = (_req, res) => json(res, 404, { error: "model 'nada' not found" })
    expect(await ollamaChat({ baseUrl: server.baseUrl }, request, { idleTimeoutMs: 5000 })).toEqual(
      { ok: false, code: 'http', status: 404, detail: "model 'nada' not found" }
    )
  })

  it('flujo cortado antes de done → bad-response', async () => {
    const body = fixture('chat-text.ndjson')
    server.handler = (_req, res) => sendNdjson(res, body, { cut: body.lastIndexOf('{"model"') })
    expect(await ollamaChat({ baseUrl: server.baseUrl }, request, { idleTimeoutMs: 5000 })).toEqual(
      { ok: false, code: 'bad-response', detail: 'stream ended early' }
    )
  })

  it('línea que no es JSON → bad-response', async () => {
    server.handler = (_req, res) => sendNdjson(res, 'esto no es json\n')
    expect(await ollamaChat({ baseUrl: server.baseUrl }, request, { idleTimeoutMs: 5000 })).toEqual(
      { ok: false, code: 'bad-response', detail: 'invalid JSON in stream' }
    )
  })

  it('Parar aborta la llamada en curso', async () => {
    server.handler = (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' })
      res.write(
        `${JSON.stringify({ message: { role: 'assistant', content: 'Hola' }, done: false })}\n`
      )
    }
    const controller = new AbortController()
    const pending = ollamaChat({ baseUrl: server.baseUrl }, request, {
      idleTimeoutMs: 5000,
      signal: controller.signal
    })
    setTimeout(() => controller.abort(), 50)
    expect(await pending).toEqual({ ok: false, code: 'aborted' })
  })

  it('silencio más largo que el tiempo máximo → timeout', async () => {
    server.handler = (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' })
      res.write(
        `${JSON.stringify({ message: { role: 'assistant', content: 'Hola' }, done: false })}\n`
      )
    }
    expect(await ollamaChat({ baseUrl: server.baseUrl }, request, { idleTimeoutMs: 150 })).toEqual({
      ok: false,
      code: 'timeout'
    })
  })

  it('servidor apagado → unreachable', async () => {
    const port = server.port
    await server.close()
    server = await startFakeServer()
    const result = await ollamaChat({ baseUrl: `http://127.0.0.1:${port}` }, request, {
      idleTimeoutMs: 2000
    })
    expect(result).toMatchObject({ ok: false, code: 'unreachable' })
  })
})

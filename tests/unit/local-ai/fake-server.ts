import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Servidor HTTP falso que imita LM Studio u Ollama en un puerto libre de `127.0.0.1`. Cada test
 * pone su `handler`; las peticiones recibidas quedan en `requests`.
 */

export interface RecordedRequest {
  method: string
  url: string
  headers: IncomingMessage['headers']
  body: string
}

export type Handler = (req: RecordedRequest, res: ServerResponse) => void | Promise<void>

export interface FakeServer {
  baseUrl: string
  port: number
  requests: RecordedRequest[]
  handler: Handler
  close(): Promise<void>
}

export async function startFakeServer(handler: Handler = notFound): Promise<FakeServer> {
  const sockets = new Set<Socket>()
  const fake: FakeServer = {
    baseUrl: '',
    port: 0,
    requests: [],
    handler,
    close: async () => {
      for (const socket of sockets) socket.destroy()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  }
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (chunk: Buffer) => (body += chunk.toString('utf8')))
    req.on('end', () => {
      const recorded = { method: req.method ?? '', url: req.url ?? '', headers: req.headers, body }
      fake.requests.push(recorded)
      void fake.handler(recorded, res)
    })
  })
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  fake.port = (server.address() as AddressInfo).port
  fake.baseUrl = `http://127.0.0.1:${fake.port}`
  return fake
}

export function notFound(_req: RecordedRequest, res: ServerResponse): void {
  res.writeHead(404, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify({ error: 'Unexpected endpoint or method.' }))
}

export function json(res: ServerResponse, status: number, value: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(typeof value === 'string' ? value : JSON.stringify(value))
}

const FIXTURES = join(__dirname, '..', '..', 'fixtures', 'local-ai', 'sse')

export function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), 'utf8')
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Manda un cuerpo SSE en trozos de `chunkSize` caracteres (para probar eventos partidos), con
 * `delayMs` entre trozos. Con `cut`, cierra la conexión tras ese número de caracteres.
 */
export async function sendSse(
  res: ServerResponse,
  body: string,
  options: { chunkSize?: number; delayMs?: number; cut?: number } = {}
): Promise<void> {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
  const text = options.cut === undefined ? body : body.slice(0, options.cut)
  const size = options.chunkSize ?? text.length
  for (let i = 0; i < text.length; i += size) {
    res.write(text.slice(i, i + size))
    if (options.delayMs) await sleep(options.delayMs)
  }
  if (options.cut === undefined) {
    res.end()
    return
  }
  // Que lo escrito llegue antes del corte.
  await sleep(30)
  res.socket?.destroy()
}

/** Cuerpo SSE con un evento por objeto y `[DONE]` al final. */
export function sse(chunks: unknown[]): string {
  return [...chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`), 'data: [DONE]\n\n'].join('')
}

/** Trozo de texto en formato OpenAI. */
export function textChunk(content: string, finish: string | null = null): unknown {
  return {
    id: 'chatcmpl-1',
    object: 'chat.completion.chunk',
    choices: [{ index: 0, delta: { content }, finish_reason: finish }]
  }
}

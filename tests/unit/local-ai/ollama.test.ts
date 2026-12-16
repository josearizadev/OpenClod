import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  createOllamaAdapter,
  keepAlive,
  ollamaDir,
  type OllamaDeps
} from '../../../src/main/services/local-ai/servers/ollama'
import type { ServerAdapter } from '../../../src/main/services/local-ai/servers/types'
import { json, notFound, startFakeServer, type FakeServer } from './fake-server'

const FIXTURES = join(__dirname, '..', '..', 'fixtures', 'local-ai', 'ollama')
const fixture = (name: string): string => readFileSync(join(FIXTURES, name), 'utf8')
const CHAT_TEXT = fixture('chat-text.ndjson')
const GIB = 1024 ** 3

let server: FakeServer
let dir: string
const warnings: string[] = []
const log = { warn: (_scope: string, message: string) => warnings.push(message) }

const ownedFile = (): string => join(dir, 'delineante', 'owned.json')

function adapter(extra: Partial<OllamaDeps> = {}): ServerAdapter {
  return createOllamaAdapter({
    baseUrl: () => server.baseUrl,
    apiKey: () => null,
    programDir: null,
    ownedFile: ownedFile(),
    log,
    pollMs: 20,
    ...extra
  })
}

function writeOwned(model: string, contextTokens: number): void {
  mkdirSync(join(dir, 'delineante'), { recursive: true })
  writeFileSync(ownedFile(), JSON.stringify({ ollama: { model, contextTokens, loadedAt: 1 } }))
}

const chatBodies = (): Record<string, unknown>[] =>
  server.requests
    .filter((r) => r.url === '/api/chat')
    .map((r) => JSON.parse(r.body) as Record<string, unknown>)

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'openclod-ollama-'))
  warnings.length = 0
  server = await startFakeServer((req, res) => {
    if (req.url === '/api/version') return json(res, 200, fixture('version.json'))
    if (req.url === '/api/tags') return json(res, 200, fixture('tags.json'))
    if (req.url === '/api/ps') return json(res, 200, fixture('ps.json'))
    if (req.url === '/api/show') {
      const { model } = JSON.parse(req.body) as { model: string }
      if (model === 'qwen3:14b') return json(res, 200, fixture('show-qwen3.json'))
      if (model === 'nomic-embed-text:latest') return json(res, 200, fixture('show-embed.json'))
      return json(res, 404, { error: `model '${model}' not found` })
    }
    if (req.url === '/api/chat') {
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' })
      return res.end(CHAT_TEXT)
    }
    return notFound(req, res)
  })
})

afterEach(async () => {
  await server.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('modelos', () => {
  it('lista sin el modelo de embedding, con máximo y herramientas desde /api/show', async () => {
    expect(await adapter().listModels()).toEqual([
      {
        key: 'qwen3:14b',
        name: 'qwen3:14b',
        bytes: 9_276_198_565,
        maxContext: 40_960,
        toolsHint: true
      },
      // Sin datos de /api/show: se lista igual, sin saber más.
      {
        key: 'llama3.2:3b',
        name: 'llama3.2:3b',
        bytes: 2_019_393_189,
        maxContext: null,
        toolsHint: null
      }
    ])
  })

  it('/api/show se guarda por digest', async () => {
    const ollama = adapter()
    await ollama.listModels()
    await ollama.listModels()
    const shows = server.requests.filter((r) => r.url === '/api/show')
    // qwen3 y embed una vez; llama3.2 falla y se vuelve a pedir.
    expect(shows.map((r) => (JSON.parse(r.body) as { model: string }).model).sort()).toEqual([
      'llama3.2:3b',
      'llama3.2:3b',
      'nomic-embed-text:latest',
      'qwen3:14b'
    ])
  })

  it('respuesta inesperada → listas vacías, sin lanzar', async () => {
    server.handler = (_req, res) => json(res, 200, 'esto no es JSON')
    expect(await adapter().listModels()).toEqual([])
    expect(await adapter().loaded()).toEqual([])
  })
})

describe('estimate', () => {
  it('fórmula: archivo + caché de atención en f16 + 0,5 GiB', async () => {
    const ollama = adapter()
    const [qwen] = await ollama.listModels()
    // 40 capas × 8 cabezas kv × 128 de dimensión × 2 (claves y valores) × 2 B × 16 384 = 2,5 GiB.
    const cache = 2 * 40 * 8 * 128 * 2 * 16_384
    expect(cache).toBe(2.5 * GIB)
    expect(await ollama.estimate(qwen!, 16_384)).toBe(9_276_198_565 + 2.5 * GIB + 0.5 * GIB)
    expect(await ollama.estimate(qwen!, 16_384)).toBe(12_497_424_037)
  })

  it('sin listModels antes, pide /api/show', async () => {
    const model = {
      key: 'qwen3:14b',
      name: 'qwen3:14b',
      bytes: 9_276_198_565,
      maxContext: 40_960,
      toolsHint: true
    }
    expect(await adapter().estimate(model, 32_768)).toBe(9_276_198_565 + 5 * GIB + 0.5 * GIB)
  })

  it('si falta algún dato → null', async () => {
    const ollama = adapter()
    const models = await ollama.listModels()
    expect(await ollama.estimate(models[1]!, 16_384)).toBeNull()
    expect(await ollama.estimate({ ...models[0]!, bytes: null }, 16_384)).toBeNull()
  })
})

describe('loaded y propiedad', () => {
  it('owned.json decide qué es propio', async () => {
    writeOwned('qwen3:14b', 16_384)
    expect(await adapter().loaded()).toEqual([
      {
        key: 'qwen3:14b',
        instanceId: 'qwen3:14b',
        contextTokens: 16_384,
        owned: true,
        bytes: 11_949_014_016
      },
      {
        key: 'llama3.2:3b',
        instanceId: 'llama3.2:3b',
        contextTokens: 4096,
        owned: false,
        bytes: 3_093_757_952
      }
    ])
  })

  it('sin owned.json todo es ajeno', async () => {
    expect((await adapter().loaded()).map((m) => m.owned)).toEqual([false, false])
  })
})

describe('load, unload y chat', () => {
  it('load: /api/chat vacío con keep_alive y num_ctx, y lo apunta como propio', async () => {
    const ollama = adapter({ now: () => 1234 })
    expect(await ollama.load('llama3.2:3b', 16_384, 600)).toEqual({ ok: true })
    expect(chatBodies()).toEqual([
      { model: 'llama3.2:3b', messages: [], keep_alive: '10m', options: { num_ctx: 16_384 } }
    ])
    expect(JSON.parse(readFileSync(ownedFile(), 'utf8'))).toEqual({
      ollama: { model: 'llama3.2:3b', contextTokens: 16_384, loadedAt: 1234 }
    })
    expect((await adapter().loaded()).find((m) => m.key === 'llama3.2:3b')?.owned).toBe(true)
  })

  it('load sin liberación: keep_alive -1', async () => {
    await adapter().load('qwen3:14b', 32_768, 0)
    expect(chatBodies()[0]?.keep_alive).toBe(-1)
  })

  it('load con error del servidor → motivo claro', async () => {
    server.handler = (_req, res) =>
      json(res, 500, { error: 'model requires more system memory (14.2 GiB) than is available' })
    expect(await adapter().load('qwen3:14b', 32_768, 600)).toEqual({
      ok: false,
      reason:
        'Ollama no ha podido cargar el modelo: model requires more system memory (14.2 GiB) than is available'
    })
  })

  it('unload manda keep_alive: 0 y olvida la propiedad', async () => {
    writeOwned('qwen3:14b', 16_384)
    const ollama = adapter()
    await ollama.unload('qwen3:14b', 'foreign')
    await ollama.unload('llama3.2:3b', 'owned')
    expect(chatBodies()).toEqual([])
    await ollama.unload('qwen3:14b', 'owned')
    await ollama.unload('llama3.2:3b', 'foreign')
    expect(chatBodies()).toEqual([
      { model: 'qwen3:14b', messages: [], keep_alive: 0 },
      { model: 'llama3.2:3b', messages: [], keep_alive: 0 }
    ])
    expect(JSON.parse(readFileSync(ownedFile(), 'utf8'))).toEqual({ ollama: null })
  })

  it('chat: cada petición lleva la memoria cargada y el tiempo de liberación', async () => {
    const ollama = adapter()
    await ollama.loaded()
    const { endpoint, chat, model } = ollama.chat('qwen3:14b', 300)
    expect(model).toBe('qwen3:14b')
    expect(endpoint.baseUrl).toBe(server.baseUrl)
    const result = await chat(
      endpoint,
      { model, messages: [{ role: 'user', content: 'Hola' }], temperature: 0.2 },
      { idleTimeoutMs: 5000 }
    )
    expect(result).toMatchObject({ ok: true, text: 'Hola, soy Paula.' })
    expect(chatBodies()[0]).toMatchObject({
      stream: true,
      options: { num_ctx: 16_384, temperature: 0.2 },
      keep_alive: '5m'
    })
  })

  it('keepAlive: minutos, segundos o -1', () => {
    expect(keepAlive(600)).toBe('10m')
    expect(keepAlive(90)).toBe('90s')
    expect(keepAlive(0)).toBe(-1)
  })
})

describe('detect y start', () => {
  function programDir(files: string[]): string {
    const programs = join(dir, 'Programs', 'Ollama')
    mkdirSync(programs, { recursive: true })
    for (const file of files) writeFileSync(join(programs, file), '')
    return programs
  }

  it('encendido → instalado y encendido', async () => {
    expect(await adapter().detect()).toEqual({ installed: true, running: true, outdated: false })
  })

  it('apagado: instalado solo si está el programa', async () => {
    await server.close()
    expect(await adapter().detect()).toEqual({ installed: false, running: false, outdated: false })
    expect(await adapter({ programDir: programDir(['ollama.exe']) }).detect()).toEqual({
      installed: true,
      running: false,
      outdated: false
    })
  })

  it('ya encendido: no lanza nada', async () => {
    const launched: string[][] = []
    const ollama = adapter({ spawn: (file, args) => (launched.push([file, ...args]), true) })
    expect(await ollama.start()).toEqual({ ok: true })
    expect(launched).toEqual([])
  })

  it('apagado: lanza la app de la bandeja y espera sondeando', async () => {
    let up = false
    const handler = server.handler
    server.handler = (req, res) => (up ? handler(req, res) : json(res, 503, { error: 'no' }))
    const programs = programDir(['ollama.exe', 'ollama app.exe'])
    const launched: string[][] = []
    const ollama = adapter({
      programDir: programs,
      startTimeoutMs: 3000,
      spawn: (file, args) => {
        launched.push([file, ...args])
        setTimeout(() => (up = true), 200)
        return true
      }
    })
    expect(await ollama.start()).toEqual({ ok: true })
    expect(launched).toEqual([[join(programs, 'ollama app.exe')]])
  })

  it('sin la app, ollama.exe serve', async () => {
    let up = false
    const handler = server.handler
    server.handler = (req, res) => (up ? handler(req, res) : json(res, 503, { error: 'no' }))
    const programs = programDir(['ollama.exe'])
    const launched: string[][] = []
    const ollama = adapter({
      programDir: programs,
      spawn: (file, args) => {
        launched.push([file, ...args])
        up = true
        return true
      }
    })
    expect(await ollama.start()).toEqual({ ok: true })
    expect(launched).toEqual([[join(programs, 'ollama.exe'), 'serve']])
  })

  it('no responde a tiempo → motivo claro', async () => {
    server.handler = (_req, res) => json(res, 503, { error: 'no' })
    const ollama = adapter({
      programDir: programDir(['ollama.exe']),
      startTimeoutMs: 150,
      spawn: () => true
    })
    expect(await ollama.start()).toEqual({
      ok: false,
      reason: 'Ollama no ha arrancado. Ábrelo a mano una vez y pulsa Reintentar.'
    })
  })

  it('apagado y sin programa → no está instalado', async () => {
    await server.close()
    expect(await adapter().start()).toEqual({
      ok: false,
      reason: 'Ollama no está instalado en este equipo.'
    })
  })

  it('ollamaDir: solo en Windows', () => {
    expect(ollamaDir('win32', 'C:\\Users\\ana\\AppData\\Local')).toBe(
      join('C:\\Users\\ana\\AppData\\Local', 'Programs', 'Ollama')
    )
    expect(ollamaDir('linux', '/home/ana')).toBeNull()
  })
})

import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { LmsOptions, LmsResult, LmsRunner } from '../../../src/main/services/local-ai/lms-cli'
import { createLmStudioAdapter } from '../../../src/main/services/local-ai/servers/lmstudio'
import type { ServerAdapter } from '../../../src/main/services/local-ai/servers/types'
import { chatStream } from '../../../src/main/services/local-ai/openai-client'
import { json, notFound, startFakeServer, type FakeServer } from './fake-server'

const FIXTURES = join(__dirname, '..', '..', 'fixtures', 'local-ai', 'lmstudio')
const MODELS = readFileSync(join(FIXTURES, 'models-v1.json'), 'utf8')
const ESTIMATE_32K = readFileSync(join(FIXTURES, 'estimate-30b-32768-color.txt'), 'utf8')
const GIB = 1024 ** 3

interface FakeLms extends LmsRunner {
  calls: string[][]
}

function fakeLms(
  reply: (args: string[], options: LmsOptions) => Promise<LmsResult> | LmsResult
): FakeLms {
  const calls: string[][] = []
  return Object.assign(
    async (args: string[], options: LmsOptions) => {
      calls.push(args)
      return reply(args, options)
    },
    { calls }
  )
}

const ok = (output = ''): LmsResult => ({ ok: true, output })
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

let server: FakeServer
let dir: string
const warnings: string[] = []
const log = { warn: (_scope: string, message: string) => warnings.push(message) }

function adapter(runLms: LmsRunner | null, extra: { startTimeoutMs?: number } = {}): ServerAdapter {
  return createLmStudioAdapter({
    baseUrl: () => server.baseUrl,
    apiKey: () => null,
    runLms,
    cacheFile: join(dir, 'delineante', 'estimates.json'),
    log,
    pollMs: 20,
    ...extra
  })
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'openclod-lmstudio-'))
  warnings.length = 0
  server = await startFakeServer((req, res) => {
    if (req.method === 'GET' && req.url === '/api/v1/models') return json(res, 200, MODELS)
    if (req.method === 'POST' && req.url === '/api/v1/models/unload') {
      return json(res, 200, {
        instance_id: (JSON.parse(req.body) as { instance_id: string }).instance_id
      })
    }
    return notFound(req, res)
  })
})

afterEach(async () => {
  await server.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('modelos', () => {
  it('lista sin el modelo de embedding, con nombre, tamaño y máximo', async () => {
    const models = await adapter(null).listModels()
    expect(models.map((m) => m.key)).toEqual([
      'qwen/qwen3-coder-30b',
      'huihui-ai_qwen3-14b-abliterated'
    ])
    expect(models[0]).toEqual({
      key: 'qwen/qwen3-coder-30b',
      name: 'Qwen3 Coder 30B',
      bytes: 18_632_365_388,
      maxContext: 262_144,
      toolsHint: true
    })
  })

  it('el 14B dice que no está preparado para herramientas', async () => {
    const models = await adapter(null).listModels()
    expect(models[1]?.toolsHint).toBe(false)
    expect(models[1]?.maxContext).toBe(40_960)
  })

  it('la instancia openclod/... es propia y la otra ajena, con su memoria real', async () => {
    expect(await adapter(null).loaded()).toEqual([
      {
        key: 'qwen/qwen3-coder-30b',
        instanceId: 'openclod/qwen/qwen3-coder-30b',
        contextTokens: 32_768,
        owned: true,
        bytes: 18_632_365_388
      },
      {
        key: 'huihui-ai_qwen3-14b-abliterated',
        instanceId: 'huihui-ai_qwen3-14b-abliterated',
        contextTokens: 4096,
        owned: false,
        bytes: 9_001_749_568
      }
    ])
  })

  it('respuesta inesperada → listas vacías, sin lanzar', async () => {
    server.handler = (_req, res) => json(res, 200, '{"models": "no"}')
    expect(await adapter(null).listModels()).toEqual([])
    server.handler = (_req, res) => json(res, 200, 'esto no es JSON')
    expect(await adapter(null).loaded()).toEqual([])
  })
})

describe('detect', () => {
  it('encendido y con lms', async () => {
    expect(await adapter(fakeLms(() => ok())).detect()).toEqual({
      installed: true,
      running: true,
      outdated: false
    })
  })

  it('versión antigua: /v1/models responde y /api/v1/models da 404', async () => {
    server.handler = (req, res) =>
      req.url === '/v1/models' ? json(res, 200, { data: [] }) : notFound(req, res)
    expect(await adapter(fakeLms(() => ok())).detect()).toEqual({
      installed: true,
      running: true,
      outdated: true
    })
  })

  it('apagado y sin lms → no instalado', async () => {
    await server.close()
    expect(await adapter(null).detect()).toEqual({
      installed: false,
      running: false,
      outdated: false
    })
  })
})

describe('start', () => {
  it('ya encendido: no lanza lms', async () => {
    const lms = fakeLms(() => ok())
    expect(await adapter(lms).start()).toEqual({ ok: true })
    expect(lms.calls).toEqual([])
  })

  it('lms tarda en responder y el servidor tarda en arrancar: espera sondeando', async () => {
    let up = false
    server.handler = (_req, res) =>
      up ? json(res, 200, MODELS) : json(res, 503, { error: 'starting' })
    const lms = fakeLms(async () => {
      await sleep(150)
      setTimeout(() => (up = true), 300)
      return ok('Waking up LM Studio service...\nSuccess! Server is now running on port 1234')
    })
    const started = Date.now()
    expect(await adapter(lms, { startTimeoutMs: 3000 }).start()).toEqual({ ok: true })
    expect(Date.now() - started).toBeGreaterThanOrEqual(400)
    expect(lms.calls).toEqual([['server', 'start']])
    // La comprobación antes de lms y al menos un sondeo después.
    expect(server.requests.filter((r) => r.url === '/api/v1/models').length).toBeGreaterThanOrEqual(
      2
    )
  })

  it('si server start falla, daemon up y otra vez server start', async () => {
    let up = false
    server.handler = (req, res) => (up ? json(res, 200, MODELS) : notFound(req, res))
    let first = true
    const lms = fakeLms((args) => {
      if (args[0] === 'server' && first) {
        first = false
        return { ok: false, reason: 'failed', output: 'LM Studio is not running' }
      }
      if (args[0] === 'server') up = true
      return ok()
    })
    expect(await adapter(lms).start()).toEqual({ ok: true })
    expect(lms.calls).toEqual([
      ['server', 'start'],
      ['daemon', 'up'],
      ['server', 'start']
    ])
  })

  it('no responde a tiempo → motivo claro', async () => {
    server.handler = (_req, res) => json(res, 503, { error: 'no' })
    const result = await adapter(
      fakeLms(() => ok()),
      { startTimeoutMs: 200 }
    ).start()
    expect(result).toEqual({
      ok: false,
      reason: 'LM Studio no ha arrancado. Ábrelo a mano una vez y pulsa Reintentar.'
    })
  })

  it('sin lms y apagado → no está instalado', async () => {
    await server.close()
    expect(await adapter(null).start()).toEqual({
      ok: false,
      reason: 'LM Studio no está instalado en este equipo.'
    })
  })
})

describe('estimate', () => {
  const model = {
    key: 'qwen/qwen3-coder-30b',
    name: 'Qwen3 Coder 30B',
    bytes: 18_632_365_388,
    maxContext: 262_144,
    toolsHint: true
  }

  it('pregunta a lms una vez y guarda la estimación en disco', async () => {
    const lms = fakeLms(() => ok(ESTIMATE_32K))
    const first = adapter(lms)
    expect(await first.estimate(model, 32_768)).toBe(Math.round(19.53 * GIB))
    expect(await first.estimate(model, 32_768)).toBe(Math.round(19.53 * GIB))
    expect(lms.calls).toEqual([
      ['load', 'qwen/qwen3-coder-30b', '--estimate-only', '--context-length', '32768']
    ])
    // Otro arranque lee la caché.
    const again = fakeLms(() => ok(ESTIMATE_32K))
    expect(await adapter(again).estimate(model, 32_768)).toBe(Math.round(19.53 * GIB))
    expect(again.calls).toEqual([])
    const cache = JSON.parse(
      readFileSync(join(dir, 'delineante', 'estimates.json'), 'utf8')
    ) as object
    expect(cache).toEqual({
      'lmstudio|qwen/qwen3-coder-30b|18632365388|32768': Math.round(19.53 * GIB)
    })
  })

  it('sin lms o sin estimación → null, sin guardar', async () => {
    expect(await adapter(null).estimate(model, 32_768)).toBeNull()
    expect(await adapter(fakeLms(() => ok('nada'))).estimate(model, 32_768)).toBeNull()
    expect(existsSync(join(dir, 'delineante', 'estimates.json'))).toBe(false)
  })
})

describe('load y unload', () => {
  it('libera la instancia propia anterior y carga con lms', async () => {
    const lms = fakeLms(() => ok('Model loaded successfully'))
    const result = await adapter(lms).load('qwen/qwen3-coder-30b', 32_768, 600)
    expect(result).toEqual({ ok: true })
    const unloads = server.requests.filter((r) => r.url === '/api/v1/models/unload')
    expect(unloads.map((r) => JSON.parse(r.body))).toEqual([
      { instance_id: 'openclod/qwen/qwen3-coder-30b' }
    ])
    expect(lms.calls).toEqual([
      [
        'load',
        'qwen/qwen3-coder-30b',
        '--context-length',
        '32768',
        '--parallel',
        '1',
        '--identifier',
        'openclod/qwen/qwen3-coder-30b',
        '--ttl',
        '600',
        '-y'
      ]
    ])
  })

  it('fallo de lms → motivo con la última línea', async () => {
    const lms = fakeLms(() => ({
      ok: false,
      reason: 'failed',
      output: 'Loading…\nError: out of memory\n'
    }))
    expect(await adapter(lms).load('huihui-ai_qwen3-14b-abliterated', 16_384, 600)).toEqual({
      ok: false,
      reason: 'LM Studio no ha podido cargar el modelo: Error: out of memory'
    })
  })

  it('clave rara: ni se intenta', async () => {
    const lms = fakeLms(() => ok())
    const result = await adapter(lms).load('x; rm -rf', 16_384, 600)
    expect(result.ok).toBe(false)
    expect(lms.calls).toEqual([])
  })

  it('unload ajeno solo toca las instancias ajenas de ese modelo', async () => {
    const lms = adapter(null)
    await lms.unload('huihui-ai_qwen3-14b-abliterated', 'foreign')
    await lms.unload('huihui-ai_qwen3-14b-abliterated', 'owned')
    const unloads = server.requests.filter((r) => r.url === '/api/v1/models/unload')
    expect(unloads.map((r) => JSON.parse(r.body))).toEqual([
      { instance_id: 'huihui-ai_qwen3-14b-abliterated' }
    ])
  })

  it('chat: chatStream con el identificador propio', () => {
    const chat = adapter(fakeLms(() => ok())).chat('qwen/qwen3-coder-30b', 600)
    expect(chat.model).toBe('openclod/qwen/qwen3-coder-30b')
    expect(chat.chat).toBe(chatStream)
    expect(chat.endpoint.baseUrl).toBe(server.baseUrl)
  })

  it('sin lms: carga por REST y esa instancia cuenta como propia', async () => {
    let loadedRest = false
    server.handler = (req, res) => {
      if (req.url === '/api/v1/models/load') {
        loadedRest = true
        return json(res, 200, {
          type: 'llm',
          instance_id: 'huihui-ai_qwen3-14b-abliterated',
          status: 'loaded'
        })
      }
      if (req.url === '/api/v1/models') return json(res, 200, MODELS)
      return notFound(req, res)
    }
    const rest = adapter(null)
    expect(await rest.load('huihui-ai_qwen3-14b-abliterated', 16_384, 600)).toEqual({ ok: true })
    expect(loadedRest).toBe(true)
    const body = JSON.parse(
      server.requests.find((r) => r.url === '/api/v1/models/load')!.body
    ) as object
    expect(body).toEqual({ model: 'huihui-ai_qwen3-14b-abliterated', context_length: 16_384 })
    const loaded = await rest.loaded()
    expect(loaded.find((m) => m.key === 'huihui-ai_qwen3-14b-abliterated')?.owned).toBe(true)
    expect(rest.chat('huihui-ai_qwen3-14b-abliterated', 600).model).toBe(
      'huihui-ai_qwen3-14b-abliterated'
    )
  })

  it('sin lms: error del servidor al cargar en claro', async () => {
    server.handler = (_req, res) =>
      json(res, 400, { error: { message: 'Model not found', type: 'model_not_found' } })
    expect(await adapter(null).load('qwen/qwen3-coder-30b', 32_768, 600)).toEqual({
      ok: false,
      reason: 'LM Studio no ha podido cargar el modelo: Model not found'
    })
  })
})

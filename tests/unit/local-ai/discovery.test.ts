import { afterEach, describe, expect, it } from 'vitest'
import { isLocalUrl, normalizeBaseUrl } from '../../../src/shared/local-ai'
import { discover } from '../../../src/main/services/local-ai/discovery'
import {
  kindFromOwner,
  loadsOnDemand,
  presetPorts,
  serverPresets
} from '../../../src/main/services/local-ai/server-presets'
import { fixture, json, startFakeServer, type FakeServer } from './fake-server'

const servers: FakeServer[] = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()))
})

async function fake(models: string): Promise<FakeServer> {
  const server = await startFakeServer((_req, res) => json(res, 200, fixture(models)))
  servers.push(server)
  return server
}

describe('isLocalUrl', () => {
  it('localhost, 127.0.0.0/8 y ::1 son de este equipo', () => {
    for (const url of [
      'http://localhost:1234',
      'http://LOCALHOST:1234/v1',
      'http://127.0.0.1:11434',
      'http://127.5.6.7',
      'http://[::1]:8080',
      'https://localhost'
    ]) {
      expect(isLocalUrl(url), url).toBe(true)
    }
  })

  it('el resto, o lo que no se puede leer, es remoto', () => {
    for (const url of [
      'http://192.168.1.20:1234',
      'http://0.0.0.0:1234',
      'http://localhost.ejemplo.com',
      'http://127.0.0.1.nip.io',
      'https://api.ejemplo.com/v1',
      'http://[::2]:1234',
      'no es una url'
    ]) {
      expect(isLocalUrl(url), url).toBe(false)
    }
  })
})

describe('normalizeBaseUrl', () => {
  it('quita las barras y el /v1 final', () => {
    expect(normalizeBaseUrl(' http://localhost:1234/v1/ ')).toBe('http://localhost:1234')
    expect(normalizeBaseUrl('http://localhost:1234//')).toBe('http://localhost:1234')
    expect(normalizeBaseUrl('http://host/api/v1')).toBe('http://host/api')
    expect(normalizeBaseUrl('http://host/v1beta')).toBe('http://host/v1beta')
  })
})

describe('server-presets', () => {
  it('las cuatro plantillas con su puerto y Personalizado sin dirección', () => {
    expect(serverPresets().map((p) => [p.kind, p.baseUrl])).toEqual([
      ['lmstudio', 'http://localhost:1234'],
      ['ollama', 'http://localhost:11434'],
      ['llamacpp', 'http://localhost:8080'],
      ['vllm', 'http://localhost:8000'],
      ['custom', null]
    ])
    expect(presetPorts().map((p) => p.port)).toEqual([1234, 11434, 8080, 8000])
    const notes = Object.fromEntries(serverPresets().map((p) => [p.kind, p.note]))
    expect(notes.ollama).toMatch(/num_ctx/)
    expect(notes.llamacpp).toMatch(/--jinja/)
    expect(notes.lmstudio).toBeNull()
  })

  it('reconoce el servidor por owned_by', () => {
    expect(kindFromOwner([null, 'library'])).toBe('ollama')
    expect(kindFromOwner(['organization_owner'])).toBe('lmstudio')
    expect(kindFromOwner(['llamacpp'])).toBe('llamacpp')
    expect(kindFromOwner(['vllm'])).toBe('vllm')
    expect(kindFromOwner(['openai', null])).toBeNull()
    expect(loadsOnDemand('lmstudio')).toBe(true)
    expect(loadsOnDemand('ollama')).toBe(false)
  })
})

describe('discover', () => {
  it('propone un servidor por cada puerto que responde, con sus modelos', async () => {
    const lm = await fake('lmstudio-models.json')
    const ollama = await fake('ollama-models.json')
    const closed = await startFakeServer()
    const closedUrl = closed.baseUrl
    await closed.close()

    const found = await discover({
      candidates: [
        { kind: 'lmstudio', baseUrl: lm.baseUrl },
        // Ollama escuchando en un puerto «de vLLM»: gana owned_by.
        { kind: 'vllm', baseUrl: ollama.baseUrl },
        { kind: 'llamacpp', baseUrl: closedUrl }
      ]
    })
    expect(found).toEqual([
      {
        kind: 'lmstudio',
        baseUrl: lm.baseUrl,
        models: [
          'qwen/qwen3-coder-30b',
          'huihui-ai_qwen3-14b-abliterated',
          'text-embedding-nomic-embed-text-v1.5'
        ]
      },
      { kind: 'ollama', baseUrl: ollama.baseUrl, models: ['qwen2.5-coder:7b', 'llama3.2:latest'] }
    ])
  })

  it('un puerto que no contesta no retrasa más que el tiempo máximo', async () => {
    const silent = await startFakeServer(() => undefined)
    servers.push(silent)
    const started = Date.now()
    const found = await discover({
      candidates: [{ kind: 'lmstudio', baseUrl: silent.baseUrl }],
      timeoutMs: 100
    })
    expect(found).toEqual([])
    expect(Date.now() - started).toBeLessThan(1000)
  })

  it('un servidor que no es compatible con OpenAI no se propone', async () => {
    const other = await startFakeServer((_req, res) => json(res, 200, { hola: 'mundo' }))
    servers.push(other)
    expect(await discover({ candidates: [{ kind: 'custom', baseUrl: other.baseUrl }] })).toEqual([])
  })
})

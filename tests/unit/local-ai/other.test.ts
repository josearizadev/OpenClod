import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { OtherServer } from '../../../src/shared/local-ai'
import { chooseContext } from '../../../src/main/services/local-ai/fit'
import { chatStream } from '../../../src/main/services/local-ai/openai-client'
import { createOtherAdapter } from '../../../src/main/services/local-ai/servers/other'
import { json, notFound, startFakeServer, type FakeServer } from './fake-server'

const ID = '7d1f0c52-3b8e-4c4f-9a51-2f6d8e0b9c11'

let server: FakeServer
let config: OtherServer | undefined

beforeEach(async () => {
  server = await startFakeServer((req, res) =>
    req.url === '/v1/models'
      ? json(res, 200, { object: 'list', data: [{ id: 'qwen3-coder', owned_by: 'llamacpp' }] })
      : notFound(req, res)
  )
  config = {
    id: ID,
    name: 'llama.cpp',
    baseUrl: `${server.baseUrl}/v1`,
    contextTokens: 16_384,
    hasKey: true
  }
})

afterEach(async () => {
  await server.close()
})

const adapter = (): ReturnType<typeof createOtherAdapter> =>
  createOtherAdapter(ID, { config: () => config, apiKey: () => 'secreto' })

describe('otro servidor', () => {
  it('memoria de trabajo escrita a mano y «¿cabe?» desconocido', async () => {
    const other = adapter()
    expect(other.fixedContext()).toBe(16_384)
    const [model] = await other.listModels()
    expect(model).toEqual({
      key: 'qwen3-coder',
      name: 'qwen3-coder',
      bytes: null,
      maxContext: null,
      toolsHint: null
    })
    const fit = await chooseContext(model!.maxContext, (n) => other.estimate(model!, n), {
      vramBytes: 12 * 1024 ** 3,
      ramBytes: 64 * 1024 ** 3
    })
    expect(fit.fit).toBe('unknown')
  })

  it('detect y start solo miran si responde, con la clave', async () => {
    const other = adapter()
    expect(await other.detect()).toEqual({ installed: true, running: true, outdated: false })
    expect(await other.start()).toEqual({ ok: true })
    expect(server.requests.at(-1)?.headers.authorization).toBe('Bearer secreto')
    await server.close()
    expect(await other.detect()).toEqual({ installed: true, running: false, outdated: false })
    expect(await other.start()).toEqual({
      ok: false,
      reason: 'llama.cpp no responde. Enciéndelo a mano y pulsa Reintentar.'
    })
  })

  it('cargar y liberar no hacen nada; chat es chatStream', async () => {
    const other = adapter()
    const before = server.requests.length
    expect(await other.load('qwen3-coder', 16_384, 600)).toEqual({ ok: true })
    await other.unload('qwen3-coder', 'owned')
    expect(await other.loaded()).toEqual([])
    expect(server.requests.length).toBe(before)
    const chat = other.chat('qwen3-coder', 600)
    expect(chat.chat).toBe(chatStream)
    expect(chat.model).toBe('qwen3-coder')
    expect(chat.endpoint).toEqual({ baseUrl: `${server.baseUrl}/v1`, apiKey: 'secreto' })
  })

  it('servidor borrado: sin memoria ni respuesta, sin lanzar', async () => {
    config = undefined
    const other = adapter()
    expect(other.fixedContext()).toBeNull()
    expect(await other.listModels()).toEqual([])
    expect((await other.detect()).running).toBe(false)
  })
})

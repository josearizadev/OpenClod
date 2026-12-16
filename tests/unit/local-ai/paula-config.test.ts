import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  defaultLocalAi,
  isLocalUrl,
  LocalAiStateSchema,
  normalizeBaseUrl,
  type Brain,
  type LocalAiState
} from '../../../src/shared/local-ai'
import {
  brainLabel,
  deleteBrain,
  deleteServer,
  resolveBrain,
  saveBrain,
  savePaula,
  saveServer,
  setBrainTools,
  setHasKey,
  setIdle
} from '../../../src/main/services/local-ai/paula-config'

const OTHER = '7a1e2c3d-4b5f-4a6b-8c7d-9e0f1a2b3c4d'

function brain(patch: Partial<Brain> = {}): Omit<Brain, 'tools'> {
  return {
    id: randomUUID(),
    nickname: 'Coder',
    tag: 'Código',
    server: 'lmstudio',
    model: 'qwen/qwen3-coder-30b',
    temperature: 0.2,
    maxOutputTokens: 8192,
    responseTimeoutS: 300,
    ...patch
  }
}

const valid = (localAi: LocalAiState): boolean => LocalAiStateSchema.safeParse(localAi).success

describe('cerebros', () => {
  it('el primero que se añade queda como último usado; los siguientes no lo cambian', () => {
    const coder = brain()
    const kali = brain({ nickname: 'Kali', tag: 'Hacking ético' })
    let localAi = saveBrain(defaultLocalAi(), coder).localAi
    expect(localAi.lastBrainId).toBe(coder.id)
    localAi = saveBrain(localAi, kali).localAi
    expect(localAi.brains.map((b) => b.nickname)).toEqual(['Coder', 'Kali'])
    expect(localAi.lastBrainId).toBe(coder.id)
    expect(valid(localAi)).toBe(true)
  })

  it('editar conserva la prueba si no cambia el modelo y la quita si cambia', () => {
    const coder = brain()
    let localAi = setBrainTools(saveBrain(defaultLocalAi(), coder).localAi, coder.id, 'failed')
    localAi = saveBrain(localAi, { ...coder, nickname: 'Coder 2' }).localAi
    expect(localAi.brains[0]).toMatchObject({ nickname: 'Coder 2', tools: 'failed' })
    localAi = saveBrain(localAi, { ...coder, model: 'qwen3:14b' }).localAi
    expect(localAi.brains[0]!.tools).toBeUndefined()
    expect(localAi.brains).toHaveLength(1)
  })

  it('rechaza un servidor que no existe', () => {
    expect(() => saveBrain(defaultLocalAi(), brain({ server: OTHER }))).toThrow(/ya no existe/)
  })

  it('borrar el último usado pasa al primero; sin cerebros, null', () => {
    const coder = brain()
    const kali = brain({ nickname: 'Kali' })
    let localAi = saveBrain(saveBrain(defaultLocalAi(), coder).localAi, kali).localAi
    localAi = { ...localAi, lastBrainId: kali.id }
    expect(deleteBrain(localAi, coder.id).lastBrainId).toBe(kali.id)
    localAi = deleteBrain(localAi, kali.id)
    expect(localAi.lastBrainId).toBe(coder.id)
    expect(deleteBrain(localAi, coder.id)).toMatchObject({ brains: [], lastBrainId: null })
  })

  it('resolveBrain: el pedido, el último usado o el primero', () => {
    const coder = brain()
    const kali = brain({ nickname: 'Kali' })
    const localAi = saveBrain(saveBrain(defaultLocalAi(), coder).localAi, kali).localAi
    expect(resolveBrain(localAi, kali.id)?.id).toBe(kali.id)
    expect(resolveBrain(localAi)?.id).toBe(coder.id)
    expect(resolveBrain({ ...localAi, lastBrainId: randomUUID() })?.id).toBe(coder.id)
    expect(resolveBrain(localAi, randomUUID())).toBeNull()
    expect(resolveBrain(defaultLocalAi())).toBeNull()
  })

  it('brainLabel: «Apodo · Etiqueta» o solo el apodo', () => {
    expect(brainLabel({ nickname: 'Coder', tag: 'Código' })).toBe('Coder · Código')
    expect(brainLabel({ nickname: 'Coder', tag: ' ' })).toBe('Coder')
  })
})

describe('Paula y liberar la gráfica', () => {
  it('guarda los ajustes sin carpetas repetidas y el tiempo de liberación', () => {
    const base = defaultLocalAi()
    const localAi = setIdle(
      savePaula(base, { ...base.paula, instructions: 'Hola', allowedDirs: ['src', 'src'] }),
      0
    )
    expect(localAi.paula).toMatchObject({ instructions: 'Hola', allowedDirs: ['src'] })
    expect(localAi.idleUnloadMin).toBe(0)
    expect(valid(localAi)).toBe(true)
  })
})

describe('servidores', () => {
  it('LM Studio: dirección propia normalizada y vuelta a la de serie con null', () => {
    let localAi = saveServer(defaultLocalAi(), {
      id: 'lmstudio',
      baseUrl: 'http://localhost:4321/v1/'
    })
    expect(localAi.servers.lmstudio).toEqual({ baseUrl: 'http://localhost:4321', hasKey: false })
    localAi = saveServer(localAi, { id: 'lmstudio', baseUrl: null })
    expect(localAi.servers.lmstudio).toEqual({ hasKey: false })
  })

  it('una dirección remota pide confirmación y la guarda', () => {
    const remote = { id: 'ollama' as const, baseUrl: 'http://192.168.1.20:11434' }
    expect(() => saveServer(defaultLocalAi(), remote)).toThrow(/no es de este equipo/)
    const localAi = saveServer(defaultLocalAi(), { ...remote, remoteConfirmed: true })
    expect(localAi.servers.ollama).toEqual({
      baseUrl: 'http://192.168.1.20:11434',
      hasKey: false,
      remoteConfirmed: true
    })
  })

  it('otro servidor: crear, editar sin perder la clave y borrar con sus cerebros', () => {
    const other = {
      id: OTHER,
      name: 'llama.cpp',
      baseUrl: 'http://127.0.0.1:8080/v1',
      contextTokens: 16384
    }
    let localAi = saveServer(defaultLocalAi(), other)
    expect(localAi.servers.others[0]).toEqual({
      ...other,
      baseUrl: 'http://127.0.0.1:8080',
      hasKey: false
    })
    localAi = setHasKey(localAi, OTHER, true)
    localAi = saveServer(localAi, { ...other, contextTokens: 8192 })
    expect(localAi.servers.others[0]).toMatchObject({ contextTokens: 8192, hasKey: true })
    expect(() => saveServer(localAi, { ...other, baseUrl: 'https://api.ejemplo.com' })).toThrow(
      /no es de este equipo/
    )

    const local = brain({ server: OTHER, model: 'modelo' })
    const coder = brain()
    localAi = saveBrain(saveBrain(localAi, local).localAi, coder).localAi
    localAi = deleteServer(localAi, OTHER)
    expect(localAi.servers.others).toEqual([])
    expect(localAi.brains.map((b) => b.id)).toEqual([coder.id])
    expect(localAi.lastBrainId).toBe(coder.id)
    expect(valid(localAi)).toBe(true)
  })

  it('setHasKey por servidor', () => {
    const localAi = setHasKey(defaultLocalAi(), 'lmstudio', true)
    expect(localAi.servers.lmstudio.hasKey).toBe(true)
    expect(localAi.servers.ollama.hasKey).toBe(false)
  })
})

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

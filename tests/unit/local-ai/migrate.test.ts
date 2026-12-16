import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { migrateLocalAi } from '../../../src/main/services/local-ai/migrate'
import { LocalAiStateV2Schema, defaultLocalAiV2 } from '../../../src/shared/local-ai'

const FIXTURE = join(__dirname, '../../fixtures/local-ai/state/state-v1.17.json')
const LMSTUDIO_ID = '1a2b3c4d-5e6f-4a1b-9c2d-3e4f5a6b7c8d'
const LLAMACPP_ID = '8f7e6d5c-4b3a-4f2e-8d1c-0b9a8f7e6d5c'

function fixture(): Record<string, unknown> {
  return (JSON.parse(readFileSync(FIXTURE, 'utf8')) as { localAi: Record<string, unknown> }).localAi
}

function connection(over: Record<string, unknown>): Record<string, unknown> {
  return {
    id: '3e4f5a6b-7c8d-4e9f-8a0b-1c2d3e4f5a6b',
    name: 'Perfil',
    kind: 'lmstudio',
    baseUrl: 'http://127.0.0.1:1234',
    model: 'modelo',
    contextTokens: 8192,
    temperature: 0.2,
    maxOutputTokens: 8192,
    responseTimeoutS: 300,
    hasKey: false,
    ...over
  }
}

function agent(connectionId: string | null): Record<string, unknown> {
  return {
    id: '2c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f',
    name: 'Delineante',
    engine: 'openai-compat',
    connectionId,
    instructions: '',
    allowedDirs: ['src'],
    maxSteps: 40,
    maxFiles: 20,
    retries: 2
  }
}

describe('migrateLocalAi', () => {
  it('convierte el state.json de la v1.17 en Paula, cerebros y servidores', () => {
    const { localAi, keyMoves, warnings, converted } = migrateLocalAi(fixture())

    expect(LocalAiStateV2Schema.safeParse(localAi).success).toBe(true)
    expect(converted).toBe(true)
    expect(warnings).toEqual([])
    expect(localAi.version).toBe(2)
    expect(localAi.idleUnloadMin).toBe(10)

    expect(localAi.brains.map((b) => b.id)).toEqual([LMSTUDIO_ID, LLAMACPP_ID])
    expect(localAi.brains[0]).toEqual({
      id: LMSTUDIO_ID,
      nickname: 'LM Studio',
      tag: '',
      server: 'lmstudio',
      model: 'qwen/qwen3-coder-30b',
      temperature: 0.2,
      maxOutputTokens: 8192,
      responseTimeoutS: 300
    })
    expect(localAi.brains[1]).toMatchObject({
      nickname: 'llama.cpp de pruebas',
      server: LLAMACPP_ID,
      model: 'qwen2.5-coder-7b-instruct',
      temperature: 0.4,
      maxOutputTokens: 4096,
      responseTimeoutS: 600
    })

    // La dirección de serie no se guarda; el tamaño de contexto de LM Studio se descarta.
    expect(localAi.servers.lmstudio).toEqual({ hasKey: true })
    expect(localAi.servers.ollama).toEqual({ hasKey: false })
    expect(localAi.servers.others).toEqual([
      {
        id: LLAMACPP_ID,
        name: 'llama.cpp',
        baseUrl: 'http://localhost:8080',
        contextTokens: 16384,
        hasKey: false
      }
    ])

    expect(localAi.paula).toEqual({
      instructions: '# Normas\n\n- Escribe los tests con Vitest.\n- Comentarios en español.',
      allowedDirs: ['src', 'tests', 'docs/notas'],
      maxSteps: 60,
      maxFiles: 15,
      retries: 1
    })
    expect(localAi.lastBrainId).toBe(LMSTUDIO_ID)
    expect(keyMoves).toEqual([[LMSTUDIO_ID, 'lmstudio']])
    expect(JSON.stringify(localAi)).not.toMatch(/connections|agents|Delineante/)
  })

  it('aplicarla dos veces da lo mismo', () => {
    const first = migrateLocalAi(fixture())
    const second = migrateLocalAi(JSON.parse(JSON.stringify(first.localAi)))
    expect(second.localAi).toEqual(first.localAi)
    expect(second.keyMoves).toEqual([])
    expect(second.converted).toBe(false)
  })

  it.each([
    ['null', null],
    ['un array', []],
    ['un texto', 'basura'],
    ['un número', 42],
    ['perfiles que no son arrays', { connections: 'x', agents: {} }],
    ['una v2 rota', { version: 2, brains: 'x' }]
  ])('%s → valores por defecto sin lanzar', (_name, raw) => {
    const result = migrateLocalAi(raw)
    expect(result.localAi).toEqual(defaultLocalAiV2())
    expect(result.keyMoves).toEqual([])
    expect(result.warnings.length).toBeGreaterThan(0)
  })

  it('sin localAi → valores por defecto sin aviso', () => {
    expect(migrateLocalAi(undefined)).toEqual({
      localAi: defaultLocalAiV2(),
      keyMoves: [],
      warnings: [],
      converted: false
    })
  })

  it('descarta los perfiles no válidos y conserva el resto', () => {
    const good = connection({ id: '4f5a6b7c-8d9e-4f0a-9b1c-2d3e4f5a6b7c', name: 'Bueno' })
    const { localAi, warnings } = migrateLocalAi({
      connections: [{ id: 'no-uuid' }, 7, good, { ...good, name: 'Repetido' }],
      agents: []
    })
    expect(localAi.brains.map((b) => b.nickname)).toEqual(['Bueno'])
    expect(warnings).toHaveLength(3)
    expect(localAi.paula).toEqual(defaultLocalAiV2().paula)
    expect(localAi.lastBrainId).toBeNull()
  })

  it('valores fuera de rango toman el de serie y el apodo se recorta a 30', () => {
    const { localAi } = migrateLocalAi({
      connections: [
        connection({ name: 'Un nombre de perfil larguísimo que no cabe', temperature: 9 })
      ],
      agents: [{ ...agent(null), allowedDirs: ['src', '../fuera', 'C:/abs'], maxSteps: 1 }]
    })
    expect(localAi.brains[0]?.nickname).toBe('Un nombre de perfil larguísimo')
    expect(localAi.brains[0]?.temperature).toBe(0.2)
    expect(localAi.paula.allowedDirs).toEqual(['src'])
    expect(localAi.paula.maxSteps).toBe(40)
  })

  it('dirección propia y confirmada: pasa al servidor; con varias, gana la del agente', () => {
    const first = connection({
      id: '5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8d',
      baseUrl: 'http://192.168.1.20:1234/v1/',
      remoteConfirmed: true,
      hasKey: true
    })
    const agents = connection({
      id: '6b7c8d9e-0f1a-4b2c-9d3e-4f5a6b7c8d9e',
      baseUrl: 'http://localhost:4321',
      hasKey: true
    })
    const { localAi, keyMoves, warnings } = migrateLocalAi({
      connections: [first, agents],
      agents: [agent(agents.id as string)]
    })
    expect(localAi.servers.lmstudio).toEqual({ baseUrl: 'http://localhost:4321', hasKey: true })
    expect(localAi.brains.map((b) => b.server)).toEqual(['lmstudio', 'lmstudio'])
    expect(keyMoves).toEqual([
      [agents.id, 'lmstudio'],
      [first.id, 'lmstudio']
    ])
    expect(warnings).toHaveLength(1)
    expect(localAi.lastBrainId).toBe(agents.id)
  })

  it('perfiles compatibles: un servidor por dirección y la clave al del primero', () => {
    const a = connection({
      id: '7c8d9e0f-1a2b-4c3d-8e4f-5a6b7c8d9e0f',
      kind: 'vllm',
      baseUrl: 'http://localhost:8000/v1',
      contextTokens: 65536
    })
    const b = connection({
      id: '8d9e0f1a-2b3c-4d4e-9f5a-6b7c8d9e0f1a',
      kind: 'custom',
      name: 'Mi servidor',
      baseUrl: 'http://localhost:8000',
      hasKey: true
    })
    const c = connection({
      id: '9e0f1a2b-3c4d-4e5f-8a6b-7c8d9e0f1a2b',
      kind: 'custom',
      name: 'Otro',
      baseUrl: 'http://localhost:9000',
      hasKey: true
    })
    const { localAi, keyMoves } = migrateLocalAi({ connections: [a, b, c], agents: [] })
    expect(localAi.servers.others).toEqual([
      {
        id: a.id,
        name: 'vLLM',
        baseUrl: 'http://localhost:8000',
        contextTokens: 65536,
        hasKey: true
      },
      {
        id: c.id,
        name: 'Otro',
        baseUrl: 'http://localhost:9000',
        contextTokens: 8192,
        hasKey: true
      }
    ])
    expect(localAi.brains.map((br) => br.server)).toEqual([a.id, a.id, c.id])
    expect(keyMoves).toEqual([[b.id, a.id]])
  })

  it('ollama con la dirección de serie y conexión del agente inexistente', () => {
    const { localAi } = migrateLocalAi({
      connections: [connection({ kind: 'ollama', baseUrl: 'http://localhost:11434' })],
      agents: [agent('0f1a2b3c-4d5e-4f6a-9b7c-8d9e0f1a2b3c')]
    })
    expect(localAi.servers.ollama).toEqual({ hasKey: false })
    expect(localAi.brains[0]?.server).toBe('ollama')
    expect(localAi.lastBrainId).toBeNull()
  })
})

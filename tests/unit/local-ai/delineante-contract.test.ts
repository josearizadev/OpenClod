import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import type { z } from 'zod'
import { invokeContract } from '../../../src/shared/ipc-contract'
import { DEFAULT_LOCAL_AI, type CheckCommand } from '../../../src/shared/local-ai'
import { DEFAULT_NOTIFICATIONS, SettingsSchema, defaultAgent } from '../../../src/shared/types'
import {
  checksConfirmed,
  deleteConnection,
  restoreTemplate,
  saveAgent,
  saveChecks,
  saveConnection,
  seededTemplates,
  withAgent
} from '../../../src/main/services/local-ai/config'

const PROJECT = '6f1c2b4e-8d3a-4f5b-9c7e-1a2b3c4d5e6f'
const JOB = '0b8a3c1d-2e4f-4a6b-8c9d-0e1f2a3b4c5d'

const input = (channel: keyof typeof invokeContract): z.ZodType =>
  invokeContract[channel].input as z.ZodType
const valid = (channel: keyof typeof invokeContract, value: unknown): boolean =>
  input(channel).safeParse(value).success

const connection = {
  id: randomUUID(),
  name: 'LM Studio',
  kind: 'lmstudio',
  baseUrl: 'http://localhost:1234/v1/',
  model: 'qwen',
  contextTokens: 32768,
  temperature: 0.2,
  maxOutputTokens: 8192,
  responseTimeoutS: 300
} as const

describe('canales IPC del Delineante', () => {
  it('localAi:saveConnection no acepta `hasKey` ni campos de más', () => {
    expect(valid('localAi:saveConnection', connection)).toBe(true)
    expect(valid('localAi:saveConnection', { ...connection, hasKey: true })).toBe(false)
    expect(valid('localAi:saveConnection', { ...connection, baseUrl: 'file:///etc' })).toBe(false)
    expect(valid('localAi:saveConnection', { ...connection, contextTokens: 100 })).toBe(false)
  })

  it('localAi:setKey: clave corta o `null`', () => {
    expect(valid('localAi:setKey', { id: connection.id, key: 'sk-1' })).toBe(true)
    expect(valid('localAi:setKey', { id: connection.id, key: null })).toBe(true)
    expect(valid('localAi:setKey', { id: connection.id, key: 'x'.repeat(501) })).toBe(false)
    expect(valid('localAi:setKey', { id: 'no-uuid', key: 'x' })).toBe(false)
  })

  it('delineante:create valida la petición, las menciones y los adjuntos', () => {
    const base = {
      projectId: PROJECT,
      request: 'Haz tests',
      mentions: ['src/a.ts'],
      attachments: []
    }
    expect(valid('delineante:create', base)).toBe(true)
    expect(
      valid('delineante:create', { ...base, template: 'crud', sessionId: 's1', force: true })
    ).toBe(true)
    expect(valid('delineante:create', { ...base, request: '   ' })).toBe(false)
    expect(valid('delineante:create', { ...base, request: 'x'.repeat(20_001) })).toBe(false)
    expect(valid('delineante:create', { ...base, template: 'Con Espacios' })).toBe(false)
    expect(valid('delineante:create', { ...base, mentions: ['../fuera.ts'] })).toBe(false)
    expect(valid('delineante:create', { ...base, mentions: ['C:/abs.ts'] })).toBe(false)
    expect(valid('delineante:create', { ...base, mentions: Array(21).fill('a.ts') })).toBe(false)
    const big = { name: 'a.txt', text: 'x'.repeat(150 * 1024) }
    expect(valid('delineante:create', { ...base, attachments: [big] })).toBe(true)
    expect(valid('delineante:create', { ...base, attachments: [big, big] })).toBe(false)
    const file = { name: 'notas.md', path: 'C:/notas.md' }
    expect(valid('delineante:create', { ...base, attachments: [big, file] })).toBe(true)
    expect(valid('delineante:create', { ...base, attachments: [{ name: 'x' }] })).toBe(false)
  })

  it('aceptar, rechazar, corregir y diff solo con ids y rutas relativas', () => {
    const ref = { projectId: PROJECT, jobId: JOB }
    expect(valid('delineante:accept', { ...ref, paths: ['src/a.ts'] })).toBe(true)
    expect(valid('delineante:reject', { ...ref, paths: ['src/../../x'], force: true })).toBe(false)
    expect(valid('delineante:reject', { ...ref, force: true })).toBe(true)
    expect(valid('delineante:diff', { ...ref, path: 'src/a.ts' })).toBe(true)
    expect(valid('delineante:diff', { ...ref, path: '/etc/passwd' })).toBe(false)
    expect(valid('delineante:correct', { ...ref, feedback: 'camelCase' })).toBe(true)
    expect(valid('delineante:correct', { ...ref, feedback: 'x'.repeat(5001) })).toBe(false)
    expect(valid('delineante:stop', { jobId: 'x' })).toBe(false)
    expect(valid('delineante:reorder', { projectId: PROJECT, jobIds: [JOB] })).toBe(true)
    expect(valid('delineante:list', { projectId: PROJECT, status: ['review'], limit: 50 })).toBe(
      true
    )
    expect(valid('delineante:list', { projectId: PROJECT, status: ['nope'] })).toBe(false)
  })

  it('plantillas con nombres repetidos se rechazan', () => {
    const tpl = {
      id: randomUUID(),
      name: 'crud',
      description: '',
      instructions: '',
      allowedDirs: null,
      runChecks: true
    }
    expect(valid('delineante:saveTemplates', { projectId: PROJECT, templates: [tpl] })).toBe(true)
    expect(
      valid('delineante:saveTemplates', {
        projectId: PROJECT,
        templates: [tpl, { ...tpl, id: randomUUID() }]
      })
    ).toBe(false)
  })
})

describe('configuración de la IA local', () => {
  it('normaliza la dirección y exige confirmar las remotas', () => {
    const saved = saveConnection(DEFAULT_LOCAL_AI, connection, false)
    expect(saved.connection.baseUrl).toBe('http://localhost:1234')
    expect(saved.connection).not.toHaveProperty('remoteConfirmed')
    const remote = { ...connection, baseUrl: 'http://192.168.1.20:1234' }
    expect(() => saveConnection(DEFAULT_LOCAL_AI, remote, false)).toThrow(/no es de este equipo/)
    const confirmed = saveConnection(DEFAULT_LOCAL_AI, { ...remote, remoteConfirmed: true }, true)
    expect(confirmed.connection).toMatchObject({ remoteConfirmed: true, hasKey: true })
  })

  it('borrar un perfil deja al Delineante sin conexión', () => {
    const { localAi } = saveConnection(DEFAULT_LOCAL_AI, connection, false)
    const agent = { ...defaultAgent(randomUUID()), connectionId: connection.id }
    const withIt = saveAgent(localAi, agent)
    expect(withIt.agents[0]!.connectionId).toBe(connection.id)
    expect(deleteConnection(withIt, connection.id).agents[0]!.connectionId).toBeNull()
    expect(() => saveAgent(DEFAULT_LOCAL_AI, { ...agent, connectionId: randomUUID() })).toThrow()
  })

  it('crea el Delineante por defecto una sola vez', () => {
    const first = withAgent(DEFAULT_LOCAL_AI, () => 'a1b2c3d4-0000-4000-8000-000000000000')
    expect(first.created).toBe(true)
    expect(first.agent.name).toBe('Delineante')
    expect(withAgent(first.localAi, randomUUID).created).toBe(false)
  })

  it('siembra y restaura las plantillas de serie', () => {
    const seeded = seededTemplates({}, 'es')
    expect(seeded.seeded).toBe(true)
    expect(seeded.templates.map((t) => t.name)).toEqual(['tests', 'crud', 'docs'])
    expect(seededTemplates({ templates: [] }, 'es').seeded).toBe(false)

    const edited = seeded.templates.map((t) =>
      t.builtin === 'crud' ? { ...t, instructions: 'mías' } : t
    )
    const restored = restoreTemplate(edited, 'crud', 'es')
    const crud = restored.find((t) => t.builtin === 'crud')!
    expect(crud.instructions).not.toBe('mías')
    expect(crud.id).toBe(edited.find((t) => t.builtin === 'crud')!.id)

    const without = edited.filter((t) => t.builtin !== 'docs')
    expect(restoreTemplate(without, 'docs', 'en').map((t) => t.name)).toContain('docs')
  })

  it('los comandos cambiados hay que volver a confirmarlos', () => {
    const check: CheckCommand = {
      id: randomUUID(),
      name: 'typecheck',
      command: 'npm run typecheck',
      timeoutS: 300,
      kind: 'types',
      enabled: true
    }
    const confirmed = saveChecks({}, [check], true)
    expect(checksConfirmed(confirmed)).toBe(true)
    const edited = saveChecks(confirmed, [{ ...check, command: 'npm run otra' }], false)
    expect(checksConfirmed(edited)).toBe(false)
    expect(checksConfirmed(saveChecks(edited, edited.checks!, true))).toBe(true)
  })

  it('el aviso de encargos está activado en un state.json sin el campo', () => {
    const old: Partial<typeof DEFAULT_NOTIFICATIONS> = { ...DEFAULT_NOTIFICATIONS }
    delete old.delineante
    const parsed = SettingsSchema.shape.notifications.parse(old)
    expect(parsed.delineante).toBe(true)
  })
})

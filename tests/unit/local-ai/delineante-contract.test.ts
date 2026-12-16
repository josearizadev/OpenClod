import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import type { z } from 'zod'
import { invokeContract } from '../../../src/shared/ipc-contract'
import { DEFAULT_BRAIN, type CheckCommand } from '../../../src/shared/local-ai'
import { DEFAULT_NOTIFICATIONS, SettingsSchema } from '../../../src/shared/types'
import {
  checksConfirmed,
  restoreTemplate,
  saveChecks,
  seededTemplates
} from '../../../src/main/services/local-ai/config'

const PROJECT = '6f1c2b4e-8d3a-4f5b-9c7e-1a2b3c4d5e6f'
const JOB = '0b8a3c1d-2e4f-4a6b-8c9d-0e1f2a3b4c5d'

const input = (channel: keyof typeof invokeContract): z.ZodType =>
  invokeContract[channel].input as z.ZodType
const valid = (channel: keyof typeof invokeContract, value: unknown): boolean =>
  input(channel).safeParse(value).success

const brain = {
  id: randomUUID(),
  nickname: 'Coder',
  tag: 'Código',
  server: 'lmstudio',
  model: 'qwen/qwen3-coder-30b',
  ...DEFAULT_BRAIN
} as const

describe('canales IPC de Paula', () => {
  it('paula:saveBrain no acepta `tools` ni campos de más', () => {
    expect(valid('paula:saveBrain', brain)).toBe(true)
    expect(valid('paula:saveBrain', { ...brain, tools: 'ok' })).toBe(false)
    expect(valid('paula:saveBrain', { ...brain, contextTokens: 8192 })).toBe(false)
    expect(valid('paula:saveBrain', { ...brain, server: 'llamacpp' })).toBe(false)
  })

  it('paula:setKey: por servidor, clave corta o `null`', () => {
    expect(valid('paula:setKey', { server: 'lmstudio', key: 'sk-1' })).toBe(true)
    expect(valid('paula:setKey', { server: brain.id, key: null })).toBe(true)
    expect(valid('paula:setKey', { server: 'lmstudio', key: 'x'.repeat(501) })).toBe(false)
    expect(valid('paula:setKey', { server: 'llamacpp', key: 'x' })).toBe(false)
  })

  it('paula:saveServer: LM Studio u Ollama con dirección, u otro servidor sin `hasKey`', () => {
    expect(valid('paula:saveServer', { id: 'lmstudio', baseUrl: 'http://127.0.0.1:1234' })).toBe(
      true
    )
    expect(valid('paula:saveServer', { id: 'ollama', baseUrl: null })).toBe(true)
    expect(valid('paula:saveServer', { id: 'ollama', baseUrl: 'file:///etc' })).toBe(false)
    const other = {
      id: randomUUID(),
      name: 'llama.cpp',
      baseUrl: 'http://127.0.0.1:8080',
      contextTokens: 16384
    }
    expect(valid('paula:saveServer', other)).toBe(true)
    expect(valid('paula:saveServer', { ...other, hasKey: true })).toBe(false)
    expect(valid('paula:saveServer', { ...other, contextTokens: 100 })).toBe(false)
  })

  it('paula:setIdle solo con los tiempos del selector; models con un servidor válido', () => {
    for (const minutes of [5, 10, 30, 60, 0]) expect(valid('paula:setIdle', { minutes })).toBe(true)
    expect(valid('paula:setIdle', { minutes: 15 })).toBe(false)
    expect(valid('paula:models', { server: 'ollama' })).toBe(true)
    expect(valid('paula:models', { server: 'otro' })).toBe(false)
  })

  it('delineante:freeMemory con el id del encargo y la respuesta', () => {
    expect(valid('delineante:freeMemory', { jobId: JOB, free: true })).toBe(true)
    expect(valid('delineante:freeMemory', { jobId: JOB })).toBe(false)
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
    expect(valid('delineante:create', { ...base, brainId: brain.id })).toBe(true)
    expect(valid('delineante:create', { ...base, brainId: 'coder' })).toBe(false)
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

describe('configuración de Paula en el proyecto', () => {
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

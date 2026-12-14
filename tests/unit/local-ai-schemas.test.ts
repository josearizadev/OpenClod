import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAppStore } from '../../src/main/services/app-store'
import {
  AgentProfileSchema,
  CheckCommandSchema,
  ConnectionProfileSchema,
  DEFAULT_CONNECTION,
  JobTemplateSchema,
  RelDirSchema
} from '../../src/shared/local-ai'
import { DEFAULT_STATE, StateSchema, defaultAgent } from '../../src/shared/types'

const PROJECT = '6f1c2b4e-8d3a-4f5b-9c7e-1a2b3c4d5e6f'
const CONN = '0b8a3c1d-2e4f-4a6b-8c9d-0e1f2a3b4c5d'
const AGENT = '9a7b5c3d-1e2f-4a6b-8c9d-0e1f2a3b4c5d'
const TPL = '3c2b1a0d-9e8f-4a6b-8c9d-0e1f2a3b4c5d'

const connection = {
  id: CONN,
  name: 'LM Studio',
  kind: 'lmstudio',
  baseUrl: 'http://localhost:1234',
  model: 'qwen/qwen3-coder-30b',
  ...DEFAULT_CONNECTION,
  hasKey: false
}

const template = {
  id: TPL,
  name: 'crud',
  description: 'Calco de un patrón',
  instructions: 'Copia el patrón.',
  allowedDirs: null,
  runChecks: true,
  builtin: 'crud'
}

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('carpeta relativa del Delineante', () => {
  it.each(['src', 'tests/unit', '.', 'src/main/services'])('acepta %s', (dir) =>
    expect(RelDirSchema.safeParse(dir).success).toBe(true)
  )

  it.each([
    '',
    '..',
    '../fuera',
    'src/../..',
    './src',
    '/src',
    'C:/src',
    'src\\main',
    'src/',
    'a'.repeat(201)
  ])('rechaza %j', (dir) => expect(RelDirSchema.safeParse(dir).success).toBe(false))
})

describe('perfil de conexión', () => {
  it('acepta un perfil de LM Studio con los valores por defecto', () => {
    expect(ConnectionProfileSchema.parse(connection)).toEqual(connection)
  })

  it.each([
    'localhost:1234',
    'no es una url',
    'ftp://localhost:1234',
    '',
    `http://x.dev/${'a'.repeat(300)}`
  ])('rechaza la dirección %j', (baseUrl) =>
    expect(ConnectionProfileSchema.safeParse({ ...connection, baseUrl }).success).toBe(false)
  )

  it('no admite campos de más (como una clave en claro)', () => {
    expect(ConnectionProfileSchema.safeParse({ ...connection, key: 'sk-x' }).success).toBe(false)
  })

  it('rechaza contexto, temperatura o tiempo fuera de rango', () => {
    expect(ConnectionProfileSchema.safeParse({ ...connection, contextTokens: 1024 }).success).toBe(
      false
    )
    expect(ConnectionProfileSchema.safeParse({ ...connection, temperature: 3 }).success).toBe(false)
    expect(ConnectionProfileSchema.safeParse({ ...connection, responseTimeoutS: 5 }).success).toBe(
      false
    )
  })
})

describe('perfil del Delineante', () => {
  it('defaultAgent() da un perfil válido con los valores por defecto', () => {
    const agent = defaultAgent(AGENT)
    expect(AgentProfileSchema.parse(agent)).toEqual({
      id: AGENT,
      name: 'Delineante',
      engine: 'openai-compat',
      connectionId: null,
      instructions: '',
      allowedDirs: ['src', 'tests'],
      maxSteps: 40,
      maxFiles: 20,
      retries: 2
    })
  })

  it('rechaza otro motor, más de 3 reintentos y carpetas que salen', () => {
    const agent = defaultAgent(AGENT)
    expect(AgentProfileSchema.safeParse({ ...agent, engine: 'claude-code' }).success).toBe(false)
    expect(AgentProfileSchema.safeParse({ ...agent, retries: 4 }).success).toBe(false)
    expect(AgentProfileSchema.safeParse({ ...agent, allowedDirs: ['../x'] }).success).toBe(false)
  })
})

describe('plantilla de encargo', () => {
  it.each(['crud', 'tests', 'a', '0-dto', 'x'.repeat(24)])('acepta el nombre %s', (name) =>
    expect(JobTemplateSchema.safeParse({ ...template, name }).success).toBe(true)
  )

  it.each(['Crud', 'mi crud', '-crud', '', 'x'.repeat(25), 'crud_dto', 'ñ'])(
    'rechaza el nombre %j',
    (name) => expect(JobTemplateSchema.safeParse({ ...template, name }).success).toBe(false)
  )

  it('carpetas propias o `null` (las del Delineante)', () => {
    expect(JobTemplateSchema.safeParse({ ...template, allowedDirs: ['src/models'] }).success).toBe(
      true
    )
    expect(JobTemplateSchema.safeParse({ ...template, allowedDirs: ['/abs'] }).success).toBe(false)
  })
})

describe('comando de comprobación', () => {
  const check = {
    id: TPL,
    name: 'typecheck',
    command: 'npm run typecheck',
    timeoutS: 300,
    kind: 'types',
    enabled: true
  }

  it('acepta un comando válido y rechaza uno vacío o un tipo desconocido', () => {
    expect(CheckCommandSchema.safeParse(check).success).toBe(true)
    expect(CheckCommandSchema.safeParse({ ...check, command: '  ' }).success).toBe(false)
    expect(CheckCommandSchema.safeParse({ ...check, kind: 'build' }).success).toBe(false)
  })
})

describe('state.json con la IA local', () => {
  it('un state.json de la v1.16 (sin `localAi` ni `delineante`) carga con los valores por defecto', () => {
    const v116: Record<string, unknown> = {
      ...DEFAULT_STATE,
      projectPrefs: { [PROJECT]: { chrome: true, specsDir: 'docs/specs' } }
    }
    delete v116.localAi
    const parsed = StateSchema.parse(v116)
    expect(parsed.localAi).toEqual({ connections: [], agents: [] })
    expect(parsed.projectPrefs[PROJECT]).toEqual({ chrome: true, specsDir: 'docs/specs' })

    const dir = mkdtempSync(join(tmpdir(), 'openclod-localai-'))
    dirs.push(dir)
    const file = join(dir, 'state.json')
    writeFileSync(file, JSON.stringify(v116), 'utf8')
    const warn = vi.fn()
    expect(createAppStore(file, { warn }).get().localAi).toEqual({ connections: [], agents: [] })
    expect(warn).not.toHaveBeenCalled()
  })

  it('acepta perfiles, Delineante, plantillas y comprobaciones del proyecto', () => {
    const state = {
      ...DEFAULT_STATE,
      localAi: {
        connections: [connection],
        agents: [{ ...defaultAgent(AGENT), connectionId: CONN }]
      },
      projectPrefs: {
        [PROJECT]: {
          delineante: {
            templates: [template],
            checks: [
              {
                id: CONN,
                name: 'lint',
                command: 'npm run lint',
                timeoutS: 120,
                kind: 'lint',
                enabled: true
              }
            ],
            checksConfirmedHash: 'abc'
          }
        }
      }
    }
    expect(StateSchema.safeParse(state).success).toBe(true)
  })

  it('rechaza más de 20 perfiles de conexión y campos desconocidos en `delineante`', () => {
    const many = Array.from({ length: 21 }, () => connection)
    expect(
      StateSchema.safeParse({ ...DEFAULT_STATE, localAi: { connections: many, agents: [] } })
        .success
    ).toBe(false)
    expect(
      StateSchema.safeParse({
        ...DEFAULT_STATE,
        projectPrefs: { [PROJECT]: { delineante: { otro: 1 } } }
      }).success
    ).toBe(false)
  })
})

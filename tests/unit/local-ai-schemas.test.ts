import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAppStore } from '../../src/main/services/app-store'
import {
  PAULA_AVAILABLE,
  paulaActive,
  BrainSchema,
  CheckCommandSchema,
  DEFAULT_BRAIN,
  JobTemplateSchema,
  OtherServerSchema,
  PaulaSettingsSchema,
  RelDirSchema,
  defaultLocalAi
} from '../../src/shared/local-ai'
import { DEFAULT_STATE, StateSchema } from '../../src/shared/types'

const PROJECT = '6f1c2b4e-8d3a-4f5b-9c7e-1a2b3c4d5e6f'
const BRAIN = '0b8a3c1d-2e4f-4a6b-8c9d-0e1f2a3b4c5d'
const OTHER = '9a7b5c3d-1e2f-4a6b-8c9d-0e1f2a3b4c5d'
const TPL = '3c2b1a0d-9e8f-4a6b-8c9d-0e1f2a3b4c5d'

const brain = {
  id: BRAIN,
  nickname: 'Coder',
  tag: 'Código',
  server: 'lmstudio',
  model: 'qwen/qwen3-coder-30b',
  ...DEFAULT_BRAIN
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

describe('cerebro', () => {
  it('acepta un cerebro de LM Studio, de Ollama o de otro servidor', () => {
    expect(BrainSchema.parse(brain)).toEqual(brain)
    expect(BrainSchema.safeParse({ ...brain, server: 'ollama', tools: 'failed' }).success).toBe(
      true
    )
    expect(BrainSchema.safeParse({ ...brain, server: OTHER }).success).toBe(true)
  })

  it('rechaza un servidor desconocido, un apodo vacío o largo y campos de más', () => {
    expect(BrainSchema.safeParse({ ...brain, server: 'llamacpp' }).success).toBe(false)
    expect(BrainSchema.safeParse({ ...brain, nickname: ' ' }).success).toBe(false)
    expect(BrainSchema.safeParse({ ...brain, nickname: 'x'.repeat(31) }).success).toBe(false)
    expect(BrainSchema.safeParse({ ...brain, tag: 'x'.repeat(31) }).success).toBe(false)
    expect(BrainSchema.safeParse({ ...brain, key: 'sk-x' }).success).toBe(false)
  })

  it('rechaza temperatura o tiempo fuera de rango', () => {
    expect(BrainSchema.safeParse({ ...brain, temperature: 3 }).success).toBe(false)
    expect(BrainSchema.safeParse({ ...brain, responseTimeoutS: 5 }).success).toBe(false)
  })
})

describe('Paula y otros servidores', () => {
  it('los valores por defecto son válidos', () => {
    const localAi = defaultLocalAi()
    expect(PaulaSettingsSchema.parse(localAi.paula)).toEqual({
      instructions: '',
      allowedDirs: ['src', 'tests'],
      maxSteps: 40,
      maxFiles: 20,
      retries: 2
    })
    expect(localAi.idleUnloadMin).toBe(10)
  })

  it('rechaza más de 3 reintentos y carpetas que salen', () => {
    const { paula } = defaultLocalAi()
    expect(PaulaSettingsSchema.safeParse({ ...paula, retries: 4 }).success).toBe(false)
    expect(PaulaSettingsSchema.safeParse({ ...paula, allowedDirs: ['../x'] }).success).toBe(false)
  })

  it.each([
    'localhost:1234',
    'no es una url',
    'ftp://localhost:1234',
    '',
    `http://x.dev/${'a'.repeat(300)}`
  ])('otro servidor: rechaza la dirección %j', (baseUrl) => {
    const other = {
      id: OTHER,
      name: 'llama.cpp',
      baseUrl: 'http://127.0.0.1:8080',
      contextTokens: 16384,
      hasKey: false
    }
    expect(OtherServerSchema.safeParse(other).success).toBe(true)
    expect(OtherServerSchema.safeParse({ ...other, baseUrl }).success).toBe(false)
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
    expect(parsed.localAi).toEqual(defaultLocalAi())
    expect(parsed.projectPrefs[PROJECT]).toEqual({ chrome: true, specsDir: 'docs/specs' })

    const dir = mkdtempSync(join(tmpdir(), 'openclod-localai-'))
    dirs.push(dir)
    const file = join(dir, 'state.json')
    writeFileSync(file, JSON.stringify(v116), 'utf8')
    const warn = vi.fn()
    expect(createAppStore(file, { warn }).get().localAi).toEqual(defaultLocalAi())
    expect(warn).not.toHaveBeenCalled()
  })

  it('acepta cerebros, Paula, plantillas y comprobaciones del proyecto', () => {
    const state = {
      ...DEFAULT_STATE,
      localAi: { ...defaultLocalAi(), brains: [brain], lastBrainId: BRAIN },
      projectPrefs: {
        [PROJECT]: {
          delineante: {
            templates: [template],
            checks: [
              {
                id: BRAIN,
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

  it('rechaza más de 20 cerebros, los perfiles viejos y campos desconocidos en `delineante`', () => {
    const many = Array.from({ length: 21 }, () => brain)
    expect(
      StateSchema.safeParse({ ...DEFAULT_STATE, localAi: { ...defaultLocalAi(), brains: many } })
        .success
    ).toBe(false)
    expect(
      StateSchema.safeParse({
        ...DEFAULT_STATE,
        localAi: { ...defaultLocalAi(), connections: [] }
      }).success
    ).toBe(false)
    expect(
      StateSchema.safeParse({
        ...DEFAULT_STATE,
        projectPrefs: { [PROJECT]: { delineante: { otro: 1 } } }
      }).success
    ).toBe(false)
  })
})

describe('paulaActive', () => {
  it('Paula no está disponible: apagada aunque el ajuste diga que sí', () => {
    expect(PAULA_AVAILABLE).toBe(false)
    expect(paulaActive({ paula: { enabled: true } })).toBe(false)
    expect(paulaActive({ paula: { enabled: false } })).toBe(false)
  })
})

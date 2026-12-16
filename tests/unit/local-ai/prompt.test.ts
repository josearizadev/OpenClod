import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { JobTemplateSchema } from '../../../src/shared/local-ai'
import { createGuard } from '../../../src/main/services/local-ai/path-guard'
import {
  builtinTemplate,
  defaultTemplates
} from '../../../src/main/services/local-ai/default-templates'
import {
  allowedTree,
  buildJobMessage,
  buildSystemPrompt,
  estimateTokens,
  readMentions,
  START_BUDGET,
  SYSTEM_PROMPT_TOKENS,
  workLimit,
  type JobMessageInput
} from '../../../src/main/services/local-ai/prompt'
import { TOOL_DEFINITIONS } from '../../../src/main/services/local-ai/tools'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('plantillas de serie', () => {
  it('tests, crud y docs válidas en los dos idiomas; docs sin comprobaciones', () => {
    for (const locale of ['es', 'en'] as const) {
      const templates = defaultTemplates(locale)
      expect(templates.map((t) => t.name)).toEqual(['tests', 'crud', 'docs'])
      for (const template of templates) {
        expect(JobTemplateSchema.safeParse(template).success).toBe(true)
        expect(template.builtin).toBe(template.name)
        expect(template.allowedDirs).toBeNull()
      }
      expect(templates.map((t) => t.runChecks)).toEqual([true, true, false])
    }
    expect(defaultTemplates('es')[0]!.description).not.toBe(defaultTemplates('en')[0]!.description)
    expect(new Set(defaultTemplates('es').map((t) => t.id)).size).toBe(3)
    expect(builtinTemplate('crud', 'en', 'x').id).toBe('x')
  })
})

describe('buildSystemPrompt', () => {
  it('el prompt base con cada plantilla de serie (y las herramientas) cabe en 2 000 tokens', () => {
    for (const locale of ['es', 'en'] as const) {
      for (const template of defaultTemplates(locale)) {
        const system = buildSystemPrompt({
          locale,
          agentInstructions: '',
          template,
          allowedDirs: ['src', 'tests']
        })
        const tokens = estimateTokens(system) + estimateTokens(JSON.stringify(TOOL_DEFINITIONS))
        expect(tokens).toBeLessThanOrEqual(SYSTEM_PROMPT_TOKENS)
      }
    }
  })

  it('idioma, carpetas e instrucciones del Delineante y de la plantilla', () => {
    const es = buildSystemPrompt({
      locale: 'es',
      agentInstructions: 'Usa punto y coma.',
      template: { name: 'crud', instructions: 'Calca el patrón.' },
      allowedDirs: ['src', 'tests']
    })
    expect(es).toContain('Eres Paula,')
    expect(es).toContain('Contesta siempre en español.')
    expect(es).toContain('src/, tests/')
    expect(es).toContain('Usa punto y coma.')
    expect(es).toContain('«crud»')
    expect(es).toContain('Calca el patrón.')

    const en = buildSystemPrompt({
      locale: 'en',
      agentInstructions: '  ',
      template: null,
      allowedDirs: ['.']
    })
    expect(en).toContain('Always answer in English.')
    expect(en).toContain('You are Paula')
    expect(en).toContain('anywhere in the project')
    expect(en).not.toContain('## ')
  })
})

describe('allowedTree', () => {
  it('filtra por carpetas permitidas y quita secretos y .git', () => {
    const files = ['src/a.ts', 'srcx/b.ts', 'tests/a.test.ts', 'src/.env', 'README.md']
    expect(allowedTree(files, ['src', 'tests'])).toEqual(['src/a.ts', 'tests/a.test.ts'])
    expect(allowedTree(files, ['.'])).toEqual([
      'src/a.ts',
      'srcx/b.ts',
      'tests/a.test.ts',
      'README.md'
    ])
  })
})

function input(overrides: Partial<JobMessageInput> = {}): JobMessageInput {
  return {
    locale: 'es',
    request: 'crea Producto.ts con el patrón de Cliente.ts',
    projectContext: '',
    files: ['src/Cliente.ts', 'docs/x.md'],
    allowedDirs: ['src'],
    mentions: [],
    attachments: [],
    contextTokens: 32_768,
    maxOutputTokens: 8192,
    systemTokens: 900,
    ...overrides
  }
}

describe('buildJobMessage', () => {
  it('petición, árbol, mencionados numerados y adjuntos', () => {
    const message = buildJobMessage(
      input({
        projectContext: 'Usamos zod.',
        mentions: [{ name: 'src/Cliente.ts', text: 'export interface Cliente {}\n' }],
        attachments: [{ name: 'notas.txt', text: 'campos: id, nombre' }]
      })
    )
    expect(message.text).toContain('## Encargo\n\ncrea Producto.ts')
    expect(message.text).toContain('Usamos zod.')
    expect(message.text).toContain('## Archivos en src/\n\nsrc/Cliente.ts')
    expect(message.text).not.toContain('docs/x.md')
    expect(message.text).toContain('     1\texport interface Cliente {}')
    expect(message.text).toContain('campos: id, nombre')
    expect(message.cuts).toEqual([])
    expect(message.tokens).toBe(estimateTokens(message.text))
  })

  it('árbol hasta 200 entradas y mencionados hasta 400 líneas, con aviso', () => {
    const files = Array.from({ length: 250 }, (_, i) => `src/f${i}.ts`)
    const long = Array.from({ length: 500 }, (_, i) => `linea ${i + 1}`).join('\n')
    const message = buildJobMessage(
      input({ files, mentions: [{ name: 'src/largo.ts', text: long }] })
    )
    expect(message.text).toContain('src/f199.ts')
    expect(message.text).not.toContain('src/f200.ts')
    expect(message.text).toContain('… y 50 más')
    expect(message.text).toContain('linea 400')
    expect(message.text).not.toContain('linea 401')
    expect(message.text).toContain(
      '[Archivo recortado: léelo por partes con read_file(src/largo.ts, offset=401).]'
    )
  })

  it('un mencionado de 46 KB entra recortado, con la nota de leerlo por partes', () => {
    const text = Array.from(
      { length: 1200 },
      (_, i) => `- [ ] Tarea ${i + 1}: repasar el texto de la sección`
    ).join('\n')
    expect(text.length).toBeGreaterThan(46_000)
    const message = buildJobMessage(
      input({ contextTokens: 32_768, mentions: [{ name: 'docs/tasks.md', text }] })
    )
    expect(message.text).toContain('Tarea 400:')
    expect(message.text).not.toContain('Tarea 401:')
    expect(message.text).toContain(
      '[Archivo recortado: léelo por partes con read_file(docs/tasks.md, offset=401).]'
    )
    expect(message.tokens).toBeLessThanOrEqual(workLimit(32_768, 8192) * START_BUDGET)
  })

  it('contexto del proyecto recortado a 4 000 tokens', () => {
    const context = 'regla\n'.repeat(5000)
    const message = buildJobMessage(input({ projectContext: context }))
    expect(message.cuts).toEqual([{ kind: 'context', name: 'Contexto del proyecto' }])
    expect(message.text).toContain('[Contexto recortado.]')
    expect(message.text.length).toBeLessThan(context.length)
  })

  it('al pasar de la mitad del límite de trabajo se recortan primero los adjuntos', () => {
    const big = (n: number): string => 'x'.repeat(60) + '\n'.repeat(0) + '\n' + 'y'.repeat(n)
    const mention = Array.from({ length: 250 }, (_, i) => `const v${i} = ${'1'.repeat(40)}`).join(
      '\n'
    )
    // (16 384 × 0,75 − 1 024) × 0,5 ≈ 5 600 tokens ≈ 19 700 caracteres; el mencionado ocupa ~15 000.
    const message = buildJobMessage(
      input({
        contextTokens: 16_384,
        maxOutputTokens: 2048,
        systemTokens: 0,
        mentions: [{ name: 'src/a.ts', text: mention }],
        attachments: [{ name: 'grande.txt', text: big(20_000) }]
      })
    )
    expect(message.cuts.map((c) => c.kind)).toEqual(['attachment'])
    expect(message.text).toContain('const v249')
    expect(message.tokens).toBeLessThanOrEqual(workLimit(16_384, 2048) * START_BUDGET)

    const tight = buildJobMessage(
      input({
        contextTokens: 8192,
        maxOutputTokens: 2048,
        systemTokens: 0,
        mentions: [{ name: 'src/a.ts', text: mention }],
        attachments: [{ name: 'grande.txt', text: big(20_000) }]
      })
    )
    expect(tight.cuts.map((c) => c.kind)).toEqual(['mention', 'attachment'])
    // El mencionado sigue donde se cortó: la primera línea que falta.
    const next = /read_file\(src\/a\.ts, offset=(\d+)\)/.exec(tight.text)
    expect(next).not.toBeNull()
    const missing = Number(next![1])
    expect(tight.text).toContain(`const v${missing - 2} =`)
    expect(tight.text).not.toContain(`const v${missing - 1} =`)
    expect(tight.tokens).toBeLessThanOrEqual(workLimit(8192, 2048) * START_BUDGET)
  })

  it('en inglés', () => {
    const message = buildJobMessage(input({ locale: 'en', files: [] }))
    expect(message.text).toContain('## Job')
    expect(message.text).toContain('(no files yet)')
  })
})

describe('readMentions', () => {
  it('lee con el guardián y deja el motivo de los que no puede leer', async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'openclod-prompt-')))
    dirs.push(base)
    const project = join(base, 'p')
    mkdirSync(join(project, 'src'), { recursive: true })
    mkdirSync(join(base, '.claude'))
    writeFileSync(join(project, 'src/a.ts'), 'const a = 1\n')
    writeFileSync(join(project, '.env'), 'SECRETO=1\n')
    const guard = createGuard({
      root: project,
      allowedDirs: ['src'],
      claudeDir: join(base, '.claude')
    })
    const [ok, secret, missing] = await readMentions(guard, ['src/a.ts', '.env', 'src/no.ts'])
    expect(ok).toEqual({ name: 'src/a.ts', text: 'const a = 1\n' })
    expect(secret!.text).toBeNull()
    expect(secret!.reason).toBeTruthy()
    expect(missing!.text).toBeNull()
    const message = buildJobMessage(input({ mentions: [ok!, secret!] }))
    expect(message.text).not.toContain('SECRETO')
    expect(message.text).toContain('[No se puede leer:')
  })
})

import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { JobFile } from '../../../src/shared/local-ai'
import type { GitRun } from '../../../src/main/services/git'
import { listProjectFiles } from '../../../src/main/services/file-mentions'
import { createGuard } from '../../../src/main/services/local-ai/path-guard'
import { createSnapshots, sha256 } from '../../../src/main/services/local-ai/snapshots'
import {
  runTool,
  TOOL_DEFINITIONS,
  TOOL_NAMES,
  type ToolContext
} from '../../../src/main/services/local-ai/tools'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** Sin Git: el listado recorre la carpeta. */
const noGit: GitRun = async () => ({ ok: false, missing: true, message: '' })

function setup(options: { allowedDirs?: string[]; maxFiles?: number; room?: number } = {}): {
  project: string
  job: string
  ctx: ToolContext
} {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'openclod-tools-')))
  dirs.push(base)
  const project = join(base, 'proyecto')
  const claude = join(base, '.claude')
  const job = join(base, 'encargo')
  for (const d of ['src/models', 'tests', 'docs', 'node_modules/x']) {
    mkdirSync(join(project, d), { recursive: true })
  }
  mkdirSync(claude)
  writeFileSync(
    join(project, 'src/models/Cliente.ts'),
    'export interface Cliente {\r\n  id: string\r\n  nombre: string\r\n}\r\n'
  )
  writeFileSync(
    join(project, 'src/index.ts'),
    'export * from "./models/Cliente"\nconst a = 1\nconst a2 = 1\n'
  )
  writeFileSync(join(project, 'docs/leeme.md'), '# Proyecto\n\nCliente y más.\n')
  writeFileSync(join(project, '.env'), 'TOKEN=Cliente\n')
  writeFileSync(join(project, 'node_modules/x/index.js'), 'Cliente\n')
  const ctx: ToolContext = {
    guard: createGuard({
      root: project,
      allowedDirs: options.allowedDirs ?? ['src', 'tests'],
      claudeDir: claude
    }),
    snapshots: createSnapshots({ dir: job, root: project }),
    files: [] as JobFile[],
    maxFiles: options.maxFiles ?? 20,
    listFiles: () => listProjectFiles(project, claude, noGit),
    room: () => options.room ?? 100_000
  }
  return { project, job, ctx }
}

const read = (project: string, rel: string): string => readFileSync(join(project, rel), 'utf8')

describe('definiciones', () => {
  it('una por herramienta, con nombre y parámetros', () => {
    expect(TOOL_DEFINITIONS.map((d) => d.function.name)).toEqual([...TOOL_NAMES])
    for (const def of TOOL_DEFINITIONS) expect(def.function.parameters.type).toBe('object')
  })
})

describe('runTool', () => {
  it('herramienta desconocida y argumentos que no valen vuelven como error', async () => {
    const { ctx } = setup()
    const unknown = await runTool('run_command', { cmd: 'ls' }, ctx)
    expect(unknown.ok).toBe(false)
    expect(unknown.content).toContain('list_files')
    const bad = await runTool('read_file', { path: 3 }, ctx)
    expect(bad.ok).toBe(false)
    expect(bad.content).toContain('read_file')
    const missing = await runTool('write_file', { path: 'src/x.ts' }, ctx)
    expect(missing.ok).toBe(false)
  })

  it('list_files: todo, por patrón y por carpeta; sin secretos ni carpetas ignoradas', async () => {
    const { ctx } = setup()
    const all = await runTool('list_files', {}, ctx)
    expect(all.ok).toBe(true)
    expect(all.content.split('\n').sort()).toEqual([
      'docs/leeme.md',
      'src/index.ts',
      'src/models/Cliente.ts'
    ])
    // Sin `/`, el patrón vale para el nombre en cualquier carpeta.
    expect((await runTool('list_files', { glob: '*.ts' }, ctx)).content.split('\n').sort()).toEqual(
      ['src/index.ts', 'src/models/Cliente.ts']
    )
    expect((await runTool('list_files', { glob: 'src/*.ts' }, ctx)).content).toBe('src/index.ts')
    expect((await runTool('list_files', { dir: 'src/models/', glob: null }, ctx)).content).toBe(
      'src/models/Cliente.ts'
    )
    const none = await runTool('list_files', { glob: '*.py' }, ctx)
    expect(none).toMatchObject({ ok: true, content: 'Ningún archivo coincide.' })
  })

  it('list_files recorta a 300 con «… y N más»', async () => {
    const { project, ctx } = setup()
    for (let i = 0; i < 305; i++) writeFileSync(join(project, 'tests', `t${i}.ts`), '')
    const result = await runTool('list_files', { dir: 'tests' }, ctx)
    const lines = result.content.split('\n')
    expect(lines).toHaveLength(301)
    expect(lines[300]).toContain('5 más')
  })

  it('search: regex o texto, con ruta y línea; nunca en archivos con secretos', async () => {
    const { ctx } = setup()
    const result = await runTool('search', { pattern: 'Cliente' }, ctx)
    expect(result.content.split('\n').sort()).toEqual([
      'docs/leeme.md:3: Cliente y más.',
      'src/index.ts:1: export * from "./models/Cliente"',
      'src/models/Cliente.ts:1: export interface Cliente {'
    ])
    expect((await runTool('search', { pattern: 'a\\d = 1' }, ctx)).content).toBe(
      'src/index.ts:3: const a2 = 1'
    )
    // Una regex que no se puede compilar se busca como texto.
    expect((await runTool('search', { pattern: 'models/(', glob: 'src/**' }, ctx)).content).toBe(
      'Sin coincidencias.'
    )
    expect((await runTool('search', { pattern: 'TOKEN' }, ctx)).content).toBe('Sin coincidencias.')
  })

  it('read_file: líneas numeradas, tramos y avisos', async () => {
    const { project, ctx } = setup()
    const result = await runTool('read_file', { path: 'src/models/Cliente.ts' }, ctx)
    expect(result).toMatchObject({ ok: true, target: 'src/models/Cliente.ts' })
    expect(result.content).toBe(
      '[Líneas 1–4 de 4]\n     1\texport interface Cliente {\n     2\t  id: string\n     3\t  nombre: string\n     4\t}'
    )
    writeFileSync(
      join(project, 'docs/largo.md'),
      Array.from({ length: 500 }, (_, i) => `l${i + 1}`).join('\n')
    )
    const first = await runTool('read_file', { path: 'docs/largo.md' }, ctx)
    expect(first.content).toContain('   400\tl400')
    expect(first.content).toContain('[Líneas 1–400 de 500]')
    expect(first.content).toContain('Para seguir: read_file(docs/largo.md, offset=401)')
    const tail = await runTool('read_file', { path: 'docs/largo.md', offset: '499', limit: 5 }, ctx)
    expect(tail.content).toBe('[Líneas 499–500 de 500]\n   499\tl499\n   500\tl500')
    expect((await runTool('read_file', { path: 'docs/largo.md', offset: 900 }, ctx)).ok).toBe(false)
  })

  it('read_file por partes según la memoria libre', async () => {
    const { project, ctx } = setup({ room: 4000 })
    // Unas 1 200 líneas y 46 KB, como un tasks.md largo.
    const text = Array.from(
      { length: 1200 },
      (_, i) => `- [ ] Tarea ${i + 1}: repasar el texto de la sección`
    ).join('\n')
    expect(text.length).toBeGreaterThan(46_000)
    writeFileSync(join(project, 'docs/tasks.md'), text)

    const first = await runTool('read_file', { path: 'docs/tasks.md', limit: 2000 }, ctx)
    expect(first.ok).toBe(true)
    const header = /^\[Líneas 1–(\d+) de 1200\]\n/.exec(first.content)
    expect(header).not.toBeNull()
    const to = Number(header![1])
    expect(to).toBeGreaterThan(50)
    expect(to).toBeLessThan(400)
    // Cabe en el 60 % de la memoria libre.
    expect(first.content.length).toBeLessThanOrEqual(4000 * 0.6 * 3.5)
    expect(first.content).toContain(`Para seguir: read_file(docs/tasks.md, offset=${to + 1})`)

    const next = await runTool('read_file', { path: 'docs/tasks.md', offset: to + 1 }, ctx)
    expect(next.content.startsWith(`[Líneas ${to + 1}–`)).toBe(true)
    expect(next.content).toContain(`Tarea ${to + 1}:`)
    expect(next.content).not.toContain(`Tarea ${to}:`)

    const { project: other, ctx: full } = setup({ room: 0 })
    writeFileSync(join(other, 'docs/tasks.md'), text)
    const none = await runTool('read_file', { path: 'docs/tasks.md' }, full)
    expect(none.ok).toBe(true)
    expect(none.content).toContain('No queda memoria de trabajo para leer docs/tasks.md')
  })

  it('list_files y search se recortan a la memoria libre con «… y N más»', async () => {
    const { project, ctx } = setup({ room: 100 })
    for (let i = 0; i < 50; i++) {
      writeFileSync(join(project, 'tests', `t${i}.ts`), 'export const marca = 1\n')
    }
    const listed = (await runTool('list_files', { dir: 'tests' }, ctx)).content.split('\n')
    expect(listed.length).toBeLessThan(50)
    expect(listed.at(-1)).toBe(`… y ${51 - listed.length} más: afina el patrón.`)
    const found = (await runTool('search', { pattern: 'marca' }, ctx)).content.split('\n')
    expect(found.length).toBeLessThan(50)
    expect(found.at(-1)).toBe(`… y ${51 - found.length} más: afina el patrón.`)
  })

  it('read_file rechaza `.env` y permite `.env.example`', async () => {
    const { project, ctx } = setup()
    writeFileSync(join(project, '.env.example'), 'TOKEN=\n')
    const env = await runTool('read_file', { path: '.env' }, ctx)
    expect(env.ok).toBe(false)
    expect(env.content).toContain('secretos')
    expect((await runTool('read_file', { path: '.env.example' }, ctx)).ok).toBe(true)
  })

  it('write_file crea archivos y carpetas con su copia `absent`', async () => {
    const { project, ctx } = setup()
    const result = await runTool(
      'write_file',
      { path: 'src/models/Producto.ts', content: 'export interface Producto {}\n' },
      ctx
    )
    expect(result).toMatchObject({ ok: true, wrote: true, target: 'src/models/Producto.ts' })
    expect(read(project, 'src/models/Producto.ts')).toBe('export interface Producto {}\n')
    expect(ctx.files).toEqual([
      {
        path: 'src/models/Producto.ts',
        change: 'created',
        snapshot: 'absent',
        afterHash: sha256('export interface Producto {}\n')
      }
    ])
    await runTool('write_file', { path: 'tests/nuevo/a.test.ts', content: 'x' }, ctx)
    expect(ctx.files[1]).toMatchObject({ createdDir: 'tests/nuevo' })
  })

  it('write_file conserva los finales de línea y el BOM del original', async () => {
    const { project, ctx } = setup()
    await runTool(
      'write_file',
      { path: 'src/models/Cliente.ts', content: 'export interface Cliente {\n  id: number\n}\n' },
      ctx
    )
    expect(read(project, 'src/models/Cliente.ts')).toBe(
      'export interface Cliente {\r\n  id: number\r\n}\r\n'
    )
    expect(ctx.files[0]).toMatchObject({ change: 'modified' })
    writeFileSync(join(project, 'src/bom.ts'), '﻿const x = 1\n')
    await runTool('write_file', { path: 'src/bom.ts', content: 'const x = 2\n' }, ctx)
    expect(read(project, 'src/bom.ts')).toBe('﻿const x = 2\n')
  })

  it('write_file rechaza fuera de las carpetas permitidas sin tocar nada', async () => {
    const { project, ctx } = setup()
    const result = await runTool('write_file', { path: 'docs/leeme.md', content: 'x' }, ctx)
    expect(result.ok).toBe(false)
    expect(result.content).toContain('src/, tests/')
    expect(read(project, 'docs/leeme.md')).toBe('# Proyecto\n\nCliente y más.\n')
    expect((await runTool('write_file', { path: '../fuera.txt', content: 'x' }, ctx)).ok).toBe(
      false
    )
    expect((await runTool('write_file', { path: 'src/.env', content: 'x' }, ctx)).ok).toBe(false)
    expect(ctx.files).toEqual([])
  })

  it('respeta `maxFiles`, pero deja volver a tocar los mismos archivos', async () => {
    const { ctx } = setup({ maxFiles: 1 })
    expect((await runTool('write_file', { path: 'src/a.ts', content: '1' }, ctx)).ok).toBe(true)
    expect((await runTool('write_file', { path: 'src/a.ts', content: '2' }, ctx)).ok).toBe(true)
    const third = await runTool('write_file', { path: 'src/b.ts', content: '3' }, ctx)
    expect(third.ok).toBe(false)
    expect(third.content).toContain('máximo de 1 archivos')
    expect(ctx.files).toHaveLength(1)
  })

  it('edit_file: reemplazo exacto con CRLF y copia previa', async () => {
    const { project, job, ctx } = setup()
    const original = read(project, 'src/models/Cliente.ts')
    const result = await runTool(
      'edit_file',
      {
        path: 'src/models/Cliente.ts',
        old_string: '  id: string\n  nombre: string',
        new_string: '  id: string\n  nombre: string\n  email: string'
      },
      ctx
    )
    expect(result).toMatchObject({ ok: true, wrote: true })
    expect(read(project, 'src/models/Cliente.ts')).toBe(
      'export interface Cliente {\r\n  id: string\r\n  nombre: string\r\n  email: string\r\n}\r\n'
    )
    expect(readFileSync(join(job, 'snap', sha256(original)), 'utf8')).toBe(original)
    expect(ctx.files[0]?.afterHash).toBe(sha256(read(project, 'src/models/Cliente.ts')))
  })

  it('edit_file sin coincidencia o con varias falla sin tocar el archivo', async () => {
    const { project, ctx } = setup()
    const before = read(project, 'src/index.ts')
    const none = await runTool(
      'edit_file',
      { path: 'src/index.ts', old_string: 'const b', new_string: 'const c' },
      ctx
    )
    expect(none.ok).toBe(false)
    expect(none.content).toContain('No se encuentra')
    const many = await runTool(
      'edit_file',
      { path: 'src/index.ts', old_string: ' = 1', new_string: ' = 2' },
      ctx
    )
    expect(many.ok).toBe(false)
    expect(many.content).toContain('2 veces')
    expect(read(project, 'src/index.ts')).toBe(before)
    expect(ctx.files).toEqual([])

    const all = await runTool(
      'edit_file',
      { path: 'src/index.ts', old_string: ' = 1', new_string: ' = $&2', replace_all: true },
      ctx
    )
    expect(all).toMatchObject({ ok: true, content: 'src/index.ts editado (2 cambios).' })
    expect(read(project, 'src/index.ts')).toBe(
      'export * from "./models/Cliente"\nconst a = $&2\nconst a2 = $&2\n'
    )
  })

  it('edit_file pide write_file si el archivo no existe', async () => {
    const { ctx } = setup()
    const result = await runTool(
      'edit_file',
      { path: 'src/no.ts', old_string: 'a', new_string: 'b' },
      ctx
    )
    expect(result.ok).toBe(false)
    expect(result.content).toContain('write_file')
  })
})

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import picomatch from 'picomatch'
import { z } from 'zod'
import type { JobFile, ToolName } from '../../../shared/local-ai'
import { t } from '../../i18n'
import { isSecretName } from '../file-access'
import type { ToolDefinition } from './openai-client'
import { MAX_FILE_BYTES, type PathGuard } from './path-guard'
import { charsFor } from './prompt'
import { sha256, type Snapshots } from './snapshots'

/**
 * Las cinco herramientas del Delineante: listar, buscar y leer archivos del proyecto, y crearlos o
 * editarlos dentro de las carpetas permitidas. Cada llamada pasa por el guardián, guarda la copia
 * antes de la primera escritura y devuelve un texto para el modelo; nunca lanza.
 */

export const TOOL_NAMES: readonly ToolName[] = [
  'list_files',
  'search',
  'read_file',
  'write_file',
  'edit_file'
]

const LIST_MAX = 300
const SEARCH_MAX = 100
const READ_LINES = 400
const READ_LINES_MAX = 2000
const LINE_MAX_CHARS = 2000
const SEARCH_LINE_CHARS = 200
const SEARCH_BATCH = 32
/** Parte de la memoria libre que puede ocupar una lectura, y un listado o una búsqueda. */
const READ_ROOM = 0.6
const LIST_ROOM = 0.3
/** Caracteres reservados para la cabecera y la nota de cómo seguir. */
const READ_FRAME_CHARS = 120

const PathArg = z.string().min(1).max(500)

const ARG_SCHEMAS = {
  list_files: z.object({
    glob: z.string().min(1).max(300).nullish(),
    dir: z.string().max(300).nullish()
  }),
  search: z.object({
    pattern: z.string().min(1).max(500),
    glob: z.string().min(1).max(300).nullish()
  }),
  read_file: z.object({
    path: PathArg,
    offset: z.coerce.number().int().min(1).nullish(),
    limit: z.coerce.number().int().min(1).max(READ_LINES_MAX).nullish()
  }),
  write_file: z.object({ path: PathArg, content: z.string().max(MAX_FILE_BYTES) }),
  edit_file: z.object({
    path: PathArg,
    old_string: z.string().min(1),
    new_string: z.string(),
    replace_all: z.boolean().nullish()
  })
} satisfies Record<ToolName, z.ZodType>

export const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'list_files',
      description: 'List project files whose path matches a glob (relative to dir, if given).',
      parameters: {
        type: 'object',
        properties: {
          glob: { type: 'string', description: 'Glob such as "src/**/*.ts". Default: all files.' },
          dir: { type: 'string', description: 'Folder to list, relative to the project root.' }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'search',
      description: 'Search file contents for a regular expression or plain text.',
      parameters: {
        type: 'object',
        properties: {
          pattern: { type: 'string', description: 'Regular expression or plain text.' },
          glob: { type: 'string', description: 'Only search files matching this glob.' }
        },
        required: ['pattern']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description:
        'Read a text file with numbered lines. Long files come in parts: use offset to continue.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Path relative to the project root.' },
          offset: { type: 'integer', description: 'First line to read (1-based).' },
          limit: { type: 'integer', description: `Number of lines. Default: ${READ_LINES}.` }
        },
        required: ['path']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description: 'Create a file or replace its whole content. Only in the allowed folders.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Path relative to the project root.' },
          content: { type: 'string', description: 'Full content of the file.' }
        },
        required: ['path', 'content']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'edit_file',
      description:
        'Replace an exact text in a file. old_string must appear once unless replace_all is true.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Path relative to the project root.' },
          old_string: { type: 'string', description: 'Exact text to replace.' },
          new_string: { type: 'string', description: 'Replacement text.' },
          replace_all: { type: 'boolean', description: 'Replace every occurrence.' }
        },
        required: ['path', 'old_string', 'new_string']
      }
    }
  }
]

export interface ToolContext {
  guard: PathGuard
  snapshots: Snapshots
  /** Archivos que ha tocado el encargo; las escrituras añaden los nuevos. */
  files: JobFile[]
  /** Archivos distintos que puede tocar el encargo. */
  maxFiles: number
  /** Archivos del proyecto, relativos y con `/`. */
  listFiles(): Promise<string[]>
  /** Tokens libres en la memoria de trabajo para el resultado. */
  room(): number
}

export interface ToolOutcome {
  ok: boolean
  /** Lo que vuelve al modelo. */
  content: string
  /** Ruta o patrón sobre el que actuó. */
  target?: string
  /** Se escribió un archivo. */
  wrote?: boolean
}

const fail = (content: string, target?: string): ToolOutcome => ({ ok: false, content, target })

export function isToolName(name: string): name is ToolName {
  return (TOOL_NAMES as readonly string[]).includes(name)
}

/* ── Texto: finales de línea y BOM ── */

const BOM = '﻿'

interface TextShape {
  bom: boolean
  eol: '\n' | '\r\n'
}

function shapeOf(text: string): TextShape {
  const crlf = text.match(/\r\n/g)?.length ?? 0
  const lf = (text.match(/\n/g)?.length ?? 0) - crlf
  return { bom: text.startsWith(BOM), eol: crlf > lf ? '\r\n' : '\n' }
}

const toLf = (text: string): string => text.replace(/\r\n/g, '\n')

/** `text` (con `\n` o `\r\n`) con los finales de línea y el BOM de `shape`. */
function withShape(text: string, shape: TextShape): string {
  const body = toLf(text.startsWith(BOM) ? text.slice(1) : text)
  return (shape.bom ? BOM : '') + (shape.eol === '\r\n' ? body.replace(/\n/g, '\r\n') : body)
}

function lines(text: string): string[] {
  const body = toLf(text.startsWith(BOM) ? text.slice(1) : text)
  if (body === '') return []
  const all = body.split('\n')
  if (all[all.length - 1] === '') all.pop()
  return all
}

const countLines = (text: string): number => lines(text).length

/** Las primeras filas de `rows` que caben en `chars`, contando el salto de cada una. */
function fitting(rows: readonly string[], chars: number): string[] {
  const kept: string[] = []
  let used = 0
  for (const row of rows) {
    used += row.length + 1
    if (used > chars) break
    kept.push(row)
  }
  return kept
}

const moreLine = (n: number): string => t('… y {n} más: afina el patrón.', { n })

/* ── Herramientas ── */

function globMatcher(glob: string): (path: string) => boolean {
  return picomatch(glob, { dot: true, basename: !glob.includes('/') })
}

function hidden(path: string): boolean {
  return isSecretName(path) || path.split('/').some((part) => part.toLowerCase() === '.git')
}

async function listFiles(
  args: z.infer<(typeof ARG_SCHEMAS)['list_files']>,
  ctx: ToolContext
): Promise<ToolOutcome> {
  const glob = args.glob ?? '**/*'
  const dir = (args.dir ?? '')
    .replace(/\\/g, '/')
    .replace(/^\.\/?/, '')
    .replace(/\/+$/, '')
  const prefix = dir === '' ? '' : `${dir}/`
  const match = globMatcher(glob)
  const found = (await ctx.listFiles()).filter(
    (path) => !hidden(path) && path.startsWith(prefix) && match(path.slice(prefix.length))
  )
  const target = prefix + glob
  if (found.length === 0) return { ok: true, content: t('Ningún archivo coincide.'), target }
  const shown = fitting(found.slice(0, LIST_MAX), charsFor(ctx.room() * LIST_ROOM))
  const rest = found.length - shown.length
  const content = [...shown, ...(rest > 0 ? [moreLine(rest)] : [])].join('\n')
  return { ok: true, content, target }
}

function searchRegex(pattern: string): RegExp {
  try {
    return new RegExp(pattern)
  } catch {
    return new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  }
}

async function search(
  args: z.infer<(typeof ARG_SCHEMAS)['search']>,
  ctx: ToolContext
): Promise<ToolOutcome> {
  const regex = searchRegex(args.pattern)
  const match = args.glob ? globMatcher(args.glob) : (): boolean => true
  const candidates = (await ctx.listFiles()).filter((path) => !hidden(path) && match(path))
  const results: string[] = []
  let truncated = false
  for (let i = 0; i < candidates.length && !truncated; i += SEARCH_BATCH) {
    const batch = candidates.slice(i, i + SEARCH_BATCH)
    const texts = await Promise.all(
      batch.map(async (path) => {
        const checked = await ctx.guard.read(path)
        if (!checked.ok) return null
        return readFile(checked.abs, 'utf8').catch(() => null)
      })
    )
    batch.forEach((path, index) => {
      const text = texts[index]
      if (truncated || text == null) return
      lines(text).forEach((line, n) => {
        if (truncated || !regex.test(line)) return
        if (results.length >= SEARCH_MAX) {
          truncated = true
          return
        }
        results.push(`${path}:${n + 1}: ${line.trim().slice(0, SEARCH_LINE_CHARS)}`)
      })
    })
  }
  const target = args.pattern
  if (results.length === 0) return { ok: true, content: t('Sin coincidencias.'), target }
  const shown = fitting(results, charsFor(ctx.room() * LIST_ROOM))
  const rest = results.length - shown.length
  const content = [
    ...shown,
    ...(rest > 0 ? [moreLine(rest)] : []),
    ...(truncated ? [t('(se para en {n} coincidencias)', { n: SEARCH_MAX })] : [])
  ].join('\n')
  return { ok: true, content, target }
}

async function readTool(
  args: z.infer<(typeof ARG_SCHEMAS)['read_file']>,
  ctx: ToolContext
): Promise<ToolOutcome> {
  const checked = await ctx.guard.read(args.path)
  if (!checked.ok) return fail(checked.reason, args.path)
  const all = lines(await readFile(checked.abs, 'utf8'))
  const target = checked.rel
  if (all.length === 0) return { ok: true, content: t('(archivo vacío)'), target }
  const start = (args.offset ?? 1) - 1
  if (start >= all.length) {
    return fail(t('{path} tiene {n} líneas.', { path: checked.rel, n: all.length }), target)
  }
  // Lo pedido, recortado a lo que cabe en la memoria libre.
  const wanted = all
    .slice(start, start + (args.limit ?? READ_LINES))
    .map((line, i) => `${String(start + i + 1).padStart(6)}\t${line.slice(0, LINE_MAX_CHARS)}`)
  const rows = fitting(wanted, charsFor(ctx.room() * READ_ROOM) - READ_FRAME_CHARS)
  if (rows.length === 0) {
    return {
      ok: true,
      content: t(
        'No queda memoria de trabajo para leer {path} ahora. Sigue con lo que ya tienes y vuelve a leerlo después: los resultados viejos se irán liberando.',
        { path: target }
      ),
      target
    }
  }
  const end = start + rows.length
  const header = t('[Líneas {from}–{to} de {n}]', { from: start + 1, to: end, n: all.length })
  const next =
    end < all.length
      ? [t('Para seguir: read_file({path}, offset={next})', { path: target, next: end + 1 })]
      : []
  return { ok: true, content: [header, ...rows, ...next].join('\n'), target }
}

/** Comprueba el tope de archivos, guarda la copia y escribe. */
async function commit(
  ctx: ToolContext,
  rel: string,
  abs: string,
  content: string
): Promise<ToolOutcome | null> {
  const known = ctx.files.some((f) => f.path === rel)
  if (!known && ctx.files.length >= ctx.maxFiles) {
    return fail(
      t('Este encargo ya ha tocado el máximo de {n} archivos; no puede tocar más.', {
        n: ctx.maxFiles
      }),
      rel
    )
  }
  const data = Buffer.from(content, 'utf8')
  if (data.length > MAX_FILE_BYTES) {
    return fail(t('{path} pasa de 1 MB: no se permite.', { path: rel }), rel)
  }
  const entry = await ctx.snapshots.capture(ctx.files, rel)
  await mkdir(dirname(abs), { recursive: true })
  await writeFile(abs, data)
  entry.afterHash = sha256(data)
  return null
}

async function writeTool(
  args: z.infer<(typeof ARG_SCHEMAS)['write_file']>,
  ctx: ToolContext
): Promise<ToolOutcome> {
  const checked = await ctx.guard.write(args.path)
  if (!checked.ok) return fail(checked.reason, args.path)
  const content = checked.exists
    ? withShape(args.content, shapeOf(await readFile(checked.abs, 'utf8')))
    : args.content
  const refused = await commit(ctx, checked.rel, checked.abs, content)
  if (refused) return refused
  const n = countLines(content)
  const message = checked.exists
    ? t('{path} reemplazado ({n} líneas).', { path: checked.rel, n })
    : t('{path} creado ({n} líneas).', { path: checked.rel, n })
  return { ok: true, content: message, target: checked.rel, wrote: true }
}

async function editTool(
  args: z.infer<(typeof ARG_SCHEMAS)['edit_file']>,
  ctx: ToolContext
): Promise<ToolOutcome> {
  const checked = await ctx.guard.write(args.path)
  if (!checked.ok) return fail(checked.reason, args.path)
  const rel = checked.rel
  if (!checked.exists) {
    return fail(t('No existe el archivo {path}: créalo con write_file.', { path: rel }), rel)
  }
  const original = await readFile(checked.abs, 'utf8')
  const shape = shapeOf(original)
  const text = toLf(shape.bom ? original.slice(1) : original)
  const search = toLf(args.old_string)
  const replacement = toLf(args.new_string)
  if (search === replacement) {
    return fail(t('old_string y new_string son iguales: no hay nada que cambiar.'), rel)
  }
  const count = text.split(search).length - 1
  if (count === 0) {
    return fail(
      t('No se encuentra old_string en {path}. Vuelve a leer el archivo y copia el texto exacto.', {
        path: rel
      }),
      rel
    )
  }
  if (count > 1 && !args.replace_all) {
    return fail(
      t(
        'old_string aparece {n} veces en {path}: añade más contexto para que sea único o usa replace_all.',
        { n: count, path: rel }
      ),
      rel
    )
  }
  const at = text.indexOf(search)
  const edited = args.replace_all
    ? text.split(search).join(replacement)
    : text.slice(0, at) + replacement + text.slice(at + search.length)
  const refused = await commit(ctx, rel, checked.abs, withShape(edited, shape))
  if (refused) return refused
  return {
    ok: true,
    content: t('{path} editado ({n} cambios).', { path: rel, n: args.replace_all ? count : 1 }),
    target: rel,
    wrote: true
  }
}

const HANDLERS: {
  [K in ToolName]: (
    args: z.infer<(typeof ARG_SCHEMAS)[K]>,
    ctx: ToolContext
  ) => Promise<ToolOutcome>
} = {
  list_files: listFiles,
  search,
  read_file: readTool,
  write_file: writeTool,
  edit_file: editTool
}

/** Ejecuta la herramienta `name` con `args` ya leídos del JSON. */
export async function runTool(name: string, args: unknown, ctx: ToolContext): Promise<ToolOutcome> {
  if (!isToolName(name)) {
    return fail(
      t('La herramienta {name} no existe. Usa una de estas: {tools}.', {
        name,
        tools: TOOL_NAMES.join(', ')
      })
    )
  }
  const parsed = ARG_SCHEMAS[name].safeParse(args ?? {})
  if (!parsed.success) {
    return fail(
      t('Argumentos no válidos para {name}: {detail}', {
        name,
        detail: z.prettifyError(parsed.error)
      })
    )
  }
  try {
    // `parsed.data` ya tiene la forma del esquema de `name`.
    const handler = HANDLERS[name] as (args: unknown, ctx: ToolContext) => Promise<ToolOutcome>
    return await handler(parsed.data, ctx)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    return fail(t('La herramienta {name} ha fallado: {detail}', { name, detail }))
  }
}

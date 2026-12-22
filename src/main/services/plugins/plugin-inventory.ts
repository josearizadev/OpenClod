import type { Dirent } from 'node:fs'
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { basename, extname, join, resolve } from 'node:path'
import {
  PLUGIN_DESCRIPTION_MAX,
  PLUGIN_NAME_MAX,
  type PluginInventory
} from '../../../shared/plugins'
import { isInside } from '../paths'
import { cleanText } from './plugin-parse'

/**
 * Lo que incluye un plugin, leído de su carpeta en solo lectura: la de instalación si está
 * instalado o la de la copia local del marketplace si aún no. Lista blanca: de los `.md` solo
 * se miran los nombres; de los JSON (manifiesto, hooks, servidores MCP y LSP) solo las claves,
 * nunca comandos, `env`, `args` ni `headers`. Nada sale de `root`, ni siguiendo enlaces.
 */

/** Tamaño máximo de un JSON que se lee; los más grandes se omiten. */
export const INVENTORY_FILE_MAX = 256 * 1024
/** Entradas que se miran por carpeta y nombres por grupo. */
export const INVENTORY_ENTRIES_MAX = 500

const MANIFEST = join('.claude-plugin', 'plugin.json')
const SKILL_FILE = 'SKILL.md'
const KEY = /^[A-Za-z0-9_][\w.:-]{0,99}$/

type Json = Record<string, unknown>

const EMPTY: PluginInventory = {
  commands: [],
  skills: [],
  agents: [],
  hooks: [],
  mcpServers: [],
  lsp: false,
  known: false
}

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Una ruta o una lista de rutas del manifiesto; lo demás se ignora. */
function paths(value: unknown): string[] {
  const list = Array.isArray(value) ? value : [value]
  return list.filter((p): p is string => typeof p === 'string' && p.trim() !== '')
}

class Names {
  readonly items: string[] = []

  add(raw: string): void {
    if (this.items.length >= INVENTORY_ENTRIES_MAX) return
    const name = cleanText(raw, PLUGIN_NAME_MAX)
    if (name && !this.items.includes(name)) this.items.push(name)
  }

  sorted(): string[] {
    return [...this.items].sort((a, b) => a.localeCompare(b))
  }
}

class Reader {
  constructor(
    private readonly root: string,
    readonly dir: string
  ) {}

  /** Ruta real si existe y queda dentro de la raíz. */
  async safe(path: string): Promise<string | null> {
    try {
      const real = await realpath(path)
      return isInside(real, this.root) ? real : null
    } catch {
      return null
    }
  }

  async kind(path: string): Promise<{ real: string; file: boolean; dir: boolean } | null> {
    const real = await this.safe(path)
    if (!real) return null
    try {
      const info = await stat(real)
      return { real, file: info.isFile(), dir: info.isDirectory() }
    } catch {
      return null
    }
  }

  /** Entradas de una carpeta (como mucho `INVENTORY_ENTRIES_MAX`) que no se salen de la raíz. */
  async entries(
    path: string
  ): Promise<{ name: string; real: string; file: boolean; dir: boolean }[]> {
    const real = await this.safe(path)
    if (!real) return []
    let list: Dirent[]
    try {
      list = await readdir(real, { withFileTypes: true })
    } catch {
      return []
    }
    const out: { name: string; real: string; file: boolean; dir: boolean }[] = []
    for (const entry of list.slice(0, INVENTORY_ENTRIES_MAX)) {
      const info = await this.kind(join(real, entry.name))
      if (info) out.push({ name: entry.name, ...info })
    }
    return out
  }

  /** JSON de la lista blanca: extensión `.json`, dentro de la raíz y no más de 256 kB. */
  async json(path: string): Promise<unknown> {
    if (extname(path).toLowerCase() !== '.json') return undefined
    const info = await this.kind(path)
    if (!info?.file) return undefined
    try {
      if ((await stat(info.real)).size > INVENTORY_FILE_MAX) return undefined
      return JSON.parse(await readFile(info.real, 'utf8')) as unknown
    } catch {
      return undefined
    }
  }

  /** Ruta del manifiesto, relativa a la carpeta del plugin. */
  resolve(path: string): string {
    return resolve(this.dir, path)
  }
}

/** `commands/` y `agents/`: nombres de los `.md` de las carpetas, o de los archivos sueltos. */
async function markdownNames(reader: Reader, sources: string[]): Promise<string[]> {
  const names = new Names()
  for (const source of sources) {
    const info = await reader.kind(source)
    if (!info) continue
    const files = info.dir
      ? (await reader.entries(info.real)).filter((e) => e.file).map((e) => e.name)
      : info.file
        ? [basename(source)]
        : []
    for (const file of files) {
      if (extname(file).toLowerCase() === '.md') names.add(basename(file, extname(file)))
    }
  }
  return names.sorted()
}

/** `skills/`: carpetas con `SKILL.md`; una ruta del manifiesto también puede ser la skill. */
async function skillNames(reader: Reader, sources: string[]): Promise<string[]> {
  const names = new Names()
  const hasSkill = async (dir: string): Promise<boolean> =>
    (await reader.kind(join(dir, SKILL_FILE)))?.file === true
  for (const source of sources) {
    const info = await reader.kind(source)
    if (!info?.dir) continue
    if (await hasSkill(info.real)) {
      names.add(basename(info.real))
      continue
    }
    for (const entry of await reader.entries(info.real)) {
      if (entry.dir && (await hasSkill(entry.real))) names.add(entry.name)
    }
  }
  return names.sorted()
}

/**
 * Claves de un JSON cuyo valor cumple `accept`. Si las envuelve `wrapper` (`{ hooks: {…} }`,
 * `{ mcpServers: {…} }`), se toman las de dentro.
 */
function keysOf(value: unknown, wrapper: string, accept: (v: unknown) => boolean): string[] {
  if (!isObject(value)) return []
  const inner = isObject(value[wrapper]) ? value[wrapper] : value
  return Object.keys(inner).filter((key) => KEY.test(key) && accept(inner[key]))
}

/**
 * Claves de los archivos por defecto y de lo que declara el manifiesto, que puede ser una ruta a
 * un JSON, un objeto en línea o una lista de ambos.
 */
async function jsonKeys(
  reader: Reader,
  defaultFile: string,
  declared: unknown,
  wrapper: string,
  accept: (v: unknown) => boolean
): Promise<string[]> {
  const names = new Names()
  const sources: unknown[] = [await reader.json(join(reader.dir, defaultFile))]
  for (const item of Array.isArray(declared) ? declared : [declared]) {
    sources.push(typeof item === 'string' ? await reader.json(reader.resolve(item)) : item)
  }
  for (const source of sources) for (const key of keysOf(source, wrapper, accept)) names.add(key)
  return names.items
}

export async function readInventory(dir: string, root: string): Promise<PluginInventory> {
  let rootReal: string
  try {
    rootReal = await realpath(root)
  } catch {
    return { ...EMPTY }
  }
  const probe = new Reader(rootReal, dir)
  const base = await probe.kind(dir)
  if (!base?.dir) return { ...EMPTY }
  const reader = new Reader(rootReal, base.real)

  const manifestRaw = await reader.json(join(base.real, MANIFEST))
  const manifest: Json = isObject(manifestRaw) ? manifestRaw : {}
  const declared = (key: string): string[] => paths(manifest[key]).map((p) => reader.resolve(p))

  const [commands, agents, skills, hooks, mcpServers, lspServers] = await Promise.all([
    markdownNames(reader, [join(base.real, 'commands'), ...declared('commands')]),
    markdownNames(reader, [join(base.real, 'agents'), ...declared('agents')]),
    skillNames(reader, [join(base.real, 'skills'), ...declared('skills')]),
    jsonKeys(reader, join('hooks', 'hooks.json'), manifest.hooks, 'hooks', Array.isArray),
    jsonKeys(reader, '.mcp.json', manifest.mcpServers, 'mcpServers', isObject),
    jsonKeys(reader, '.lsp.json', manifest.lspServers, 'lspServers', isObject)
  ])

  return { commands, skills, agents, hooks, mcpServers, lsp: lspServers.length > 0, known: true }
}

/** Descripción del manifiesto (`.claude-plugin/plugin.json`), recortada; sin salir de `dir`. */
export async function readManifestDescription(dir: string): Promise<string | undefined> {
  let real: string
  try {
    real = await realpath(dir)
  } catch {
    return undefined
  }
  const manifest = await new Reader(real, real).json(join(real, MANIFEST))
  return isObject(manifest) ? cleanText(manifest.description, PLUGIN_DESCRIPTION_MAX) : undefined
}

import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { PluginIdSchema, type AvailablePlugin } from '../../../shared/plugins'

/**
 * Copia del catálogo de Explorar en los datos de OpenClod (nunca en la carpeta de Claude Code).
 * Al abrir la app se enseña al momento y se renueva por detrás. Es un archivo propio, pero se lee
 * igual de tolerante: entrada rara → fuera; archivo raro → como si no hubiera.
 */

export const CATALOG_VERSION = 1
const CATALOG_FILE_MAX = 64 * 1024 * 1024

export interface SavedCatalog {
  fetchedAt: number
  plugins: AvailablePlugin[]
}

function isPlugin(value: unknown): value is AvailablePlugin {
  if (typeof value !== 'object' || value === null) return false
  const p = value as Partial<AvailablePlugin>
  return (
    PluginIdSchema.safeParse(p.id).success &&
    typeof p.name === 'string' &&
    typeof p.marketplace === 'string' &&
    typeof p.installed === 'boolean' &&
    typeof p.official === 'boolean' &&
    typeof p.source === 'object' &&
    p.source !== null &&
    typeof (p.source as { kind?: unknown }).kind === 'string'
  )
}

export function parseSavedCatalog(text: string): SavedCatalog | null {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof raw !== 'object' || raw === null) return null
  const obj = raw as { version?: unknown; fetchedAt?: unknown; plugins?: unknown }
  if (obj.version !== CATALOG_VERSION || !Array.isArray(obj.plugins)) return null
  if (typeof obj.fetchedAt !== 'number' || !Number.isFinite(obj.fetchedAt)) return null
  const plugins = obj.plugins.filter(isPlugin)
  return plugins.length > 0 ? { fetchedAt: obj.fetchedAt, plugins } : null
}

export async function readSavedCatalog(file: string): Promise<SavedCatalog | null> {
  try {
    if ((await stat(file)).size > CATALOG_FILE_MAX) return null
    return parseSavedCatalog(await readFile(file, 'utf8'))
  } catch {
    return null
  }
}

/** Escribe a un temporal y lo renombra: nunca queda un archivo a medias. */
export async function saveCatalog(file: string, catalog: SavedCatalog): Promise<void> {
  const tmp = `${file}.${process.pid}.tmp`
  try {
    await mkdir(dirname(file), { recursive: true })
    await writeFile(tmp, JSON.stringify({ version: CATALOG_VERSION, ...catalog }), 'utf8')
    await rename(tmp, file)
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => undefined)
    throw error
  }
}

import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import {
  BUILTIN_MARKETPLACE,
  PLUGIN_CATEGORY_MAX,
  PLUGIN_NAME_MAX,
  PLUGIN_URL_MAX,
  PLUGIN_VERSION_MAX,
  type PluginMeta,
  type PluginReview
} from '../../../shared/plugins'
import { cleanText } from './plugin-parse'

/**
 * Datos de presentación de los plugins disponibles que `plugin list --available` no da: autor,
 * categoría, web, documentación, fecha y revisión. Se leen en solo lectura de dos sitios:
 *
 * - `<marketplace>/.claude-plugin/marketplace.json`, la copia local de cada marketplace.
 * - `plugins/plugin-directory-cache-v2.json`, la caché que guarda Claude Code del directorio de
 *   Anthropic. No tiene formato documentado: se lee con lista blanca y, si cambia, no sale nada.
 *
 * Funciones que nunca lanzan. Las claves de los mapas son ids `nombre@marketplace`.
 */

/** Los archivos más grandes se omiten. */
export const META_FILE_MAX = 32 * 1024 * 1024
const MARKETPLACE_MANIFEST = join('.claude-plugin', 'marketplace.json')
export const DIRECTORY_CACHE = 'plugin-directory-cache-v2.json'

type Json = Record<string, unknown>

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Solo `https:` o `http:`, sin credenciales en la URL. */
export function safeUrl(value: unknown): string | undefined {
  const text = cleanText(value, PLUGIN_URL_MAX)
  if (!text) return undefined
  try {
    const url = new URL(text)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined
    if (url.username || url.password) return undefined
    return url.href
  } catch {
    return undefined
  }
}

/** Fecha ISO válida, normalizada. */
function isoDate(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 40) return undefined
  const time = Date.parse(value)
  return Number.isNaN(time) ? undefined : new Date(time).toISOString()
}

/** Categoría en minúsculas y sin adornos: «Development» y «development» son la misma. */
function category(value: unknown): string | undefined {
  return cleanText(value, PLUGIN_CATEGORY_MAX)?.toLocaleLowerCase()
}

/** `author` es un texto o `{ name, email, url }`: solo el nombre, nunca el correo. */
function authorName(value: unknown): string | undefined {
  if (typeof value === 'string') return cleanText(value.replace(/<[^>]*>/g, ''), PLUGIN_NAME_MAX)
  return isObject(value) ? cleanText(value.name, PLUGIN_NAME_MAX) : undefined
}

/** Quita las claves `undefined` para no ensuciar el objeto. */
function compact(meta: PluginMeta): PluginMeta {
  const out: PluginMeta = {}
  for (const [key, value] of Object.entries(meta) as [keyof PluginMeta, string | undefined][])
    if (value !== undefined) (out as Record<string, string>)[key] = value
  return out
}

/** `marketplace.json` → metadatos de sus plugins, por id. */
export function parseMarketplaceMeta(raw: unknown, marketplace: string): Map<string, PluginMeta> {
  const out = new Map<string, PluginMeta>()
  if (!isObject(raw) || !Array.isArray(raw.plugins)) return out
  for (const entry of raw.plugins) {
    if (!isObject(entry)) continue
    const name = cleanText(entry.name, PLUGIN_NAME_MAX)
    if (!name) continue
    const meta = compact({
      displayName: cleanText(entry.displayName, PLUGIN_NAME_MAX),
      author: authorName(entry.author),
      category: category(entry.category),
      homepage: safeUrl(entry.homepage),
      version: cleanText(entry.version, PLUGIN_VERSION_MAX)
    })
    if (Object.keys(meta).length > 0) out.set(`${name}@${marketplace}`, meta)
  }
  return out
}

function review(listing: Json): PluginReview | undefined {
  const checks = listing.checks
  if (!isObject(checks) || !isObject(checks.review)) return undefined
  const { state, by } = checks.review
  if (state !== 'done' || !isObject(by)) return undefined
  return by.type === 'anthropic' || by.type === 'partner' ? by.type : undefined
}

/**
 * Caché del directorio de Anthropic → metadatos por id. `entryNames` da el nombre con el que el
 * CLI lista cada ficha (`superpowers@anthropic-plugin-directory`).
 */
export function parseDirectoryMeta(raw: unknown): Map<string, PluginMeta> {
  const out = new Map<string, PluginMeta>()
  if (!isObject(raw) || !Array.isArray(raw.listings) || !isObject(raw.entryNames)) return out
  const names = raw.entryNames
  for (const listing of raw.listings) {
    if (!isObject(listing) || typeof listing.id !== 'string') continue
    const name = cleanText(names[listing.id], PLUGIN_NAME_MAX)
    if (!name) continue
    const release = isObject(listing.release) ? listing.release : {}
    const links = isObject(listing.links) ? listing.links : {}
    const publisher = isObject(listing.publisher) ? listing.publisher : {}
    const displayName = cleanText(listing.name, PLUGIN_NAME_MAX)
    const meta = compact({
      // Si es el mismo nombre, no aporta nada.
      displayName: displayName !== name ? displayName : undefined,
      author: cleanText(publisher.name, PLUGIN_NAME_MAX),
      documentation: safeUrl(links.documentation),
      homepage: safeUrl(links.homepage),
      version: cleanText(release.version, PLUGIN_VERSION_MAX),
      updatedAt: isoDate(listing.updated_time),
      reviewed: review(listing)
    })
    if (Object.keys(meta).length > 0) out.set(`${name}@${BUILTIN_MARKETPLACE}`, meta)
  }
  return out
}

async function readJson(path: string): Promise<unknown> {
  try {
    const info = await stat(path)
    if (!info.isFile() || info.size > META_FILE_MAX) return undefined
    return JSON.parse(await readFile(path, 'utf8')) as unknown
  } catch {
    return undefined
  }
}

export interface CatalogMetaSources {
  /** Marketplaces con su copia local. */
  marketplaces: readonly { name: string; installLocation?: string }[]
  /** `<carpeta de Claude Code>/plugins`, donde está la caché del directorio. */
  pluginsDir?: string
}

/** Todo junto; lo del marketplace tiene prioridad sobre lo del directorio. */
export async function readCatalogMeta(
  sources: CatalogMetaSources
): Promise<Map<string, PluginMeta>> {
  const out = new Map<string, PluginMeta>()
  if (sources.pluginsDir) {
    const directory = parseDirectoryMeta(await readJson(join(sources.pluginsDir, DIRECTORY_CACHE)))
    for (const [id, meta] of directory) out.set(id, meta)
  }
  const local = await Promise.all(
    sources.marketplaces
      .filter((m) => m.installLocation)
      .map(async (m) =>
        parseMarketplaceMeta(await readJson(join(m.installLocation!, MARKETPLACE_MANIFEST)), m.name)
      )
  )
  for (const map of local) for (const [id, meta] of map) out.set(id, { ...out.get(id), ...meta })
  return out
}

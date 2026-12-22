import { z } from 'zod'

/**
 * Plugins de Claude Code. OpenClod no los gestiona por su cuenta: el main ejecuta
 * `claude plugin …` y convierte su salida en estos tipos.
 */

/**
 * `nombre@marketplace`: letras, números, `.`, `_`, `-`; nada de espacios ni `/`. Cada parte
 * empieza por letra, número o `_`, para que el CLI nunca lo tome por una opción.
 */
export const PluginIdSchema = z.string().regex(/^\w[\w.-]{0,99}@\w[\w.-]{0,99}$/)
export const MarketplaceNameSchema = z.string().regex(/^\w[\w.-]{0,99}$/)

/** Marketplace oficial de Anthropic (se añade con `anthropics/claude-plugins-official`). */
export const OFFICIAL_MARKETPLACE = 'claude-plugins-official'
/** Directorio de Anthropic que trae el CLI de serie: no sale en `marketplace list` ni se quita. */
export const BUILTIN_MARKETPLACE = 'anthropic-plugin-directory'

export type PluginScope = 'user' | 'project' | 'local' | 'managed' | 'unknown'

export type PluginSource =
  /** Dentro de la copia local del marketplace. */
  | { kind: 'relative'; path: string }
  /** Repositorio git (`git-subdir`, `url` o `github`). */
  | { kind: 'git'; url: string; path?: string; ref?: string; sha?: string }
  | { kind: 'npm'; package: string }
  /** Se instala ejecutando un comando que declara el marketplace. */
  | { kind: 'command'; command: string; mode?: string }
  /** Forma que no se reconoce: texto recortado. */
  | { kind: 'unknown'; raw: string }

export interface InstalledPlugin {
  id: string
  name: string
  marketplace: string
  version?: string
  description?: string
  scope: PluginScope
  enabled: boolean
  /** Declara opciones (`userConfig`). */
  hasOptions: boolean
  loadError?: { type: string; message: string }
}

/** Quién revisó el plugin en el directorio de Anthropic. */
export type PluginReview = 'anthropic' | 'partner'

/**
 * Datos de presentación que no da `plugin list`: salen del `marketplace.json` de la copia local
 * del marketplace y de la caché del directorio de Anthropic. Todo opcional; los enlaces, solo
 * `https:` o `http:`.
 */
export interface PluginMeta {
  /** Nombre para mostrar («Superpowers» frente a `superpowers`). */
  displayName?: string
  author?: string
  category?: string
  homepage?: string
  documentation?: string
  version?: string
  /** ISO 8601. */
  updatedAt?: string
  reviewed?: PluginReview
}

export interface AvailablePlugin extends PluginMeta {
  id: string
  name: string
  marketplace: string
  description?: string
  source: PluginSource
  installCount?: number
  installed: boolean
  official: boolean
}

export type AvailableSort = 'installs' | 'recent' | 'name'
export const AVAILABLE_SORTS = ['installs', 'recent', 'name'] as const satisfies AvailableSort[]

export interface FacetCount {
  name: string
  count: number
}

/** Una página de Explorar, ya filtrada y ordenada en el main. */
export interface AvailablePage {
  items: AvailablePlugin[]
  /** Los que pasan el filtro. */
  total: number
  /** Todo el catálogo, sin filtrar. */
  catalogSize: number
  /** Marketplaces y categorías del catálogo, con cuántos plugins tiene cada uno. */
  marketplaces: FacetCount[]
  categories: FacetCount[]
  /**
   * Cuántos traen fecha y cuántos número de instalaciones. Depende del marketplace y de la
   * versión de Claude Code: sin ninguno, ordenar por ese dato no tiene sentido.
   */
  dated: number
  counted: number
  /** Cuándo se leyó el catálogo (ms); `stale`: es la copia guardada y se está renovando. */
  fetchedAt?: number
  stale: boolean
}

export const AVAILABLE_PAGE_MAX = 100
export const AVAILABLE_QUERY_MAX = 200
export const PLUGIN_CATEGORY_MAX = 50
export const PLUGIN_URL_MAX = 500

export interface Marketplace {
  name: string
  /** «github: owner/repo», URL o ruta. */
  source: string
  official: boolean
  /** Contado a partir de los disponibles. */
  pluginCount?: number
  /** `anthropic-plugin-directory`: viene de serie y no se puede quitar. */
  builtIn: boolean
}

export interface PluginInventory {
  commands: string[]
  skills: string[]
  agents: string[]
  /** Eventos (PreToolUse, SessionStart…), sin el comando. */
  hooks: string[]
  /** Nombres, nunca su configuración. */
  mcpServers: string[]
  lsp: boolean
  /** Coste fijo en tokens, si se pudo leer. */
  tokens?: number
  /** `false`: no se puede saber antes de instalarlo. */
  known: boolean
}

/** Opción que declara un plugin. Nunca lleva su valor. */
export interface PluginOption {
  key: string
  title?: string
  description?: string
  required: boolean
  sensitive: boolean
  isSet: boolean
}

export type PluginOpResult =
  | { kind: 'ok'; message?: string; missingOptions?: number }
  /** Hay que aceptar este comando exacto antes de instalar. */
  | { kind: 'needs-command'; command: string; sha256: string }
  | { kind: 'error'; message: string }

export const PLUGIN_NAME_MAX = 100
export const PLUGIN_DESCRIPTION_MAX = 1000
export const PLUGIN_VERSION_MAX = 50

// --- Entradas IPC: solo ids y opciones de una lista cerrada; nunca rutas, salvo el origen local
// de un marketplace, que el main comprueba además en disco. ---

/** Huella del comando que el usuario aceptó (`shownCommand.sha256`). */
export const CommandShaSchema = z.string().regex(/^[0-9a-f]{64}$/)

export const MARKETPLACE_SOURCE_MAX = 500

/** Cada parte empieza por letra, número o `_`: ni `../x` ni algo que parezca una opción. */
const GITHUB_REPO = /^\w[\w.-]*\/\w[\w.-]*$/
const GIT_SSH = /^git@[\w.-]+:[\w./~-]+$/
/** Sin espacios, comillas ni caracteres que un shell interpretaría. */
const URL_TEXT = /^https:\/\/[^\s"'`;&|$<>\\]+$/
const WINDOWS_ABSOLUTE = /^[A-Za-z]:[\\/]/
/** Una ruta puede tener espacios, pero no saltos de línea ni caracteres de shell. */
const PATH_TEXT = /^[^\p{Cc}"'`;&|$<>*?]+$/u

function isHttpsUrl(value: string): boolean {
  if (!URL_TEXT.test(value)) return false
  try {
    return new URL(value).protocol === 'https:'
  } catch {
    return false
  }
}

/** Forma del origen: `owner/repo`, `https://…`, `git@host:ruta` o una ruta absoluta. */
export type MarketplaceSourceKind = 'github' | 'url' | 'path'

export function marketplaceSourceKind(source: string): MarketplaceSourceKind | null {
  if (GITHUB_REPO.test(source)) return 'github'
  if (isHttpsUrl(source) || GIT_SSH.test(source)) return 'url'
  if ((WINDOWS_ABSOLUTE.test(source) || source.startsWith('/')) && PATH_TEXT.test(source))
    return source.split(/[\\/]/).includes('..') ? null : 'path'
  return null
}

export const MarketplaceSourceSchema = z
  .string()
  .trim()
  .min(1)
  .max(MARKETPLACE_SOURCE_MAX)
  .refine((source) => marketplaceSourceKind(source) !== null, {
    message: 'Usa owner/repo, una URL https:// o git@…, o una ruta absoluta'
  })

const IdInput = z.object({ id: PluginIdSchema }).strict()

/** Página de Explorar. Marketplace y categoría vacíos: todos. */
export const AvailablePageInputSchema = z
  .object({
    query: z.string().max(AVAILABLE_QUERY_MAX).optional(),
    marketplace: z.union([MarketplaceNameSchema, z.literal('')]).optional(),
    category: z.string().max(PLUGIN_CATEGORY_MAX).optional(),
    reviewedOnly: z.boolean().optional(),
    sort: z.enum(AVAILABLE_SORTS),
    offset: z.number().int().min(0).max(1_000_000),
    limit: z.number().int().min(1).max(AVAILABLE_PAGE_MAX),
    /** Vuelve a pedir el catálogo a Claude Code, sin la caché. */
    refresh: z.boolean().optional()
  })
  .strict()
export type AvailablePageInput = z.infer<typeof AvailablePageInputSchema>
export const PluginIdInputSchema = IdInput
export const PluginInstallInputSchema = z
  .object({ id: PluginIdSchema, acceptSha: CommandShaSchema.optional() })
  .strict()
/** Sin `id`: todos los instalados. */
export const PluginUpdateInputSchema = z
  .object({ id: PluginIdSchema.optional(), acceptSha: CommandShaSchema.optional() })
  .strict()
export const PluginUninstallInputSchema = z
  .object({ id: PluginIdSchema, keepData: z.boolean() })
  .strict()
/** Con `projectId`, solo en ese proyecto (ámbito `local`). */
export const PluginSetEnabledInputSchema = z
  .object({ id: PluginIdSchema, enabled: z.boolean(), projectId: z.string().uuid().optional() })
  .strict()
export const PluginProjectInputSchema = z.object({ projectId: z.string().uuid() }).strict()
export const MarketplaceAddInputSchema = z.object({ source: MarketplaceSourceSchema }).strict()
export const MarketplaceRemoveInputSchema = z.object({ name: MarketplaceNameSchema }).strict()
/** Sin `name`: todos. */
export const MarketplaceUpdateInputSchema = z
  .object({ name: MarketplaceNameSchema.optional() })
  .strict()

import { z } from 'zod'
import {
  BUILTIN_MARKETPLACE,
  OFFICIAL_MARKETPLACE,
  PLUGIN_DESCRIPTION_MAX,
  PLUGIN_NAME_MAX,
  PLUGIN_VERSION_MAX,
  MarketplaceNameSchema,
  PluginIdSchema,
  type AvailablePlugin,
  type InstalledPlugin,
  type Marketplace,
  type PluginOpResult,
  type PluginOption,
  type PluginScope,
  type PluginSource
} from '../../../shared/plugins'
import { t } from '../../i18n'

/**
 * Salida `--json` de `claude plugin …` → tipos compartidos. Funciones puras que nunca lanzan:
 * lo que no cumple el esquema se descarta y se cuenta en `dropped` para el log. Los textos que
 * vienen del plugin se recortan y pierden los caracteres de control.
 */

export interface Parsed<T> {
  /** `false`: la salida no era JSON o no tenía la forma esperada. */
  ok: boolean
  items: T[]
  dropped: number
}

/** Instalado con la ruta de instalación, que solo usa el main. */
export interface InstalledEntry extends InstalledPlugin {
  installPath?: string
}

/** Marketplace con su carpeta local, que solo usa el main. */
export interface MarketplaceEntry extends Marketplace {
  installLocation?: string
}

const SOURCE_RAW_MAX = 200
const MESSAGE_MAX = 1000
const COMMAND_MAX = 4000
const PATH_MAX = 1000
const OPTION_TEXT_MAX = 500

// Control C0, DEL y C1. En los textos de varias líneas se conservan `\n` y `\t`.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g
// eslint-disable-next-line no-control-regex
const CONTROL_KEEP_LINES = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g

/** Recorta a `max` caracteres y quita los de control; vacío → `undefined`. */
export function cleanText(value: unknown, max: number, multiline = false): string | undefined {
  if (typeof value !== 'string') return undefined
  const text = multiline
    ? value.replace(/\r\n?/g, '\n').replace(CONTROL_KEEP_LINES, '').trim()
    : value.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim()
  if (!text) return undefined
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

function splitId(id: string): { name: string; marketplace: string } {
  const at = id.lastIndexOf('@')
  return { name: id.slice(0, at), marketplace: id.slice(at + 1) }
}

function toScope(value: unknown): PluginScope {
  return value === 'user' || value === 'project' || value === 'local' || value === 'managed'
    ? value
    : 'unknown'
}

// --- plugin list --json ---

// `mcpServers` puede llevar `env` o cabeceras: no se declara y nunca se copia.
const InstalledSchema = z.looseObject({
  id: PluginIdSchema,
  version: z.string().optional(),
  scope: z.string().optional(),
  enabled: z.boolean().optional(),
  installPath: z.string().optional(),
  hasUserConfig: z.boolean().optional()
})

function toInstalled(raw: unknown): InstalledEntry | null {
  const parsed = InstalledSchema.safeParse(raw)
  if (!parsed.success) return null
  const { id, version, scope, enabled, installPath, hasUserConfig } = parsed.data
  return {
    id,
    ...splitId(id),
    version: cleanText(version, PLUGIN_VERSION_MAX),
    scope: toScope(scope),
    enabled: enabled === true,
    hasOptions: hasUserConfig === true,
    installPath: cleanText(installPath, PATH_MAX)
  }
}

function installedList(raw: unknown): Parsed<InstalledEntry> {
  if (!Array.isArray(raw)) return { ok: false, items: [], dropped: 0 }
  const items: InstalledEntry[] = []
  for (const entry of raw) {
    const plugin = toInstalled(entry)
    if (plugin) items.push(plugin)
  }
  return { ok: true, items, dropped: raw.length - items.length }
}

export function parseInstalled(stdout: string): Parsed<InstalledEntry> {
  return installedList(parseJson(stdout))
}

// --- plugin list --json --available ---

const AvailableSchema = z.looseObject({
  pluginId: PluginIdSchema,
  name: z.string().optional(),
  marketplaceName: z.string().optional(),
  description: z.string().optional(),
  source: z.unknown(),
  installCount: z.number().int().nonnegative().optional(),
  version: z.unknown().optional()
})

const GitSourceSchema = z.looseObject({
  url: z.string().min(1),
  path: z.string().optional(),
  ref: z.string().optional(),
  sha: z.string().optional()
})

function rawText(value: unknown): string {
  let text: string | undefined
  try {
    text = typeof value === 'string' ? value : JSON.stringify(value)
  } catch {
    text = undefined
  }
  return cleanText(text, SOURCE_RAW_MAX) ?? ''
}

export function toSource(value: unknown): PluginSource {
  if (typeof value === 'string') {
    const path = cleanText(value, PATH_MAX)
    return path ? { kind: 'relative', path } : { kind: 'unknown', raw: '' }
  }
  if (typeof value !== 'object' || value === null) return { kind: 'unknown', raw: rawText(value) }
  const obj = value as Record<string, unknown>
  switch (obj.source) {
    case 'git-subdir':
    case 'url':
    case 'git': {
      const parsed = GitSourceSchema.safeParse(obj)
      if (!parsed.success) break
      const url = cleanText(parsed.data.url, PATH_MAX)
      if (!url) break
      return {
        kind: 'git',
        url,
        path: cleanText(parsed.data.path, PATH_MAX),
        ref: cleanText(parsed.data.ref, PLUGIN_NAME_MAX),
        sha: cleanText(parsed.data.sha, PLUGIN_NAME_MAX)
      }
    }
    case 'github': {
      const repo = cleanText(obj.repo, PLUGIN_NAME_MAX * 2)
      if (!repo) break
      return {
        kind: 'git',
        url: `https://github.com/${repo}`,
        ref: cleanText(obj.ref, PLUGIN_NAME_MAX),
        sha: cleanText(obj.sha, PLUGIN_NAME_MAX)
      }
    }
    case 'npm': {
      const pkg = cleanText(obj.package, PLUGIN_NAME_MAX * 2)
      if (pkg) return { kind: 'npm', package: pkg }
      break
    }
    case 'command': {
      const command = cleanText(obj.command, COMMAND_MAX, true)
      if (command) return { kind: 'command', command, mode: cleanText(obj.mode, PLUGIN_NAME_MAX) }
      break
    }
  }
  return { kind: 'unknown', raw: rawText(value) }
}

export interface ParsedAvailable {
  ok: boolean
  installed: InstalledEntry[]
  available: AvailablePlugin[]
  dropped: number
}

/**
 * `officialMarketplaces`: nombres de los marketplaces de Anthropic. El directorio de serie lo es
 * siempre; el oficial solo si su origen es `anthropics/…` (lo decide `parseMarketplaces`).
 */
export function parseAvailable(
  stdout: string,
  officialMarketplaces: ReadonlySet<string> = new Set()
): ParsedAvailable {
  const raw = parseJson(stdout)
  if (
    typeof raw !== 'object' ||
    raw === null ||
    !Array.isArray((raw as { available?: unknown }).available)
  )
    return { ok: false, installed: [], available: [], dropped: 0 }
  const obj = raw as { installed?: unknown; available: unknown[] }
  const installed = installedList(obj.installed ?? [])
  const installedIds = new Set(installed.items.map((p) => p.id))
  const available: AvailablePlugin[] = []
  for (const entry of obj.available) {
    const parsed = AvailableSchema.safeParse(entry)
    if (!parsed.success) continue
    const { pluginId, name, description, source, installCount } = parsed.data
    const ids = splitId(pluginId)
    const version = cleanText(parsed.data.version, PLUGIN_VERSION_MAX)
    available.push({
      ...(version ? { version } : {}),
      id: pluginId,
      name: cleanText(name, PLUGIN_NAME_MAX) ?? ids.name,
      marketplace: ids.marketplace,
      description: cleanText(description, PLUGIN_DESCRIPTION_MAX),
      source: toSource(source),
      installCount,
      installed: installedIds.has(pluginId),
      official: ids.marketplace === BUILTIN_MARKETPLACE || officialMarketplaces.has(ids.marketplace)
    })
  }
  return {
    ok: installed.ok,
    installed: installed.items,
    available,
    dropped: installed.dropped + obj.available.length - available.length
  }
}

// --- plugin marketplace list --json ---

const MarketplaceSchema = z.looseObject({
  name: MarketplaceNameSchema,
  source: z.string().optional(),
  repo: z.string().optional(),
  url: z.string().optional(),
  path: z.string().optional(),
  installLocation: z.string().optional()
})

export function parseMarketplaces(stdout: string): Parsed<MarketplaceEntry> {
  const raw = parseJson(stdout)
  if (!Array.isArray(raw)) return { ok: false, items: [], dropped: 0 }
  const items: MarketplaceEntry[] = []
  for (const entry of raw) {
    const parsed = MarketplaceSchema.safeParse(entry)
    if (!parsed.success) continue
    const { name, source, repo, url, path, installLocation } = parsed.data
    const repoText = cleanText(repo, PATH_MAX)
    const where = cleanText(url, PATH_MAX) ?? cleanText(path, PATH_MAX)
    const label =
      source === 'github' && repoText
        ? `github: ${repoText}`
        : (where ?? repoText ?? cleanText(source, PLUGIN_NAME_MAX) ?? '')
    items.push({
      name,
      source: label,
      official:
        name === BUILTIN_MARKETPLACE ||
        (name === OFFICIAL_MARKETPLACE &&
          source === 'github' &&
          (repoText?.toLowerCase().startsWith('anthropics/') ?? false)),
      builtIn: name === BUILTIN_MARKETPLACE,
      installLocation: cleanText(installLocation, PATH_MAX)
    })
  }
  return { ok: true, items, dropped: raw.length - items.length }
}

// --- plugin configure <id> --json ---

const OptionSchema = z.looseObject({
  title: z.string().optional(),
  description: z.string().optional(),
  required: z.boolean().optional(),
  sensitive: z.boolean().optional()
})

const OPTION_KEY = /^[\w.-]{1,100}$/

/**
 * Solo nombre, textos y si está puesta. `inputs`, `choices`, `default` y cualquier otro campo
 * con valores no salen de aquí.
 */
export function parseOptions(stdout: string): Parsed<PluginOption> {
  const raw = parseJson(stdout)
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
    return { ok: false, items: [], dropped: 0 }
  const obj = raw as { schema?: unknown; configured?: unknown; unconfigured?: unknown }
  const keys = (value: unknown): string[] =>
    Array.isArray(value)
      ? value.filter((k): k is string => typeof k === 'string' && OPTION_KEY.test(k))
      : []
  const configured = new Set(keys(obj.configured))
  const schema =
    typeof obj.schema === 'object' && obj.schema !== null && !Array.isArray(obj.schema)
      ? (obj.schema as Record<string, unknown>)
      : {}
  const items: PluginOption[] = []
  let dropped = 0
  for (const [key, value] of Object.entries(schema)) {
    const parsed = OptionSchema.safeParse(value)
    if (!OPTION_KEY.test(key) || !parsed.success) {
      dropped++
      continue
    }
    items.push({
      key,
      title: cleanText(parsed.data.title, PLUGIN_NAME_MAX),
      description: cleanText(parsed.data.description, OPTION_TEXT_MAX),
      required: parsed.data.required === true,
      sensitive: parsed.data.sensitive === true,
      isSet: configured.has(key)
    })
  }
  // Sin esquema para alguna clave pendiente: se muestra igual, como no puesta.
  for (const key of keys(obj.unconfigured)) {
    if (!items.some((o) => o.key === key))
      items.push({ key, required: false, sensitive: false, isSet: false })
  }
  return { ok: true, items, dropped }
}

/** Opciones pendientes según el CLI: también las que tienen valor por defecto. */
export function countMissingOptions(options: readonly PluginOption[]): number {
  return options.filter((o) => !o.isSet).length
}

// --- Línea de resultado de install, update, uninstall, enable, disable y marketplace … ---

const OpResultSchema = z.looseObject({
  outcome: z.string(),
  message: z.string().optional(),
  failureCode: z.string().optional(),
  shownCommand: z.unknown().optional()
})

const ShownCommandSchema = z.looseObject({
  command: z.string().min(1),
  sha256: z.string().regex(/^[0-9a-f]{64}$/)
})

// eslint-disable-next-line no-control-regex
const UNSAFE_COMMAND = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/

/** La última línea JSON de stdout; antes puede haber texto para personas. */
export function parseOpResult(stdout: string): PluginOpResult {
  const lines = stdout.split(/\r?\n/)
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!.trim()
    if (!line.startsWith('{')) continue
    const parsed = OpResultSchema.safeParse(parseJson(line))
    if (!parsed.success) continue
    const { outcome, message, shownCommand } = parsed.data
    const text = cleanText(message, MESSAGE_MAX, true)
    if (outcome === 'ok') return text ? { kind: 'ok', message: text } : { kind: 'ok' }
    const shown = ShownCommandSchema.safeParse(shownCommand)
    if (shown.success) {
      // Se acepta lo que se ve: si no cabe entero o trae caracteres de control, no se ofrece.
      const command = shown.data.command
      if (command.length <= COMMAND_MAX && !UNSAFE_COMMAND.test(command))
        return { kind: 'needs-command', command, sha256: shown.data.sha256 }
    }
    return { kind: 'error', message: text ?? t('Claude Code no pudo completar la operación') }
  }
  return { kind: 'error', message: t('No se pudo leer la respuesta de Claude Code') }
}

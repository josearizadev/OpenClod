import { join } from 'node:path'
import {
  BUILTIN_MARKETPLACE,
  type AvailablePage,
  type AvailablePageInput,
  type AvailablePlugin,
  type InstalledPlugin,
  type Marketplace,
  type PluginInventory,
  type PluginOpResult,
  type PluginOption,
  type PluginScope
} from '../../../shared/plugins'
import { t } from '../../i18n'
import type { Logger } from '../logger'
import {
  PluginCli,
  PluginError,
  READ_TIMEOUT_MS,
  WRITE_TIMEOUT_MS,
  type CliResult
} from './plugin-cli'
import { readCatalogMeta } from './plugin-catalog-meta'
import { AvailableQueryCache } from './plugin-catalog-query'
import { readSavedCatalog, saveCatalog, type SavedCatalog } from './plugin-catalog-store'
import { parseDetailsText } from './plugin-details'
import { readInventory as readInventoryDir, readManifestDescription } from './plugin-inventory'
import {
  countMissingOptions,
  parseAvailable,
  parseInstalled,
  parseMarketplaces,
  parseOpResult,
  parseOptions,
  type InstalledEntry,
  type MarketplaceEntry
} from './plugin-parse'

/**
 * Plugins de Claude Code a través de `claude plugin …`. Las lecturas no hacen cola; las
 * operaciones van de una en una por plugin (o por marketplace) y, si salen bien, avisan con
 * `onChanged` para refrescar la interfaz y recargar las sesiones. Los disponibles (unos 4 MB) se
 * guardan en memoria hasta que se piden de nuevo o cambia un marketplace.
 */

/** Qué sesiones afecta un cambio: todas (ámbito de usuario) o las de un proyecto (`local`). */
export type PluginChange = { scope: 'user' } | { scope: 'local'; projectCwd: string }

export interface PluginLoadError {
  /** Id o nombre del plugin, tal como lo da Claude Code. */
  plugin: string
  type: string
  message: string
}

export interface PluginServiceDeps {
  cli: PluginCli
  /** Carpeta personal: `cwd` de las operaciones de ámbito de usuario. */
  homeDir: string
  logger?: Pick<Logger, 'info' | 'warn'>
  readInventory?: typeof readInventoryDir
  readDescription?: typeof readManifestDescription
  /** `<carpeta de Claude Code>/plugins`: de ahí sale la caché del directorio de Anthropic. */
  pluginsDir?: () => string
  readMeta?: typeof readCatalogMeta
  /** Copia del catálogo en los datos de OpenClod; sin ella, siempre se pide al CLI. */
  catalogFile?: string
  readSaved?: typeof readSavedCatalog
  save?: typeof saveCatalog
}

const MARKETPLACE_KEY = 'marketplace'
const BUILTIN_LABEL = 'Anthropic Directory'
const CLI_SCOPES = new Set<PluginScope>(['user', 'project', 'local'])

const EMPTY_INVENTORY: PluginInventory = {
  commands: [],
  skills: [],
  agents: [],
  hooks: [],
  mcpServers: [],
  lsp: false,
  known: false
}

function unsupported(): string {
  return t('Esta versión de Claude Code no permite gestionar plugins')
}

function timeoutMessage(): string {
  return t('Claude Code no respondió a tiempo')
}

/** El binario falta o no conoce `plugin`. */
function isUnsupported(result: CliResult): boolean {
  return (
    result.reason === 'missing' ||
    (result.reason === 'failed' && /unknown command/i.test(result.stderr))
  )
}

function toPublic(entry: InstalledEntry): InstalledPlugin {
  const plugin: InstalledPlugin & { installPath?: string } = { ...entry }
  delete plugin.installPath
  return plugin
}

function joinResults(results: { label: string; result: PluginOpResult }[]): PluginOpResult {
  if (results.length === 0) return { kind: 'ok' }
  const errors = results.filter((r) => r.result.kind !== 'ok')
  const lines = (list: typeof results): string =>
    list
      .map(({ label, result }) => {
        const text =
          result.kind === 'needs-command'
            ? t('hay que aceptar un comando; actualízalo por separado')
            : result.message
        return text ? `${label}: ${text}` : label
      })
      .join('\n')
  if (errors.length > 0) return { kind: 'error', message: lines(errors) }
  const message = lines(results.filter((r) => r.result.kind === 'ok' && r.result.message))
  return message ? { kind: 'ok', message } : { kind: 'ok' }
}

export class PluginService {
  private readonly cli: PluginCli
  private readonly home: string
  private readonly logger?: Pick<Logger, 'info' | 'warn'>
  private readonly readInventory: typeof readInventoryDir
  private readonly readDescription: typeof readManifestDescription
  private readonly listeners = new Set<(change: PluginChange) => void>()
  /** Último `list --json` desde la carpeta personal, con la ruta de instalación. */
  private lastInstalled = new Map<string, InstalledEntry>()
  private availableCache: AvailablePlugin[] | null = null
  private availableLoading: Promise<AvailablePlugin[]> | null = null
  private marketplaceCache: MarketplaceEntry[] | null = null
  private loadErrors = new Map<string, { type: string; message: string }>()
  private descriptions = new Map<string, string>()
  private readonly pluginsDir?: () => string
  private readonly readMeta: typeof readCatalogMeta
  private readonly catalogFile?: string
  private readonly readSaved: typeof readSavedCatalog
  private readonly save: typeof saveCatalog
  private readonly catalogListeners = new Set<() => void>()
  private readonly query = new AvailableQueryCache()
  /** La copia guardada solo se mira la primera vez. */
  private savedChecked = false
  private fetchedAt: number | undefined
  /** El catálogo en memoria es la copia guardada y se está renovando. */
  private stale = false

  constructor(deps: PluginServiceDeps) {
    this.cli = deps.cli
    this.home = deps.homeDir
    this.logger = deps.logger
    this.readInventory = deps.readInventory ?? readInventoryDir
    this.readDescription = deps.readDescription ?? readManifestDescription
    this.pluginsDir = deps.pluginsDir
    this.readMeta = deps.readMeta ?? readCatalogMeta
    this.catalogFile = deps.catalogFile
    this.readSaved = deps.readSaved ?? readSavedCatalog
    this.save = deps.save ?? saveCatalog
  }

  onChanged(listener: (change: PluginChange) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** El catálogo de Explorar se renovó por detrás: la interfaz vuelve a pedir su página. */
  onCatalogChanged(listener: () => void): () => void {
    this.catalogListeners.add(listener)
    return () => this.catalogListeners.delete(listener)
  }

  /** Errores de carga del último `init` de una sesión (R42.4); sustituyen a los anteriores. */
  setLoadErrors(errors: readonly PluginLoadError[]): void {
    this.loadErrors = new Map(errors.map((e) => [e.plugin, { type: e.type, message: e.message }]))
  }

  // --- Lecturas ---

  async installed(): Promise<InstalledPlugin[]> {
    const entries = await this.list(this.home)
    this.lastInstalled = new Map(entries.map((e) => [e.id, e]))
    return entries.map(toPublic)
  }

  /** Los plugins vistos desde la carpeta de un proyecto (con sus ajustes `local` y `project`). */
  async forProject(projectCwd: string): Promise<InstalledPlugin[]> {
    return (await this.list(projectCwd)).map(toPublic)
  }

  /**
   * El catálogo entero. La primera vez, si hay copia guardada, se devuelve al momento y se
   * renueva por detrás; al terminar avisa con `onCatalogChanged`.
   */
  async available(refresh = false): Promise<AvailablePlugin[]> {
    if (refresh) this.availableCache = null
    if (this.availableCache) return this.availableCache
    if (!refresh && !this.savedChecked) {
      this.savedChecked = true
      const saved = this.catalogFile ? await this.readSaved(this.catalogFile) : null
      // Mientras se leía pudo llegar el catálogo de verdad.
      if (this.availableCache) return this.availableCache
      if (saved) {
        this.availableCache = saved.plugins
        this.fetchedAt = saved.fetchedAt
        this.stale = true
        void this.fetchAvailable().then(
          () => this.emitCatalog(),
          (error: unknown) => {
            this.stale = false
            this.logger?.warn(
              'plugins',
              `No se pudo renovar el catálogo: ${error instanceof Error ? error.message : 'error'}`
            )
            this.emitCatalog()
          }
        )
        return saved.plugins
      }
    }
    return this.fetchAvailable()
  }

  /** Una página de Explorar, filtrada y ordenada aquí. */
  async availablePage(input: AvailablePageInput): Promise<AvailablePage> {
    const list = await this.available(input.refresh)
    const filtered = this.query.filtered(list, input)
    const facets = this.query.facetsOf(list)
    return {
      items: filtered.slice(input.offset, input.offset + input.limit),
      total: filtered.length,
      catalogSize: list.length,
      ...facets,
      ...(this.fetchedAt === undefined ? {} : { fetchedAt: this.fetchedAt }),
      stale: this.stale
    }
  }

  private fetchAvailable(): Promise<AvailablePlugin[]> {
    this.availableLoading ??= this.loadAvailable().finally(() => {
      this.availableLoading = null
    })
    return this.availableLoading
  }

  private emitCatalog(): void {
    for (const listener of this.catalogListeners) {
      try {
        listener()
      } catch (error) {
        this.logger?.warn(
          'plugins',
          `onCatalogChanged: ${error instanceof Error ? error.name : 'error'}`
        )
      }
    }
  }

  async marketplaces(): Promise<Marketplace[]> {
    const entries = await this.loadMarketplaces()
    const counts = new Map<string, number>()
    for (const p of this.availableCache ?? [])
      counts.set(p.marketplace, (counts.get(p.marketplace) ?? 0) + 1)
    const list: Marketplace[] = entries.map(({ name, source, official, builtIn }) => ({
      name,
      source,
      official,
      builtIn
    }))
    if (!list.some((m) => m.name === BUILTIN_MARKETPLACE))
      list.push({ name: BUILTIN_MARKETPLACE, source: BUILTIN_LABEL, official: true, builtIn: true })
    return list.map((m) => {
      const count = counts.get(m.name)
      return count === undefined ? m : { ...m, pluginCount: count }
    })
  }

  /**
   * Lo que incluye: de la carpeta de instalación si está instalado, o de la copia local del
   * marketplace si su origen es relativo. Si no, `known: false`.
   */
  async inventory(id: string): Promise<PluginInventory> {
    if (this.lastInstalled.size === 0) await this.installed().catch(() => undefined)
    const entry = this.lastInstalled.get(id)
    if (entry?.installPath) {
      const [inventory, tokens] = await Promise.all([
        this.readInventory(entry.installPath, entry.installPath),
        this.detailsTokens(id)
      ])
      return tokens === undefined ? inventory : { ...inventory, tokens }
    }
    const plugin = (await this.available()).find((p) => p.id === id)
    if (plugin?.source.kind !== 'relative') return { ...EMPTY_INVENTORY }
    const marketplace = (await this.loadMarketplaces()).find((m) => m.name === plugin.marketplace)
    if (!marketplace?.installLocation) return { ...EMPTY_INVENTORY }
    const root = marketplace.installLocation
    return this.readInventory(join(root, plugin.source.path), root)
  }

  /** Opciones declaradas y cuáles faltan; nunca sus valores. La salida no se registra. */
  async options(id: string): Promise<PluginOption[]> {
    const result = await this.read(['configure', id, '--json'], this.home)
    const parsed = parseOptions(result.stdout)
    if (!parsed.ok)
      throw new PluginError('UNAVAILABLE', t('No se pudo leer la respuesta de Claude Code'))
    return parsed.items
  }

  // --- Operaciones ---

  async install(id: string, acceptSha?: string): Promise<PluginOpResult> {
    // Solo ids del catálogo: `paquete@npm`, por ejemplo, el CLI lo instalaría de npm.
    const known = (await this.available()).some((p) => p.id === id)
    if (!known) return { kind: 'error', message: t('Ese plugin no está en tus marketplaces') }
    const args = ['install', id, '--json', '-s', 'user']
    // `--accept-command` acepta solo ese comando; `-y` aceptaría cualquiera.
    if (acceptSha) args.push('--accept-command', acceptSha)
    const result = await this.cli.exclusive(id, () => this.op(args, this.home))
    if (result.kind !== 'ok') return result
    this.markInstalled(id, true)
    const missing = await this.options(id)
      .then(countMissingOptions)
      .catch(() => 0)
    this.emit({ scope: 'user' })
    return missing > 0 ? { ...result, missingOptions: missing } : result
  }

  /** Sin `id`, uno a uno por los instalados: el CLI no tiene «actualizar todos». */
  async update(id?: string, acceptSha?: string): Promise<PluginOpResult> {
    if (id) {
      const result = await this.cli.exclusive(id, () => this.updateOne(id, acceptSha))
      if (result.kind === 'ok') this.emit({ scope: 'user' })
      return result
    }
    const results: { label: string; result: PluginOpResult }[] = []
    for (const plugin of await this.installed()) {
      const result = await this.cli
        .exclusive(plugin.id, () => this.updateOne(plugin.id))
        .catch((error: unknown) => {
          if (error instanceof PluginError)
            return { kind: 'error', message: error.message } as const
          throw error
        })
      results.push({ label: plugin.name, result })
    }
    if (results.some((r) => r.result.kind === 'ok')) this.emit({ scope: 'user' })
    return joinResults(results)
  }

  /** En el ámbito en que está instalado; sin `--prune`. */
  async uninstall(id: string, keepData: boolean): Promise<PluginOpResult> {
    const scope = await this.scopeOf(id)
    const args = ['uninstall', id, '--json', '-s', scope ?? 'user']
    if (keepData) args.push('--keep-data')
    const result = await this.cli.exclusive(id, () => this.op(args, this.home))
    if (result.kind !== 'ok') return result
    this.markInstalled(id, false)
    this.emit({ scope: 'user' })
    return result
  }

  /** En un proyecto, ámbito `local` con su carpeta como `cwd`; si no, el ámbito del instalado. */
  async setEnabled(id: string, enabled: boolean, projectCwd?: string): Promise<PluginOpResult> {
    const args = [enabled ? 'enable' : 'disable', id, '--json']
    let scope: PluginScope | undefined
    if (projectCwd) scope = 'local'
    else scope = await this.scopeOf(id)
    if (scope) args.push('-s', scope)
    const result = await this.cli.exclusive(id, () => this.op(args, projectCwd ?? this.home))
    if (result.kind !== 'ok') return result
    this.emit(projectCwd ? { scope: 'local', projectCwd } : { scope: 'user' })
    return result
  }

  async addMarketplace(source: string): Promise<PluginOpResult> {
    // La validación de la forma es de la capa IPC; aquí solo se evita que parezca una opción.
    if (!source || source.startsWith('-'))
      return { kind: 'error', message: t('Ese origen de marketplace no es válido') }
    return this.marketplaceOp(['marketplace', 'add', source, '--json'], WRITE_TIMEOUT_MS)
  }

  async removeMarketplace(name: string): Promise<PluginOpResult> {
    if (name === BUILTIN_MARKETPLACE)
      return {
        kind: 'error',
        message: t('Este marketplace viene con Claude Code y no se puede quitar')
      }
    return this.marketplaceOp(['marketplace', 'remove', name, '--json'], WRITE_TIMEOUT_MS)
  }

  /** Sin nombre, uno a uno: `marketplace update --json` exige un nombre. */
  async updateMarketplace(name?: string): Promise<PluginOpResult> {
    if (name) return this.marketplaceOp(['marketplace', 'update', name, '--json'], WRITE_TIMEOUT_MS)
    const names = (await this.loadMarketplaces()).map((m) => m.name)
    const results = await this.cli.exclusive(MARKETPLACE_KEY, async () => {
      const out: { label: string; result: PluginOpResult }[] = []
      for (const n of names) {
        const args = ['marketplace', 'update', n, '--json']
        out.push({ label: n, result: await this.op(args, this.home, WRITE_TIMEOUT_MS) })
      }
      return out
    })
    if (results.some((r) => r.result.kind === 'ok')) this.marketplaceChanged()
    return joinResults(results)
  }

  // --- Internos ---

  private emit(change: PluginChange): void {
    for (const listener of this.listeners) {
      try {
        listener(change)
      } catch (error) {
        this.logger?.warn('plugins', `onChanged: ${error instanceof Error ? error.name : 'error'}`)
      }
    }
  }

  private marketplaceChanged(): void {
    this.availableCache = null
    this.marketplaceCache = null
    this.emit({ scope: 'user' })
  }

  private async marketplaceOp(args: string[], timeoutMs: number): Promise<PluginOpResult> {
    const result = await this.cli.exclusive(MARKETPLACE_KEY, () =>
      this.op(args, this.home, timeoutMs)
    )
    if (result.kind === 'ok') this.marketplaceChanged()
    return result
  }

  private async updateOne(id: string, acceptSha?: string): Promise<PluginOpResult> {
    const scope = await this.scopeOf(id)
    const args = ['update', id, '--json']
    if (scope) args.push('-s', scope)
    if (acceptSha) args.push('--accept-command', acceptSha)
    return this.op(args, this.home)
  }

  /** Ámbito del instalado que entiende el CLI (`managed` o desconocido → que lo decida él). */
  private async scopeOf(id: string): Promise<PluginScope | undefined> {
    if (!this.lastInstalled.has(id)) await this.installed().catch(() => undefined)
    const scope = this.lastInstalled.get(id)?.scope
    return scope && CLI_SCOPES.has(scope) ? scope : undefined
  }

  private markInstalled(id: string, installed: boolean): void {
    if (!this.availableCache) return
    this.availableCache = this.availableCache.map((p) => (p.id === id ? { ...p, installed } : p))
  }

  /** Lectura: sin cola y con el tiempo límite corto. Lanza `PluginError` si no hay respuesta. */
  private async read(args: string[], cwd: string): Promise<CliResult> {
    const result = await this.cli.run(args, { cwd, timeoutMs: READ_TIMEOUT_MS })
    if (isUnsupported(result)) throw new PluginError('UNAVAILABLE', unsupported())
    if (result.reason === 'timeout') throw new PluginError('UNAVAILABLE', timeoutMessage())
    return result
  }

  /** Operación: el resultado de la última línea JSON, o el error. Nunca lanza ni reintenta. */
  private async op(
    args: string[],
    cwd: string,
    timeoutMs = WRITE_TIMEOUT_MS
  ): Promise<PluginOpResult> {
    const result = await this.cli.run(args, { cwd, timeoutMs })
    if (isUnsupported(result)) return { kind: 'error', message: unsupported() }
    if (result.reason === 'timeout') return { kind: 'error', message: timeoutMessage() }
    return parseOpResult(result.stdout)
  }

  private unreadable(what: string, dropped = 0): PluginError {
    this.logger?.warn(
      'plugins',
      `${what}: salida no válida${dropped ? ` (${dropped} entradas)` : ''}`
    )
    return new PluginError('UNAVAILABLE', t('No se pudo leer la respuesta de Claude Code'))
  }

  private async list(cwd: string): Promise<InstalledEntry[]> {
    const result = await this.read(['list', '--json'], cwd)
    const parsed = parseInstalled(result.stdout)
    if (!parsed.ok) throw this.unreadable('list')
    if (parsed.dropped > 0)
      this.logger?.warn('plugins', `list: ${parsed.dropped} entradas descartadas`)
    return Promise.all(parsed.items.map((e) => this.decorate(e)))
  }

  /** Descripción (de los disponibles o del manifiesto) y error de carga. */
  private async decorate(entry: InstalledEntry): Promise<InstalledEntry> {
    let description = this.availableCache?.find((p) => p.id === entry.id)?.description
    if (!description && entry.installPath) {
      const key = entry.installPath
      if (!this.descriptions.has(key))
        this.descriptions.set(key, (await this.readDescription(key).catch(() => undefined)) ?? '')
      description = this.descriptions.get(key) || undefined
    }
    const loadError = this.loadErrors.get(entry.id) ?? this.loadErrors.get(entry.name)
    return {
      ...entry,
      ...(description ? { description } : {}),
      ...(loadError ? { loadError } : {})
    }
  }

  private async loadMarketplaces(): Promise<MarketplaceEntry[]> {
    if (this.marketplaceCache) return this.marketplaceCache
    const result = await this.read(['marketplace', 'list', '--json'], this.home)
    const parsed = parseMarketplaces(result.stdout)
    if (!parsed.ok) throw this.unreadable('marketplace list')
    if (parsed.dropped > 0)
      this.logger?.warn('plugins', `marketplace list: ${parsed.dropped} entradas descartadas`)
    this.marketplaceCache = parsed.items
    return parsed.items
  }

  private async loadAvailable(): Promise<AvailablePlugin[]> {
    const [marketplaces, result] = await Promise.all([
      this.loadMarketplaces(),
      this.read(['list', '--json', '--available'], this.home)
    ])
    const official = new Set(marketplaces.filter((m) => m.official).map((m) => m.name))
    const parsed = parseAvailable(result.stdout, official)
    if (!parsed.ok) throw this.unreadable('list --available')
    if (parsed.dropped > 0)
      this.logger?.warn('plugins', `list --available: ${parsed.dropped} entradas descartadas`)
    const meta = await this.readMeta({
      marketplaces,
      pluginsDir: this.pluginsDir?.()
    }).catch(() => new Map<string, never>())
    const plugins = parsed.available.map((p) => {
      const extra = meta.get(p.id)
      return extra ? { ...extra, ...p } : p
    })
    this.availableCache = plugins
    this.fetchedAt = Date.now()
    this.stale = false
    if (this.catalogFile) {
      const saved: SavedCatalog = { fetchedAt: this.fetchedAt, plugins }
      void this.save(this.catalogFile, saved).catch((error: unknown) =>
        this.logger?.warn(
          'plugins',
          `No se pudo guardar el catálogo: ${error instanceof Error ? error.name : 'error'}`
        )
      )
    }
    return plugins
  }

  private async detailsTokens(id: string): Promise<number | undefined> {
    try {
      const result = await this.read(['details', id], this.home)
      return result.reason ? undefined : parseDetailsText(result.stdout).tokens
    } catch {
      return undefined
    }
  }
}

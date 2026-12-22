import {
  MARKETPLACE_SOURCE_MAX,
  marketplaceSourceKind,
  type AvailablePlugin,
  type InstalledPlugin,
  type Marketplace,
  type PluginInventory,
  type PluginOpResult,
  type PluginReview,
  type PluginScope,
  type PluginSource
} from '../../../shared/plugins'
import { PROJECT_COLORS, type ProjectColor } from '../../../shared/types'
import { t, tag } from '../i18n'

/** Nombre del ámbito de un plugin para la píldora. */
export function scopeLabel(scope: PluginScope): string {
  switch (scope) {
    case 'user':
      return t('Usuario')
    case 'project':
      return t('Proyecto')
    case 'local':
      return t('Local')
    case 'managed':
      return t('Gestionado')
    default:
      return t('Desconocido')
  }
}

/** Explicación del ámbito para el `title` de la píldora. */
export function scopeHint(scope: PluginScope): string {
  switch (scope) {
    case 'user':
      return t('Instalado para ti, en todos los proyectos')
    case 'project':
      return t('Lo declara el repositorio en su .claude/settings.json')
    case 'local':
      return t('Solo en este proyecto, sin versionar')
    case 'managed':
      return t('Lo gestiona tu organización')
    default:
      return t('Ámbito que no se reconoce')
  }
}

export function optionsMissingLabel(n: number): string {
  return n === 1 ? t('1 opción sin configurar') : t('{n} opciones sin configurar', { n })
}

// --- Explorar ------------------------------------------------------------------------------

/** Valor del filtro de marketplace o de categoría que no filtra. */
export const ALL_MARKETPLACES = ''
export const ALL_CATEGORIES = ''

const compactNumber = new Intl.NumberFormat(tag, { notation: 'compact', maximumFractionDigits: 1 })

/** «1 instalación», «950 instalaciones», «4,1 mil instalaciones». */
export function installCountLabel(n: number): string {
  return n === 1 ? t('1 instalación') : t('{n} instalaciones', { n: compactNumber.format(n) })
}

/** Nombre con el que se ve: el de la ficha del directorio si lo hay. */
export function pluginTitle(plugin: Pick<AvailablePlugin, 'name' | 'displayName'>): string {
  return plugin.displayName ?? plugin.name
}

/** Una o dos letras para el monograma: «Superpowers» → «S», «frontend-design» → «FD». */
export function monogram(name: string): string {
  const words = name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
  const letters = words.length > 1 ? words[0]![0]! + words[1]![0]! : (words[0]?.[0] ?? '?')
  return letters.toLocaleUpperCase()
}

/** Color estable para el monograma, sacado del id. */
export function monogramColor(id: string): ProjectColor {
  let hash = 0
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) | 0
  const palette = PROJECT_COLORS.filter((c) => c !== 'gray')
  return palette[Math.abs(hash) % palette.length]!
}

/** «development» → «Development» (las categorías vienen en inglés y en minúsculas). */
export function categoryLabel(category: string): string {
  return category.charAt(0).toLocaleUpperCase() + category.slice(1)
}

export function reviewLabel(review: PluginReview): string {
  return review === 'anthropic' ? t('Revisado por Anthropic') : t('Revisado por un socio')
}

export interface PluginLink {
  kind: 'repository' | 'homepage' | 'documentation'
  label: string
  url: string
}

/** Repositorio git en una URL que se abre en el navegador: sin `.git` y `git@host:` → https. */
export function repositoryUrl(source: PluginSource): string | undefined {
  if (source.kind !== 'git') return undefined
  let url = source.url.trim()
  const ssh = /^git@([\w.-]+):(.+)$/.exec(url)
  if (ssh) url = `https://${ssh[1]}/${ssh[2]}`
  url = url.replace(/\.git$/, '')
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return undefined
    // En GitHub, la carpeta del plugin dentro del repositorio.
    if (source.path && parsed.hostname === 'github.com' && !parsed.pathname.includes('/tree/')) {
      const path = source.path.replace(/^\.?\/+/, '').replace(/\/+$/, '')
      if (path) return `${parsed.origin}${parsed.pathname}/tree/${source.ref || 'HEAD'}/${path}`
    }
    return parsed.href
  } catch {
    return undefined
  }
}

/** Enlaces de la ficha, sin repetir: web, documentación y repositorio. */
export function pluginLinks(
  plugin: Pick<AvailablePlugin, 'homepage' | 'documentation' | 'source'>
): PluginLink[] {
  const out: PluginLink[] = []
  // `…/repo.git`, `…/repo/` y `…/repo` son el mismo sitio; la carpeta dentro de un repositorio
  // ya enlazado tampoco aporta.
  const canon = (url: string): string =>
    url
      .replace(/\.git\/?$/, '')
      .replace(/\/+$/, '')
      .toLowerCase()
  const add = (kind: PluginLink['kind'], label: string, raw: string | undefined): void => {
    const url = raw?.replace(/\.git$/, '')
    if (!url) return
    const key = canon(url)
    if (out.some((l) => key === canon(l.url) || key.startsWith(`${canon(l.url)}/tree/`))) return
    out.push({ kind, label, url })
  }
  add('homepage', t('Web'), plugin.homepage)
  add('documentation', t('Documentación'), plugin.documentation)
  add('repository', t('Repositorio'), repositoryUrl(plugin.source))
  return out
}

/** «github.com/obra/superpowers»: la URL sin protocolo para enseñarla. */
export function shortUrl(url: string): string {
  return url.replace(/^https?:\/\//, '').replace(/\/$/, '')
}

export interface SourceRow {
  label: string
  value: string
  /** Ruta, URL, commit o comando: en monoespaciada. */
  mono: boolean
}

/** Origen del plugin en filas para la confirmación: repositorio, ruta, rama y commit. */
export function sourceRows(source: PluginSource): SourceRow[] {
  switch (source.kind) {
    case 'relative':
      return [{ label: t('Dentro del marketplace'), value: source.path, mono: true }]
    case 'git': {
      const rows: SourceRow[] = [{ label: t('Repositorio'), value: source.url, mono: true }]
      if (source.path) rows.push({ label: t('Ruta'), value: source.path, mono: true })
      if (source.ref) rows.push({ label: t('Rama o etiqueta'), value: source.ref, mono: true })
      if (source.sha) rows.push({ label: t('Commit'), value: source.sha.slice(0, 12), mono: true })
      return rows
    }
    case 'npm':
      return [{ label: t('Paquete de npm'), value: source.package, mono: true }]
    case 'command':
      return [{ label: t('Comando del marketplace'), value: source.command, mono: true }]
    default:
      return [{ label: t('Origen'), value: source.raw || t('Desconocido'), mono: true }]
  }
}

/** Avisos de la confirmación: lo que ejecuta código en el equipo o no revisa Anthropic. */
export function installWarnings(
  plugin: Pick<AvailablePlugin, 'official' | 'source'>,
  inventory: PluginInventory | null
): string[] {
  const out: string[] = []
  if (inventory?.hooks.length)
    out.push(
      t('Incluye hooks, que ejecutan comandos en tu equipo cuando pasan cosas en la sesión.')
    )
  if (inventory?.mcpServers.length)
    out.push(t('Incluye servidores MCP, que se ejecutan en tu equipo o se conectan a servicios.'))
  if (plugin.source.kind === 'command')
    out.push(t('Se instala ejecutando un comando del marketplace; te lo enseñaremos antes.'))
  if (!plugin.official)
    out.push(
      t('Este marketplace no es el oficial de Anthropic: nadie de Anthropic revisa sus plugins.')
    )
  return out
}

export type InstallOutcome = PluginOpResult | { kind: 'cancelled' } | null

/**
 * Instala pidiendo aparte cada comando que Claude Code quiera ejecutar. Solo se acepta el
 * comando que el usuario ha visto (por su huella); si cambia entre medias, se vuelve a pedir.
 * `install` devuelve `null` si la llamada no llegó a hacerse.
 */
export async function installWithConfirmation(
  install: (acceptSha?: string) => Promise<PluginOpResult | null>,
  confirmCommand: (command: string) => Promise<boolean>
): Promise<InstallOutcome> {
  let result = await install()
  while (result?.kind === 'needs-command') {
    if (!(await confirmCommand(result.command))) return { kind: 'cancelled' }
    result = await install(result.sha256)
  }
  return result
}

// --- Marketplaces ---------------------------------------------------------------------------

/**
 * Por qué no vale el origen escrito, o `null` si vale. Es la misma forma que comprueba el main;
 * que una ruta exista lo dice él al añadirla.
 */
export function marketplaceSourceError(source: string): string | null {
  const text = source.trim()
  if (!text) return t('Escribe el origen del marketplace')
  if (text.length > MARKETPLACE_SOURCE_MAX)
    return t('El origen es demasiado largo (máximo {n} caracteres)', { n: MARKETPLACE_SOURCE_MAX })
  if (!marketplaceSourceKind(text))
    return t('Usa owner/repo, una URL https:// o git@…, o una ruta absoluta')
  return null
}

/** Los añadidos primero, por nombre; el que viene de serie, al final. */
export function sortMarketplaces(list: readonly Marketplace[]): Marketplace[] {
  return [...list].sort(
    (a, b) => Number(a.builtIn) - Number(b.builtIn) || a.name.localeCompare(b.name)
  )
}

/** Instalados que vienen de ese marketplace: Claude Code los desinstala al quitarlo. */
export function pluginsFromMarketplace(
  installed: readonly InstalledPlugin[],
  name: string
): InstalledPlugin[] {
  return installed.filter((p) => p.marketplace === name)
}

export function pluginCountLabel(n: number): string {
  return n === 1 ? t('1 plugin') : t('{n} plugins', { n })
}

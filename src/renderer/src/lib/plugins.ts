import type {
  AvailablePlugin,
  PluginInventory,
  PluginOpResult,
  PluginScope,
  PluginSource
} from '../../../shared/plugins'
import { t } from '../i18n'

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

export type AvailableSort = 'installs' | 'name'
/** Valor del filtro de marketplace que no filtra. */
export const ALL_MARKETPLACES = ''

export interface AvailableFilter {
  query: string
  marketplace: string
  sort: AvailableSort
}

/** Disponibles que pasan el buscador y el filtro de marketplace, en el orden elegido. */
export function filterAvailable(
  list: readonly AvailablePlugin[],
  { query, marketplace, sort }: AvailableFilter
): AvailablePlugin[] {
  const text = query.trim().toLocaleLowerCase()
  const out = list.filter((p) => {
    if (marketplace !== ALL_MARKETPLACES && p.marketplace !== marketplace) return false
    if (!text) return true
    return (
      p.name.toLocaleLowerCase().includes(text) ||
      (p.description?.toLocaleLowerCase().includes(text) ?? false)
    )
  })
  const byName = (a: AvailablePlugin, b: AvailablePlugin): number =>
    a.name.localeCompare(b.name) || a.marketplace.localeCompare(b.marketplace)
  return out.sort(
    sort === 'name'
      ? byName
      : (a, b) => (b.installCount ?? 0) - (a.installCount ?? 0) || byName(a, b)
  )
}

/** Marketplaces que aparecen entre los disponibles, por nombre. */
export function availableMarketplaces(list: readonly AvailablePlugin[]): string[] {
  return [...new Set(list.map((p) => p.marketplace))].sort((a, b) => a.localeCompare(b))
}

export function installCountLabel(n: number): string {
  return n === 1 ? t('1 instalación') : t('{n} instalaciones', { n })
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

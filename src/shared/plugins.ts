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

export interface AvailablePlugin {
  id: string
  name: string
  marketplace: string
  description?: string
  source: PluginSource
  installCount?: number
  installed: boolean
  official: boolean
}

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

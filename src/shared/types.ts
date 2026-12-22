import { z } from 'zod'
import { UsagePeriodSchema, UsageScopeSchema, type LimitsSnapshot } from './usage'
import { SearchScopeSchema } from './search'
import { ChatCommandSchema, ChatModelSchema, SavedChatModeSchema } from './chat'
import { LanguageSchema } from './i18n'
import { TAG_COUNT, TAG_MAX } from './tags'
import {
  isSafeName,
  SddRoleSchema,
  SpecDirSchema,
  SpecPlaceSchema,
  SpecStoreFlagSchema
} from './spec'
import { LocalAiStateSchema, ProjectDelineanteSchema, defaultLocalAi } from './local-ai'
import { ProjectColorSchema, ProjectIconSchema } from './look'
import { ProjectStatusesSchema } from './statuses'

/** Preferencia de tema. `system` sigue el tema del sistema operativo. */
export const ThemeSchema = z.enum(['system', 'light', 'dark'])
export type Theme = z.infer<typeof ThemeSchema>

/** Aspecto de la app («Tema» en la interfaz). Los dos siguen el modo claro/oscuro (`theme`). */
export const SkinSchema = z.enum(['classic', 'glass'])
export type Skin = z.infer<typeof SkinSchema>

/** Filtros del visor de historial: preferencia de la app, no por sesión. */
export const ViewerSchema = z.object({
  tools: z.boolean(),
  thinking: z.boolean(),
  internal: z.boolean()
})
export type Viewer = z.infer<typeof ViewerSchema>

export const DEFAULT_VIEWER: Viewer = { tools: true, thinking: true, internal: false }

/** Panel lateral derecho: Archivos (en una sesión) o el Delineante. */
export const RightPanelSchema = z.enum(['files', 'delineante'])
export type RightPanel = z.infer<typeof RightPanelSchema>

/** Preferencias del chat: valores por defecto de las sesiones nuevas. */
export const ChatSettingsSchema = z.object({
  /** `null` = el que use Claude Code por defecto. */
  model: z.string().max(100).nullable(),
  /** «Saltar permisos» nunca se guarda. */
  permissionMode: SavedChatModeSchema,
  /** Panel derecho abierto (solo uno a la vez); un valor desconocido lo deja cerrado. */
  rightPanel: RightPanelSchema.nullable().catch(null)
})
export type ChatSettings = z.infer<typeof ChatSettingsSchema>

export const DEFAULT_CHAT_SETTINGS: ChatSettings = {
  model: null,
  permissionMode: 'default',
  rightPanel: null
}

/** Notificaciones del sistema. */
export const NotificationSettingsSchema = z
  .object({
    enabled: z.boolean(),
    turnEnd: z.boolean(),
    permission: z.boolean(),
    tasks: z.boolean(),
    limit: z.boolean(),
    /** Un encargo del Delineante queda listo para revisar; sin campo (v1.16), activado. */
    delineante: z.boolean().default(true),
    /** Notificar también con la ventana enfocada. */
    whenFocused: z.boolean()
  })
  .strict()
export type NotificationSettings = z.infer<typeof NotificationSettingsSchema>

export const DEFAULT_NOTIFICATIONS: NotificationSettings = {
  enabled: true,
  turnEnd: true,
  permission: true,
  tasks: true,
  limit: true,
  delineante: true,
  whenFocused: false
}

/** Terminal de respaldo. */
export const TerminalSettingsSchema = z
  .object({
    /** `id` de un shell detectado; `null` = automático. */
    shell: z.string().max(40).nullable(),
    fontSize: z.number().int().min(11).max(24),
    /** Modo lector de pantalla de xterm.js. */
    screenReader: z.boolean()
  })
  .strict()
export type TerminalSettings = z.infer<typeof TerminalSettingsSchema>

export const DEFAULT_TERMINAL: TerminalSettings = { shell: null, fontSize: 13, screenReader: false }

/** Ventana: seguir en la bandeja al cerrar. */
export const WindowSettingsSchema = z.object({ closeToTray: z.boolean() }).strict()
export type WindowSettings = z.infer<typeof WindowSettingsSchema>

/** Órdenes del menú nativo y de la bandeja para la ventana (evento `app:command`). */
export const AppCommandSchema = z.enum([
  'new-session',
  'open-project',
  'search',
  'usage',
  'terminal',
  'settings',
  'diagnostics',
  'about'
])
export type AppCommand = z.infer<typeof AppCommandSchema>

/** Ajustes persistidos en `userData/state.json` por `AppStore`. */
export const SettingsSchema = z.object({
  theme: ThemeSchema,
  /** Un valor desconocido (de una versión futura) no invalida el resto de ajustes. */
  /** Un valor desconocido (de una versión futura) no invalida el resto de ajustes. */
  skin: SkinSchema.catch('classic'),
  /** Idioma de la interfaz; `system` sigue el del sistema operativo. */
  language: LanguageSchema,
  /** Ya se vio la pantalla de bienvenida (idioma y sesión de Claude Code). */
  welcomed: z.boolean(),
  /** Carpeta de Claude Code elegida por el usuario; `null` = `CLAUDE_CONFIG_DIR` o `~/.claude`. */
  claudeDir: z.string().trim().min(1).max(1024).nullable(),
  viewer: ViewerSchema,
  chat: ChatSettingsSchema,
  /** Búsqueda global: solo el ámbito se recuerda entre ejecuciones. */
  search: z.object({ scope: SearchScopeSchema }).strict(),
  /** Vista Uso. */
  usage: z
    .object({
      period: UsagePeriodSchema,
      scope: UsageScopeSchema,
      /** Coste equivalente de API. */
      showCost: z.boolean(),
      /** Lanzar un proceso de Claude Code solo para consultar los límites. */
      probe: z.boolean()
    })
    .strict(),
  notifications: NotificationSettingsSchema,
  terminal: TerminalSettingsSchema,
  window: WindowSettingsSchema,
  /** Paula (IA local): desactivada y oculta salvo que el usuario la active en Ajustes. */
  paula: z.object({ enabled: z.boolean() }).strict(),
  /** Modo SDD: dónde se guardan las specs nuevas (salvo que el proyecto diga otra cosa). */
  specs: z.object({ location: SpecPlaceSchema }).strict(),
  /** Actualizaciones: versión que el usuario eligió omitir (no se avisa ni se instala al salir). */
  update: z.object({ skippedVersion: z.string().max(50).nullable() }).strict()
})
export type Settings = z.infer<typeof SettingsSchema>

const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  skin: 'classic',
  language: 'system',
  welcomed: false,
  claudeDir: null,
  viewer: { ...DEFAULT_VIEWER },
  chat: { ...DEFAULT_CHAT_SETTINGS },
  search: { scope: 'project' },
  usage: { period: '7d', scope: 'all', showCost: false, probe: true },
  notifications: { ...DEFAULT_NOTIFICATIONS },
  terminal: { ...DEFAULT_TERMINAL },
  window: { closeToTray: false },
  paula: { enabled: false },
  specs: { location: 'app' },
  update: { skippedVersion: null }
}

/** Catálogos de aspecto; viven en `look.ts`. */
export {
  PROJECT_COLORS,
  PROJECT_ICONS,
  ProjectColorSchema,
  ProjectIconSchema,
  type ProjectColor,
  type ProjectIcon
} from './look'

/** Proyecto importado: una carpeta en la que se usa Claude Code. */
export const ProjectSchema = z.object({
  id: z.string().uuid(),
  /** Ruta tal como la eligió el usuario, normalizada (separadores, sin barra final). */
  path: z.string().min(1).max(1024),
  /** Nombre visible: el de la carpeta salvo que el usuario lo cambie. */
  name: z.string().min(1).max(256),
  /** `computer` = «Mi PC»: la carpeta personal, para lo que no es un proyecto. Sin él, `folder`. */
  kind: z.enum(['folder', 'computer']).optional(),
  icon: ProjectIconSchema.optional(),
  color: ProjectColorSchema.optional(),
  /** ISO. */
  addedAt: z.string(),
  /** ISO; ordena el selector. */
  lastOpenedAt: z.string()
})
export type Project = z.infer<typeof ProjectSchema>

/** Etiqueta de una carpeta o sesión (texto libre). */
export const TagSchema = z.string().trim().min(1).max(TAG_MAX)

/**
 * Datos propios de una conversación: nunca se escriben en la carpeta de
 * Claude Code. Una entrada sin ningún dato (título, favorita, archivada, aspecto, carpeta,
 * etiquetas ni estado) no se guarda.
 */
export const SessionMetaSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  favorite: z.literal(true).optional(),
  hidden: z.literal(true).optional(),
  /** Aspecto: el mismo catálogo que los proyectos. */
  icon: ProjectIconSchema.optional(),
  color: ProjectColorSchema.optional(),
  /** Carpeta de sesiones del proyecto (`sessionFolders`). */
  folderId: z.string().uuid().optional(),
  /** Etiquetas del usuario, normalizadas (`normalizeTags`); sin etiquetas no hay campo. */
  tags: z.array(TagSchema).max(TAG_COUNT).optional(),
  /** Modo SDD: sesión de planificación o de una tarea de la spec de su carpeta. */
  sdd: SddRoleSchema.optional(),
  /** Estado del proyecto (`ProjectPrefs.statuses`); se conserva al entrar o salir de una carpeta. */
  statusId: z.string().uuid().optional(),
  /** ISO de la última modificación. */
  updatedAt: z.string()
})
export type SessionMeta = z.infer<typeof SessionMetaSchema>

/** Máximo del contexto de una carpeta. */
export const FOLDER_CONTEXT_MAX = 20_000

/** Carpeta de sesiones de un proyecto: agrupa sesiones de una misma tarea y lleva un contexto. */
export const SessionFolderSchema = z.object({
  id: z.string().uuid(),
  projectId: z.string().uuid(),
  name: z.string().trim().min(1).max(100),
  icon: ProjectIconSchema.optional(),
  color: ProjectColorSchema.optional(),
  /** Markdown que se manda a Claude Code al empezar cada sesión nueva de la carpeta. */
  context: z.string().max(FOLDER_CONTEXT_MAX),
  /** ISO. */
  createdAt: z.string(),
  collapsed: z.literal(true).optional(),
  /** Archivada: fuera de la lista principal, con sus sesiones, en «Archivadas». */
  archived: z.literal(true).optional(),
  /** Favorita: la lista la pone en «Favoritas», arriba de todo. */
  favorite: z.literal(true).optional(),
  /** Etiquetas del usuario; no se mandan a Claude Code. */
  tags: z.array(TagSchema).max(TAG_COUNT).optional(),
  /** Estado del proyecto (`ProjectPrefs.statuses`); sus sesiones van con él. */
  statusId: z.string().uuid().optional(),
  /**
   * Carpeta SDD: la spec que sigue, relativa a la carpeta del proyecto o, con `store: 'app'`,
   * a la subcarpeta del proyecto en el almacén de OpenClod.
   */
  spec: z.object({ dir: SpecDirSchema, store: SpecStoreFlagSchema.optional() }).strict().optional()
})
export type SessionFolder = z.infer<typeof SessionFolderSchema>

const ProjectPrefsSchema = z
  .object({
    /** Claude en Chrome en las sesiones del proyecto; sin campo, apagado. */
    chrome: z.boolean().optional(),
    /** Carpeta de specs del modo SDD; sin campo, `DEFAULT_SPECS_DIR`. */
    specsDir: SpecDirSchema.optional(),
    /** Dónde se guardan sus specs nuevas; sin campo, como en los ajustes generales. */
    specsLocation: SpecPlaceSchema.optional(),
    /** Nombre de su subcarpeta en el almacén de specs; se fija la primera vez. */
    specsStore: z.string().max(200).refine(isSafeName).optional(),
    /** Plantillas de encargo y comandos de comprobación del Delineante. */
    delineante: ProjectDelineanteSchema.optional(),
    /** Estados de carpetas y sesiones; sin campo, nunca activados. */
    statuses: ProjectStatusesSchema.optional()
  })
  .strict()
export type ProjectPrefs = z.infer<typeof ProjectPrefsSchema>

/**
 * Contenido completo de `state.json`: los ajustes más los proyectos. `settings:get`/`settings:set`
 * solo exponen `SettingsSchema`, así el renderer no puede escribir los proyectos por esa vía.
 */
export const StateSchema = SettingsSchema.extend({
  projects: z.array(ProjectSchema),
  activeProjectId: z.string().uuid().nullable(),
  /** Datos propios por `conversationId`. */
  sessionMeta: z.record(z.string().max(100), SessionMetaSchema),
  /** Carpetas de sesiones de todos los proyectos. */
  sessionFolders: z.array(SessionFolderSchema).max(2000),
  /** Contexto del proyecto: archivos `.md` desactivados de cada proyecto. */
  projectContext: z.record(
    z.string().uuid(),
    z.object({ disabled: z.array(z.string().max(100)).max(1000) }).strict()
  ),
  /** Preferencias de la app por proyecto: Claude en Chrome en sus sesiones. */
  projectPrefs: z.record(z.string().uuid(), ProjectPrefsSchema),
  /** Raíz del almacén de specs elegida por el usuario; `null` = `<userData>/specs`. */
  specsRoot: z.string().min(1).max(1024).nullable().default(null),
  /** Sesiones movidas a otro proyecto desde la app: `sessionId` → carpeta del destino. */
  sessionMoves: z.record(z.string().max(100), z.string().min(1).max(1024)),
  /** IA local: Paula, sus cerebros y los servidores (las claves van cifradas aparte). */
  localAi: LocalAiStateSchema.default(defaultLocalAi),
  /** Última lista de modelos y comandos del SDK: sin datos sensibles. */
  chatCache: z.object({
    models: z.array(ChatModelSchema).max(100),
    commands: z.array(ChatCommandSchema).max(1000),
    updatedAt: z.string().nullable()
  }),
  /** Último estado de los límites; lo valida `LimitsService` al cargarlo. */
  limitsCache: z.custom<LimitsSnapshot | null>(
    (v) => v === null || (typeof v === 'object' && v !== null)
  ),
  /** Tamaño y posición de la ventana; lo valida `restoreBounds` al usarlo. */
  windowState: z.custom<{
    x: number
    y: number
    width: number
    height: number
    maximized: boolean
  } | null>((v) => v === null || (typeof v === 'object' && v !== null))
})
export type State = z.infer<typeof StateSchema>

export const DEFAULT_STATE: State = {
  ...DEFAULT_SETTINGS,
  projects: [],
  activeProjectId: null,
  sessionMeta: {},
  sessionFolders: [],
  projectContext: {},
  projectPrefs: {},
  sessionMoves: {},
  specsRoot: null,
  localAi: defaultLocalAi(),
  chatCache: { models: [], commands: [], updatedAt: null },
  limitsCache: null,
  windowState: null
}

/** Versiones que muestra la vista de diagnóstico. */
export const SystemInfoSchema = z.object({
  app: z.string(),
  electron: z.string(),
  chrome: z.string(),
  node: z.string(),
  /** Archivo de log del main, o `null` si solo se registra en consola. */
  logFile: z.string().nullable(),
  /** Versión de Git, o `null` si no está instalado. */
  git: z.string().nullable(),
  /** Versión de Claude Code que trae el Agent SDK («Acerca de»). */
  claudeCode: z.string().nullable()
})
export type SystemInfo = z.infer<typeof SystemInfoSchema>

/** «Abrir en OpenClod» en el menú contextual del Explorador de Windows. */
export const ShellMenuStatusSchema = z
  .object({
    /** Solo en Windows y con la app instalada. */
    supported: z.boolean(),
    /** Por qué no se puede: `platform` (no es Windows) o `dev` (versión de desarrollo). */
    reason: z.enum(['platform', 'dev']).optional(),
    enabled: z.boolean()
  })
  .strict()
export type ShellMenuStatus = z.infer<typeof ShellMenuStatusSchema>

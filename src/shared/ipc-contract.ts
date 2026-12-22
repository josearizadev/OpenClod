import { z } from 'zod'
import type { Result } from './result'
import {
  ContextListInputSchema,
  ContextPreviewInputSchema,
  ContextReadInputSchema,
  ContextRenameInputSchema,
  ContextSetEnabledInputSchema,
  ContextWriteInputSchema,
  type ComposedContext,
  type ContextFile,
  type ContextFolderListing,
  type ContextWrite
} from './context'
import {
  DiscoveredProjectSchema,
  IndexStatusSchema,
  IndexUpdatedSchema,
  ProjectViewSchema,
  SessionDetailSchema,
  SessionListItemSchema,
  SessionMetaStatsSchema,
  SessionTrashResultSchema,
  SessionMoveResultSchema,
  ProjectRelocateCheckSchema,
  ProjectRelocateResultSchema
} from './projects'
import {
  ClaudeScanReportSchema,
  type SubagentTranscript,
  type TranscriptAppend,
  type TranscriptPayload
} from './sessions'
import {
  ChatEventSchema,
  ChatPermissionInputSchema,
  ChatQueueEditInputSchema,
  ChatQueueRefInputSchema,
  ChatReconciledInputSchema,
  ChatSendInputSchema,
  ChatSessionRefSchema,
  ChatSetChromeInputSchema,
  ChatSetModeInputSchema,
  ChatSetModelInputSchema,
  ChatStartInputSchema,
  ChatStopTaskInputSchema,
  type ChatActiveEntry,
  type ChatCatalog,
  type ChatSnapshot,
  type CloseRequest
} from './chat'
import {
  AppCommandSchema,
  FOLDER_CONTEXT_MAX,
  TagSchema,
  ProjectColorSchema,
  ProjectIconSchema,
  SessionFolderSchema,
  SettingsSchema,
  ShellMenuStatusSchema,
  SystemInfoSchema
} from './types'
import {
  ClaudeMdWriteInputSchema,
  FileOpenInputSchema,
  FileRefInputSchema,
  FileTargetSchema,
  MentionsInputSchema,
  SessionExportInputSchema,
  type ClaudeMdFile,
  type ClaudeMdWrite,
  type FileDiff,
  type FilePreview,
  type MentionEntry
} from './files'
import type { GitInfo } from './git'
import { TAG_COUNT } from './tags'
import {
  ProjectChromeInputSchema,
  ProjectSpecsDirInputSchema,
  ProjectSpecsLocationInputSchema,
  ProjectSettingsReadInputSchema,
  ProjectSettingsWriteInputSchema,
  type ProjectSettings,
  type ProjectSettingsWrite
} from './project-settings'
import {
  TERMINAL_WRITE_MAX,
  TerminalIdSchema,
  TerminalOpenInputSchema,
  type TerminalInfo,
  type TerminalShells
} from './terminal'
import { SearchQuerySchema, type SearchResult } from './search'
import {
  SpecCreateFolderInputSchema,
  SpecFolderInputSchema,
  SpecProjectInputSchema,
  SpecRelinkInputSchema,
  SpecStoreOpenInputSchema,
  SpecStoreSetRootInputSchema,
  SpecStoreTrashInputSchema,
  type OrphanStore,
  type SpecPlace,
  type SpecStoreInfo,
  type SpecCandidate,
  type SpecChangedEvent,
  type SpecCreatedEvent,
  type SpecView
} from './spec'
import {
  UsageProbeInputSchema,
  UsageQuerySchema,
  type CostTotal,
  type LimitsSnapshot,
  type UsageReport
} from './usage'
import {
  AcceptJobInputSchema,
  BrainRefInputSchema,
  CorrectJobInputSchema,
  CreateJobInputSchema,
  FreeMemoryInputSchema,
  JobDiffInputSchema,
  JobIdInputSchema,
  JobRefInputSchema,
  ListJobsInputSchema,
  ModelsInputSchema,
  PaulaSettingsSchema,
  ProjectRefInputSchema,
  RejectJobInputSchema,
  ReorderJobsInputSchema,
  RestoreTemplateInputSchema,
  SaveBrainInputSchema,
  SaveChecksInputSchema,
  SaveServerInputSchema,
  SaveTemplatesInputSchema,
  ServerRefInputSchema,
  ServersInputSchema,
  SetIdleInputSchema,
  SetKeyInputSchema,
  TestBrainInputSchema,
  type Brain,
  type BrainTested,
  type BrainTestStep,
  type CheckCommand,
  type DelineanteProjectConfig,
  type DelineanteStatus,
  type FitInfo,
  type Job,
  type JobStepEvent,
  type JobSummary,
  type JobTemplate,
  type ModelOption,
  type PaulaConfig,
  type PaulaProgress,
  type PaulaSettings,
  type ServerId,
  type ServerInfo,
  type ServersConfig
} from './local-ai'
import {
  MarketplaceAddInputSchema,
  MarketplaceRemoveInputSchema,
  MarketplaceUpdateInputSchema,
  PluginIdInputSchema,
  PluginInstallInputSchema,
  PluginProjectInputSchema,
  PluginSetEnabledInputSchema,
  PluginUninstallInputSchema,
  PluginUpdateInputSchema,
  AvailablePageInputSchema,
  type AvailablePage,
  type InstalledPlugin,
  type Marketplace,
  type PluginInventory,
  type PluginOpResult,
  type PluginOption
} from './plugins'
import type { UpdateStatus } from './update'
import { ProjectStatusesSchema } from './statuses'
import type { AuthStatus } from './auth'
import type { Locale } from './i18n'

/**
 * Contrato IPC: fuente única de canales, esquemas y tipos.
 * El main valida cada entrada con `input`; el preload y el renderer solo usan los tipos.
 */
export const invokeContract = {
  'settings:get': {
    input: z.void(),
    output: SettingsSchema
  },
  'settings:set': {
    input: SettingsSchema.partial().strict(),
    output: SettingsSchema
  },
  'system:ping': {
    input: z.object({ msg: z.string().max(200) }),
    output: z.object({ pong: z.string() })
  },
  'system:info': {
    input: z.void(),
    output: SystemInfoSchema
  },
  'system:pickFolder': {
    input: z
      .object({ purpose: z.enum(['workdir', 'claudeDir', 'specsRoot']) })
      .strict()
      .optional(),
    output: z.string().nullable()
  },
  /** «Abrir en OpenClod» en el menú contextual del Explorador de Windows. */
  'system:shellMenu': { input: z.void(), output: ShellMenuStatusSchema },
  'system:setShellMenu': {
    input: z.object({ enabled: z.boolean() }).strict(),
    output: ShellMenuStatusSchema
  },
  /** La vista activa es de incógnito: marco oscuro también en los botones de la ventana. */
  'system:setIncognitoFrame': {
    input: z.object({ on: z.boolean() }).strict(),
    output: z.void()
  },
  /** Cortar, copiar, pegar o seleccionar todo en el elemento con el foco (menú contextual). */
  'system:edit': {
    input: z.object({ action: z.enum(['cut', 'copy', 'paste', 'selectAll']) }).strict(),
    output: z.void()
  },
  /** Si el portapapeles tiene algo que pegar; no lee su contenido. */
  'system:clipboardHasData': { input: z.void(), output: z.boolean() },
  /** Archivos para adjuntar al chat; vacío si se cancela. */
  'system:pickFiles': {
    input: z.void(),
    output: z.array(z.string())
  },
  'projects:list': {
    input: z.void(),
    output: z.array(ProjectViewSchema)
  },
  'projects:import': {
    input: z.object({ path: z.string().min(1).max(1024) }),
    output: ProjectViewSchema
  },
  'projects:importMany': {
    input: z.object({ paths: z.array(z.string().min(1).max(1024)).min(1).max(50) }),
    output: z.array(ProjectViewSchema)
  },
  'projects:remove': {
    input: z.object({ id: z.string().uuid() }),
    output: z.void()
  },
  /** Nombre, icono y color. `null` vuelve al valor por defecto. */
  'projects:customize': {
    input: z
      .object({
        id: z.string().uuid(),
        name: z.string().trim().max(256).nullable().optional(),
        icon: ProjectIconSchema.nullable().optional(),
        color: ProjectColorSchema.nullable().optional()
      })
      .strict(),
    output: ProjectViewSchema
  },
  /** Valida la nueva carpeta de un proyecto y cuenta lo que se moverá (solo lectura). */
  'projects:relocateCheck': {
    input: z.object({ id: z.string().uuid(), path: z.string().min(1).max(1024) }).strict(),
    output: ProjectRelocateCheckSchema
  },
  /** Cambia la carpeta del proyecto: mueve conversaciones y memoria de Claude Code. */
  'projects:relocate': {
    input: z.object({ id: z.string().uuid(), path: z.string().min(1).max(1024) }).strict(),
    output: ProjectRelocateResultSchema
  },
  'projects:select': {
    input: z.object({ id: z.string().uuid() }),
    output: z.void()
  },
  'projects:active': {
    input: z.void(),
    output: z.string().nullable()
  },
  'projects:discover': {
    input: z.void(),
    output: z.array(DiscoveredProjectSchema)
  },
  'sessions:list': {
    input: z.object({ projectId: z.string().uuid() }),
    output: z.array(SessionListItemSchema)
  },
  'sessions:get': {
    input: z.object({ sessionId: z.string().min(1).max(100) }),
    output: SessionDetailSchema.nullable()
  },
  'sessions:update': {
    input: z
      .object({
        sessionId: z.string().min(1).max(100),
        title: z.string().max(200).nullable().optional(),
        favorite: z.boolean().optional(),
        hidden: z.boolean().optional(),
        icon: ProjectIconSchema.nullable().optional(),
        color: ProjectColorSchema.nullable().optional(),
        folderId: z.string().uuid().nullable().optional(),
        /** Sustituye la lista; vacía la borra. */
        tags: z.array(TagSchema).max(TAG_COUNT).optional(),
        /** Solo quitar el papel SDD (deshacer la carpeta SDD creada sola). */
        sdd: z.null().optional()
      })
      .strict()
      .refine((p) => Object.keys(p).some((k) => k !== 'sessionId'), {
        message: 'Falta el cambio'
      }),
    output: SessionListItemSchema.nullable()
  },
  /** Contexto del proyecto: `.md` en los datos de la app (nunca en el proyecto). */
  'context:list': {
    input: ContextListInputSchema,
    output: z.custom<ContextFolderListing>()
  },
  'context:read': { input: ContextReadInputSchema, output: z.custom<ContextFile>() },
  'context:write': { input: ContextWriteInputSchema, output: z.custom<ContextWrite>() },
  'context:rename': { input: ContextRenameInputSchema, output: z.void() },
  'context:remove': { input: ContextReadInputSchema, output: z.void() },
  'context:setEnabled': { input: ContextSetEnabledInputSchema, output: z.void() },
  'context:openFolder': { input: ContextListInputSchema, output: z.void() },
  /** Contexto que recibiría una sesión nueva en esa carpeta de trabajo (y carpeta de sesiones). */
  'context:preview': { input: ContextPreviewInputSchema, output: z.custom<ComposedContext>() },
  /** Carpetas de sesiones de un proyecto (datos propios en `state.json`). */
  'folders:list': {
    input: z.object({ projectId: z.string().uuid() }).strict(),
    output: z.array(SessionFolderSchema)
  },
  'folders:create': {
    input: z
      .object({
        projectId: z.string().uuid(),
        name: z.string().trim().min(1).max(100),
        icon: ProjectIconSchema.optional(),
        color: ProjectColorSchema.optional(),
        context: z.string().max(FOLDER_CONTEXT_MAX).optional(),
        tags: z.array(TagSchema).max(TAG_COUNT).optional()
      })
      .strict(),
    output: SessionFolderSchema
  },
  /** `null` en icono o color lo quita; `tags` sustituye la lista. */
  'folders:update': {
    input: z
      .object({
        id: z.string().uuid(),
        name: z.string().trim().min(1).max(100).optional(),
        icon: ProjectIconSchema.nullable().optional(),
        color: ProjectColorSchema.nullable().optional(),
        context: z.string().max(FOLDER_CONTEXT_MAX).optional(),
        collapsed: z.boolean().optional(),
        tags: z.array(TagSchema).max(TAG_COUNT).optional(),
        archived: z.boolean().optional(),
        favorite: z.boolean().optional()
      })
      .strict(),
    output: SessionFolderSchema
  },
  /** Elimina la carpeta; sus sesiones se quedan sin carpeta. */
  'folders:remove': {
    input: z.object({ id: z.string().uuid() }).strict(),
    output: z.void()
  },
  /** Estados del proyecto; `null` = nunca activados. */
  'statuses:get': {
    input: z.object({ projectId: z.string().uuid() }).strict(),
    output: ProjectStatusesSchema.nullable()
  },
  /** Guarda la configuración entera; la primera activación sin estados crea los de ejemplo. */
  'statuses:set': {
    input: z.object({ projectId: z.string().uuid(), statuses: ProjectStatusesSchema }).strict(),
    output: ProjectStatusesSchema
  },
  /** Asigna (o quita con `null`) el estado a carpetas y sesiones sueltas en lote. */
  'statuses:assign': {
    input: z
      .object({
        projectId: z.string().uuid(),
        statusId: z.string().uuid().nullable(),
        folderIds: z.array(z.string().uuid()).max(2000),
        sessionIds: z.array(z.string().min(1).max(100)).max(500),
        /** Además saca las sesiones de su carpeta y quita la favorita a todo. */
        detach: z.boolean().optional()
      })
      .strict()
      .refine((p) => p.folderIds.length + p.sessionIds.length > 0, {
        message: 'Faltan carpetas o sesiones'
      }),
    output: z.void()
  },
  /** Mover conversaciones enteras a la papelera del sistema. */
  'sessions:trash': {
    input: z.object({ sessionIds: z.array(z.string().min(1).max(100)).min(1).max(500) }).strict(),
    output: SessionTrashResultSchema
  },
  /** Mueve conversaciones (y sus archivos de Claude Code) a otro proyecto. */
  'sessions:move': {
    input: z
      .object({
        sessionIds: z.array(z.string().min(1).max(100)).min(1).max(500),
        projectId: z.string().uuid()
      })
      .strict(),
    output: SessionMoveResultSchema
  },
  'sessions:metaStats': {
    input: z.void(),
    output: SessionMetaStatsSchema
  },
  'sessions:transcript': {
    input: z.object({ sessionId: z.string().min(1).max(100) }),
    output: z.custom<TranscriptPayload>().nullable()
  },
  /** Dejar de seguir (`null`) la sesión de esta ventana; seguir lo activa `sessions:transcript`. */
  'sessions:follow': {
    input: z.object({ sessionId: z.string().min(1).max(100).nullable() }).strict(),
    output: z.void()
  },
  'sessions:subagent': {
    input: z.object({
      sessionId: z.string().min(1).max(100),
      agentId: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/)
    }),
    output: z.custom<SubagentTranscript>().nullable()
  },
  'search:query': {
    input: SearchQuerySchema,
    output: z.custom<SearchResult>()
  },
  // Uso y límites.
  'usage:report': { input: UsageQuerySchema, output: z.custom<UsageReport>() },
  'usage:limits': { input: z.void(), output: z.custom<LimitsSnapshot>() },
  'usage:probe': { input: UsageProbeInputSchema, output: z.custom<LimitsSnapshot>() },
  'usage:sessionCost': {
    input: z.string().min(1).max(100),
    output: z.custom<CostTotal | null>()
  },
  // Git, archivos, CLAUDE.md y exportación.
  'git:info': {
    input: z.object({ target: FileTargetSchema, fresh: z.boolean().optional() }).strict(),
    output: z.custom<GitInfo | null>()
  },
  'files:read': { input: FileRefInputSchema, output: z.custom<FilePreview>() },
  'files:diff': { input: FileRefInputSchema, output: z.custom<FileDiff>() },
  'files:open': { input: FileOpenInputSchema, output: z.void() },
  'files:mentions': { input: MentionsInputSchema, output: z.custom<MentionEntry[]>() },
  'files:revealExport': {
    input: z.object({ path: z.string().min(1).max(1024) }).strict(),
    output: z.void()
  },
  'claudeMd:read': {
    input: z.object({ projectId: z.string().uuid() }).strict(),
    output: z.custom<ClaudeMdFile>()
  },
  'claudeMd:write': { input: ClaudeMdWriteInputSchema, output: z.custom<ClaudeMdWrite>() },
  'projectSettings:read': {
    input: ProjectSettingsReadInputSchema,
    output: z.custom<ProjectSettings>()
  },
  'projectSettings:write': {
    input: ProjectSettingsWriteInputSchema,
    output: z.custom<ProjectSettingsWrite>()
  },
  'projectSettings:setChrome': { input: ProjectChromeInputSchema, output: z.void() },
  /** Carpeta de specs del modo SDD (preferencia de la app). */
  'projectSettings:setSpecsDir': { input: ProjectSpecsDirInputSchema, output: z.void() },
  /** Dónde guarda el proyecto sus specs nuevas (preferencia de la app). */
  'projectSettings:setSpecsLocation': {
    input: ProjectSpecsLocationInputSchema,
    output: z.void()
  },
  // Modo SDD: specs de solo lectura y carpetas SDD.
  'spec:read': { input: SpecFolderInputSchema, output: z.custom<SpecView>() },
  'spec:candidates': { input: SpecProjectInputSchema, output: z.custom<SpecCandidate[]>() },
  'spec:createFolder': { input: SpecCreateFolderInputSchema, output: SessionFolderSchema },
  'spec:relink': { input: SpecRelinkInputSchema, output: SessionFolderSchema },
  /** Siguiente número de spec y carpeta de specs (vista previa del contexto). */
  'spec:nextNumber': {
    input: SpecProjectInputSchema,
    output: z.custom<{ next: string; specsDir: string; place: SpecPlace }>()
  },
  /** Copia la spec de la carpeta SDD al almacén de OpenClod y la enlaza a la copia. */
  'spec:copyToStore': { input: SpecFolderInputSchema, output: SessionFolderSchema },
  // Almacén de specs de OpenClod.
  'specStore:info': { input: z.void(), output: z.custom<SpecStoreInfo>() },
  'specStore:hasSpecs': { input: z.void(), output: z.boolean() },
  'specStore:orphans': { input: z.void(), output: z.custom<OrphanStore[]>() },
  'specStore:setRoot': {
    input: SpecStoreSetRootInputSchema,
    output: z.object({ skipped: z.array(z.string()) })
  },
  'specStore:trash': { input: SpecStoreTrashInputSchema, output: z.void() },
  /** Abre la raíz del almacén o, con `projectId`, la subcarpeta del proyecto. */
  'specStore:open': { input: SpecStoreOpenInputSchema, output: z.void() },
  'sessions:export': {
    input: SessionExportInputSchema,
    output: z.object({ path: z.string() }).nullable()
  },
  // Paula: ajustes, cerebros y servidores. Las claves solo entran, nunca salen.
  'paula:get': { input: z.void(), output: z.custom<PaulaConfig>() },
  /** Detecta sin encender nada. */
  'paula:servers': { input: ServersInputSchema, output: z.custom<ServerInfo[]>() },
  /** Enciende el servidor si hace falta; cada «¿cabe?» llega después por `paula:fit`. */
  'paula:models': { input: ModelsInputSchema, output: z.custom<ModelOption[]>() },
  /** Si el servidor dice que el modelo no usa herramientas, lo prueba (`paula:brainTested`). */
  'paula:saveBrain': { input: SaveBrainInputSchema, output: z.custom<Brain>() },
  'paula:deleteBrain': { input: BrainRefInputSchema, output: z.void() },
  'paula:testBrain': { input: TestBrainInputSchema, output: z.custom<BrainTestStep[]>() },
  'paula:savePaula': { input: PaulaSettingsSchema, output: z.custom<PaulaSettings>() },
  'paula:setIdle': { input: SetIdleInputSchema, output: z.void() },
  /** Libera los cerebros que cargó OpenClod. */
  'paula:unloadNow': { input: z.void(), output: z.void() },
  'paula:saveServer': { input: SaveServerInputSchema, output: z.custom<ServersConfig>() },
  /** Solo «otros» servidores; se borran también sus cerebros. */
  'paula:deleteServer': { input: ServerRefInputSchema, output: z.void() },
  'paula:setKey': { input: SetKeyInputSchema, output: z.custom<{ hasKey: boolean }>() },
  // Encargos del Delineante.
  /** Siembra las plantillas de serie la primera vez. */
  'delineante:projectConfig': {
    input: ProjectRefInputSchema,
    output: z.custom<DelineanteProjectConfig>()
  },
  'delineante:saveTemplates': {
    input: SaveTemplatesInputSchema,
    output: z.custom<JobTemplate[]>()
  },
  'delineante:restoreTemplate': {
    input: RestoreTemplateInputSchema,
    output: z.custom<JobTemplate[]>()
  },
  'delineante:saveChecks': {
    input: SaveChecksInputSchema,
    output: z.custom<{ checks: CheckCommand[]; checksConfirmed: boolean }>()
  },
  /** Sin `force`, si toca archivos de otro encargo pendiente devuelve `{ overlap }`. */
  'delineante:create': {
    input: CreateJobInputSchema,
    output: z.custom<JobSummary | { overlap: string[] }>()
  },
  'delineante:list': { input: ListJobsInputSchema, output: z.custom<JobSummary[]>() },
  'delineante:get': { input: JobRefInputSchema, output: z.custom<Job>() },
  'delineante:diff': { input: JobDiffInputSchema, output: z.custom<FileDiff>() },
  'delineante:stop': { input: JobIdInputSchema, output: z.void() },
  'delineante:dequeue': { input: JobIdInputSchema, output: z.void() },
  'delineante:reorder': { input: ReorderJobsInputSchema, output: z.void() },
  'delineante:accept': { input: AcceptJobInputSchema, output: z.custom<JobSummary>() },
  /** Con conflictos, los demás ya se han restaurado y vuelve `{ conflicts, job }`. */
  'delineante:reject': {
    input: RejectJobInputSchema,
    output: z.custom<JobSummary | { conflicts: string[]; job: JobSummary }>()
  },
  'delineante:correct': { input: CorrectJobInputSchema, output: z.custom<JobSummary>() },
  /** Respuesta a «Hay otro modelo ocupando la gráfica. ¿Lo libero?». */
  'delineante:freeMemory': { input: FreeMemoryInputSchema, output: z.void() },
  'delineante:status': { input: z.void(), output: z.custom<DelineanteStatus>() },
  /** Sesión de Claude Code (`claude auth status`). */
  'auth:status': { input: z.void(), output: z.custom<AuthStatus>() },
  'claude:dir': {
    input: z.void(),
    output: z.object({ dir: z.string(), source: z.enum(['settings', 'env', 'default']) })
  },
  // Terminal de respaldo.
  'terminal:shells': { input: z.void(), output: z.custom<TerminalShells>() },
  'terminal:open': { input: TerminalOpenInputSchema, output: z.custom<TerminalInfo>() },
  'terminal:list': { input: z.void(), output: z.custom<TerminalInfo[]>() },
  'terminal:attach': {
    input: z.object({ id: TerminalIdSchema }).strict(),
    output: z.custom<{ info: TerminalInfo; buffer: string }>()
  },
  'terminal:write': {
    input: z.object({ id: TerminalIdSchema, data: z.string().max(TERMINAL_WRITE_MAX) }).strict(),
    output: z.void()
  },
  'terminal:resize': {
    input: z
      .object({
        id: TerminalIdSchema,
        cols: z.number().int().min(2).max(500),
        rows: z.number().int().min(1).max(300)
      })
      .strict(),
    output: z.void()
  },
  'terminal:restart': {
    input: z.object({ id: TerminalIdSchema }).strict(),
    output: z.custom<TerminalInfo>()
  },
  'terminal:close': { input: z.object({ id: TerminalIdSchema }).strict(), output: z.void() },
  // Plugins de Claude Code (`claude plugin …`).
  'plugins:installed': { input: z.void(), output: z.custom<InstalledPlugin[]>() },
  /** Una página de Explorar, filtrada y ordenada en el main. */
  'plugins:available-page': {
    input: AvailablePageInputSchema,
    output: z.custom<AvailablePage>()
  },
  'plugins:inventory': { input: PluginIdInputSchema, output: z.custom<PluginInventory>() },
  /** Opciones que declara y si están puestas; nunca sus valores. */
  'plugins:options': { input: PluginIdInputSchema, output: z.custom<PluginOption[]>() },
  'plugins:install': { input: PluginInstallInputSchema, output: z.custom<PluginOpResult>() },
  'plugins:update': { input: PluginUpdateInputSchema, output: z.custom<PluginOpResult>() },
  'plugins:uninstall': { input: PluginUninstallInputSchema, output: z.custom<PluginOpResult>() },
  'plugins:set-enabled': {
    input: PluginSetEnabledInputSchema,
    output: z.custom<PluginOpResult>()
  },
  /** Los plugins vistos desde la carpeta de un proyecto. */
  'plugins:project': { input: PluginProjectInputSchema, output: z.custom<InstalledPlugin[]>() },
  'plugins:marketplaces': { input: z.void(), output: z.custom<Marketplace[]>() },
  'plugins:marketplace-add': {
    input: MarketplaceAddInputSchema,
    output: z.custom<PluginOpResult>()
  },
  'plugins:marketplace-remove': {
    input: MarketplaceRemoveInputSchema,
    output: z.custom<PluginOpResult>()
  },
  'plugins:marketplace-update': {
    input: MarketplaceUpdateInputSchema,
    output: z.custom<PluginOpResult>()
  },
  'index:status': {
    input: z.void(),
    output: IndexStatusSchema
  },
  'index:refresh': {
    input: z.void(),
    output: z.void()
  },
  'index:rebuild': {
    input: z.void(),
    output: z.void()
  },
  'claude:scan': {
    input: z.void(),
    output: ClaudeScanReportSchema
  },
  // Chat con Claude Code. Solo ids, texto y valores de listas cerradas;
  // la única ruta es la carpeta de una sesión nueva, que el main comprueba.
  'chat:start': {
    input: ChatStartInputSchema,
    output: z.object({ chatId: z.string(), uuid: z.string() })
  },
  'chat:send': {
    input: ChatSendInputSchema,
    output: z.object({ chatId: z.string(), uuid: z.string() })
  },
  'chat:queueEdit': { input: ChatQueueEditInputSchema, output: z.void() },
  'chat:queueRemove': { input: ChatQueueRefInputSchema, output: z.void() },
  'chat:queueSendNow': { input: ChatQueueRefInputSchema, output: z.void() },
  'chat:interrupt': { input: ChatSessionRefSchema, output: z.void() },
  'chat:permission': { input: ChatPermissionInputSchema, output: z.void() },
  'chat:setModel': { input: ChatSetModelInputSchema, output: z.void() },
  'chat:setMode': { input: ChatSetModeInputSchema, output: z.void() },
  'chat:setChrome': { input: ChatSetChromeInputSchema, output: z.void() },
  'chat:stopTask': { input: ChatStopTaskInputSchema, output: z.void() },
  'chat:reloadPlugins': { input: ChatSessionRefSchema, output: z.void() },
  'chat:close': { input: ChatSessionRefSchema, output: z.void() },
  'chat:reconciled': { input: ChatReconciledInputSchema, output: z.void() },
  'chat:snapshot': {
    input: ChatSessionRefSchema,
    output: z.custom<ChatSnapshot>().nullable()
  },
  'chat:active': { input: z.void(), output: z.custom<ChatActiveEntry[]>() },
  'chat:catalog': { input: z.void(), output: z.custom<ChatCatalog>() },
  /** Salir tras confirmar el cierre con sesiones trabajando; `restart` instala la actualización. */
  'app:quit': {
    input: z.object({ restart: z.boolean() }).strict().optional(),
    output: z.void()
  },
  // Actualizaciones de la app.
  'update:status': { input: z.void(), output: z.custom<UpdateStatus>() },
  'update:check': { input: z.void(), output: z.void() },
  /** Omite una versión (no se avisa ni se instala al salir); `null` deja de omitir. */
  'update:skip': {
    input: z.object({ version: z.string().max(50).nullable() }).strict(),
    output: z.void()
  },
  /** Reinicia para instalar; con trabajo vivo, antes pide confirmar (`app:closeRequest`). */
  'update:install': { input: z.void(), output: z.void() }
} as const

/** Eventos main → renderer. */
export const eventContract = {
  'chat:event': ChatEventSchema,
  'app:closeRequest': z.custom<CloseRequest>(),
  'index:updated': IndexUpdatedSchema,
  'sessions:appended': z.custom<TranscriptAppend>(),
  'usage:limits': z.custom<LimitsSnapshot>(),
  /** Abrir una ruta del router (p. ej. al pulsar una notificación). */
  'app:navigate': z.object({ path: z.string() }),
  /** Menú nativo y bandeja. */
  'app:command': z.object({ command: AppCommandSchema }),
  /** Carpeta abierta desde el Explorador: ya importada y activa. */
  'app:openedProject': z.object({ projectId: z.string() }),
  /** Cambió algún documento de la spec de una carpeta SDD. */
  'spec:changed': z.custom<SpecChangedEvent>(),
  /** Una sesión de planificación creó una spec: ya tiene su carpeta SDD. */
  'spec:created': z.custom<SpecCreatedEvent>(),
  /** Un encargo cambió de estado o de archivos. */
  'delineante:changed': z.custom<JobSummary>(),
  /** Último paso del encargo en marcha, como mucho uno cada 100 ms. */
  'delineante:step': z.custom<JobStepEvent>(),
  'delineante:status': z.custom<DelineanteStatus>(),
  /** Encender un servidor o cargar un cerebro (Ajustes y diálogo del cerebro). */
  'paula:progress': z.custom<PaulaProgress>(),
  /** «¿Cabe?» de un modelo de `paula:models`. */
  'paula:fit': z.custom<{ server: ServerId; key: string; fit: FitInfo }>(),
  'paula:brainTested': z.custom<BrainTested>(),
  /** Estado de los servidores tras un sondeo o un cambio de carga. */
  'paula:servers': z.custom<ServerInfo[]>(),
  'terminal:data': z.custom<{ id: string; data: string }>(),
  'terminal:exit': z.custom<{ id: string; exitCode: number }>(),
  /** Cambió algún plugin o marketplace: hay que volver a pedir las listas. */
  'plugins:changed': z.void(),
  /** El catálogo de Explorar se renovó por detrás. */
  'plugins:catalog-changed': z.void(),
  'update:status': z.custom<UpdateStatus>()
} as const satisfies Record<string, z.ZodType>

export type InvokeChannel = keyof typeof invokeContract
export type InvokeInput<C extends InvokeChannel> = z.input<(typeof invokeContract)[C]['input']>
/** Entrada ya validada por zod en el main (con los valores por defecto aplicados). */
export type InvokeParsed<C extends InvokeChannel> = z.output<(typeof invokeContract)[C]['input']>
export type InvokeOutput<C extends InvokeChannel> = z.output<(typeof invokeContract)[C]['output']>

export type EventChannel = keyof typeof eventContract
export type EventPayload<C extends EventChannel> = z.output<(typeof eventContract)[C]>

/** API que el preload expone como `window.api`. */
export interface Api {
  /** Idioma efectivo de la interfaz, leído al cargar la ventana. */
  locale: Locale
  auth: {
    status(): Promise<Result<InvokeOutput<'auth:status'>>>
  }
  settings: {
    get(): Promise<Result<InvokeOutput<'settings:get'>>>
    set(patch: InvokeInput<'settings:set'>): Promise<Result<InvokeOutput<'settings:set'>>>
  }
  system: {
    ping(msg: string): Promise<Result<InvokeOutput<'system:ping'>>>
    info(): Promise<Result<InvokeOutput<'system:info'>>>
    pickFolder(
      purpose?: 'workdir' | 'claudeDir' | 'specsRoot'
    ): Promise<Result<InvokeOutput<'system:pickFolder'>>>
    pickFiles(): Promise<Result<InvokeOutput<'system:pickFiles'>>>
    shellMenu(): Promise<Result<InvokeOutput<'system:shellMenu'>>>
    setShellMenu(enabled: boolean): Promise<Result<InvokeOutput<'system:setShellMenu'>>>
    setIncognitoFrame(on: boolean): Promise<Result<void>>
    edit(action: InvokeInput<'system:edit'>['action']): Promise<Result<void>>
    clipboardHasData(): Promise<Result<boolean>>
  }
  git: {
    info(args: InvokeInput<'git:info'>): Promise<Result<InvokeOutput<'git:info'>>>
  }
  files: {
    read(args: InvokeInput<'files:read'>): Promise<Result<InvokeOutput<'files:read'>>>
    diff(args: InvokeInput<'files:diff'>): Promise<Result<InvokeOutput<'files:diff'>>>
    open(args: InvokeInput<'files:open'>): Promise<Result<void>>
    mentions(args: InvokeInput<'files:mentions'>): Promise<Result<InvokeOutput<'files:mentions'>>>
    revealExport(path: string): Promise<Result<void>>
    /** Ruta en disco de un archivo soltado o pegado; `''` si no tiene. Sin IPC. */
    pathFor(file: File): string
  }
  terminal: {
    shells(): Promise<Result<InvokeOutput<'terminal:shells'>>>
    open(args: InvokeInput<'terminal:open'>): Promise<Result<InvokeOutput<'terminal:open'>>>
    list(): Promise<Result<InvokeOutput<'terminal:list'>>>
    attach(id: string): Promise<Result<InvokeOutput<'terminal:attach'>>>
    write(id: string, data: string): Promise<Result<void>>
    resize(id: string, cols: number, rows: number): Promise<Result<void>>
    restart(id: string): Promise<Result<InvokeOutput<'terminal:restart'>>>
    close(id: string): Promise<Result<void>>
    onData(callback: (event: EventPayload<'terminal:data'>) => void): () => void
    onExit(callback: (event: EventPayload<'terminal:exit'>) => void): () => void
  }
  plugins: {
    installed(): Promise<Result<InvokeOutput<'plugins:installed'>>>
    availablePage(
      args: InvokeInput<'plugins:available-page'>
    ): Promise<Result<InvokeOutput<'plugins:available-page'>>>
    inventory(id: string): Promise<Result<InvokeOutput<'plugins:inventory'>>>
    options(id: string): Promise<Result<InvokeOutput<'plugins:options'>>>
    install(args: InvokeInput<'plugins:install'>): Promise<Result<PluginOpResult>>
    update(args: InvokeInput<'plugins:update'>): Promise<Result<PluginOpResult>>
    uninstall(args: InvokeInput<'plugins:uninstall'>): Promise<Result<PluginOpResult>>
    setEnabled(args: InvokeInput<'plugins:set-enabled'>): Promise<Result<PluginOpResult>>
    forProject(projectId: string): Promise<Result<InvokeOutput<'plugins:project'>>>
    marketplaces(): Promise<Result<InvokeOutput<'plugins:marketplaces'>>>
    addMarketplace(source: string): Promise<Result<PluginOpResult>>
    removeMarketplace(name: string): Promise<Result<PluginOpResult>>
    updateMarketplace(name?: string): Promise<Result<PluginOpResult>>
    onChanged(callback: () => void): () => void
    onCatalogChanged(callback: () => void): () => void
  }
  claudeMd: {
    read(projectId: string): Promise<Result<InvokeOutput<'claudeMd:read'>>>
    write(args: InvokeInput<'claudeMd:write'>): Promise<Result<InvokeOutput<'claudeMd:write'>>>
  }
  /** Ajustes del proyecto. */
  projectSettings: {
    read(projectId: string): Promise<Result<InvokeOutput<'projectSettings:read'>>>
    write(
      args: InvokeInput<'projectSettings:write'>
    ): Promise<Result<InvokeOutput<'projectSettings:write'>>>
    setChrome(projectId: string, enabled: boolean): Promise<Result<void>>
    /** `null` vuelve a `docs/specs`. */
    setSpecsDir(projectId: string, specsDir: string | null): Promise<Result<void>>
    /** `null` sigue el ajuste general. */
    setSpecsLocation(projectId: string, location: SpecPlace | null): Promise<Result<void>>
  }
  /** Modo SDD. */
  spec: {
    read(folderId: string): Promise<Result<InvokeOutput<'spec:read'>>>
    candidates(projectId: string): Promise<Result<InvokeOutput<'spec:candidates'>>>
    createFolder(
      projectId: string,
      dir: string,
      store?: 'app'
    ): Promise<Result<InvokeOutput<'spec:createFolder'>>>
    /** `dir: null` la convierte en carpeta normal. */
    relink(
      folderId: string,
      dir: string | null,
      store?: 'app'
    ): Promise<Result<InvokeOutput<'spec:relink'>>>
    nextNumber(projectId: string): Promise<Result<InvokeOutput<'spec:nextNumber'>>>
    copyToStore(folderId: string): Promise<Result<InvokeOutput<'spec:copyToStore'>>>
    /** Devuelven la función para desuscribirse. */
    onChanged(callback: (event: EventPayload<'spec:changed'>) => void): () => void
    onCreated(callback: (event: EventPayload<'spec:created'>) => void): () => void
  }
  /** Almacén de specs de OpenClod. */
  specStore: {
    info(): Promise<Result<InvokeOutput<'specStore:info'>>>
    hasSpecs(): Promise<Result<boolean>>
    orphans(): Promise<Result<InvokeOutput<'specStore:orphans'>>>
    /** `root: null` vuelve a la de por defecto; `move` se lleva las specs. */
    setRoot(root: string | null, move: boolean): Promise<Result<InvokeOutput<'specStore:setRoot'>>>
    trash(names: string[]): Promise<Result<void>>
    open(projectId?: string): Promise<Result<void>>
  }
  projects: {
    list(): Promise<Result<InvokeOutput<'projects:list'>>>
    import(path: string): Promise<Result<InvokeOutput<'projects:import'>>>
    importMany(paths: string[]): Promise<Result<InvokeOutput<'projects:importMany'>>>
    remove(id: string): Promise<Result<InvokeOutput<'projects:remove'>>>
    customize(
      input: InvokeInput<'projects:customize'>
    ): Promise<Result<InvokeOutput<'projects:customize'>>>
    relocateCheck(id: string, path: string): Promise<Result<InvokeOutput<'projects:relocateCheck'>>>
    relocate(id: string, path: string): Promise<Result<InvokeOutput<'projects:relocate'>>>
    select(id: string): Promise<Result<InvokeOutput<'projects:select'>>>
    active(): Promise<Result<InvokeOutput<'projects:active'>>>
    discover(): Promise<Result<InvokeOutput<'projects:discover'>>>
  }
  context: {
    list(projectId: string): Promise<Result<ContextFolderListing>>
    read(projectId: string, name: string): Promise<Result<ContextFile>>
    write(args: InvokeInput<'context:write'>): Promise<Result<ContextWrite>>
    rename(projectId: string, from: string, to: string): Promise<Result<void>>
    remove(projectId: string, name: string): Promise<Result<void>>
    setEnabled(projectId: string, name: string, enabled: boolean): Promise<Result<void>>
    openFolder(projectId: string): Promise<Result<void>>
    preview(args: InvokeInput<'context:preview'>): Promise<Result<ComposedContext>>
  }
  folders: {
    list(projectId: string): Promise<Result<InvokeOutput<'folders:list'>>>
    create(input: InvokeInput<'folders:create'>): Promise<Result<InvokeOutput<'folders:create'>>>
    update(input: InvokeInput<'folders:update'>): Promise<Result<InvokeOutput<'folders:update'>>>
    remove(id: string): Promise<Result<void>>
  }
  /** Estados de carpetas y sesiones de un proyecto. */
  statuses: {
    get(projectId: string): Promise<Result<InvokeOutput<'statuses:get'>>>
    set(
      projectId: string,
      statuses: InvokeInput<'statuses:set'>['statuses']
    ): Promise<Result<InvokeOutput<'statuses:set'>>>
    assign(input: InvokeInput<'statuses:assign'>): Promise<Result<void>>
  }
  sessions: {
    list(projectId: string): Promise<Result<InvokeOutput<'sessions:list'>>>
    get(sessionId: string): Promise<Result<InvokeOutput<'sessions:get'>>>
    /** Renombrar, favorita, archivar, aspecto o carpeta (datos propios en `state.json`). */
    update(patch: InvokeInput<'sessions:update'>): Promise<Result<InvokeOutput<'sessions:update'>>>
    /** Mueve a la papelera las conversaciones de esas entradas. */
    trash(sessionIds: string[]): Promise<Result<InvokeOutput<'sessions:trash'>>>
    move(sessionIds: string[], projectId: string): Promise<Result<InvokeOutput<'sessions:move'>>>
    metaStats(): Promise<Result<InvokeOutput<'sessions:metaStats'>>>
    /** Transcript leído en el momento de la carpeta de Claude Code; `null` si ya no existe. */
    transcript(sessionId: string): Promise<Result<InvokeOutput<'sessions:transcript'>>>
    subagent(sessionId: string, agentId: string): Promise<Result<InvokeOutput<'sessions:subagent'>>>
    follow(sessionId: string | null): Promise<Result<void>>
    /** Exporta la conversación a Markdown; `null` si se cancela el diálogo. */
    export(args: InvokeInput<'sessions:export'>): Promise<Result<InvokeOutput<'sessions:export'>>>
    /** Lo nuevo de la sesión abierta. Devuelve la función para desuscribirse. */
    onAppended(callback: (event: EventPayload<'sessions:appended'>) => void): () => void
  }
  index: {
    status(): Promise<Result<InvokeOutput<'index:status'>>>
    /** Pasada incremental; se resuelve al terminar (la propia o la que ya estaba en curso). */
    refresh(): Promise<Result<InvokeOutput<'index:refresh'>>>
    rebuild(): Promise<Result<InvokeOutput<'index:rebuild'>>>
    /** Devuelve la función para desuscribirse. */
    onUpdated(callback: (event: EventPayload<'index:updated'>) => void): () => void
  }
  search: {
    /** Búsqueda global en prompts y respuestas. */
    query(args: InvokeInput<'search:query'>): Promise<Result<InvokeOutput<'search:query'>>>
  }
  usage: {
    report(query: InvokeInput<'usage:report'>): Promise<Result<InvokeOutput<'usage:report'>>>
    limits(): Promise<Result<InvokeOutput<'usage:limits'>>>
    /** «Consultar ahora»: pide los límites a Claude Code (chat abierto o sonda). */
    probe(force: boolean): Promise<Result<InvokeOutput<'usage:probe'>>>
    /** Coste equivalente de la conversación (solo con el ajuste activado), o `null`. */
    sessionCost(sessionId: string): Promise<Result<InvokeOutput<'usage:sessionCost'>>>
    /** Devuelve la función para desuscribirse. */
    onLimits(callback: (snapshot: EventPayload<'usage:limits'>) => void): () => void
  }
  claude: {
    /** Analiza la carpeta de Claude Code (Diagnóstico). */
    scan(): Promise<Result<InvokeOutput<'claude:scan'>>>
    /** Carpeta de Claude Code en uso y de dónde sale (Ajustes). */
    dir(): Promise<Result<InvokeOutput<'claude:dir'>>>
  }
  chat: {
    start(args: InvokeInput<'chat:start'>): Promise<Result<InvokeOutput<'chat:start'>>>
    send(args: InvokeInput<'chat:send'>): Promise<Result<InvokeOutput<'chat:send'>>>
    queueEdit(args: InvokeInput<'chat:queueEdit'>): Promise<Result<void>>
    queueRemove(args: InvokeInput<'chat:queueRemove'>): Promise<Result<void>>
    queueSendNow(args: InvokeInput<'chat:queueSendNow'>): Promise<Result<void>>
    interrupt(sessionId: string): Promise<Result<void>>
    permission(args: InvokeInput<'chat:permission'>): Promise<Result<void>>
    setModel(sessionId: string, model: string | null): Promise<Result<void>>
    setMode(sessionId: string, mode: InvokeInput<'chat:setMode'>['mode']): Promise<Result<void>>
    setChrome(sessionId: string, enabled: boolean): Promise<Result<void>>
    stopTask(sessionId: string, taskId: string): Promise<Result<void>>
    /** «Recargar plugins»: aplica la recarga que Claude Code retuvo. */
    reloadPlugins(sessionId: string): Promise<Result<void>>
    close(sessionId: string): Promise<Result<void>>
    /** El renderer ya tiene de disco estos `uuid`: el main los quita de lo vivo. */
    reconciled(sessionId: string, uuids: string[]): Promise<Result<void>>
    snapshot(sessionId: string): Promise<Result<InvokeOutput<'chat:snapshot'>>>
    active(): Promise<Result<InvokeOutput<'chat:active'>>>
    catalog(): Promise<Result<InvokeOutput<'chat:catalog'>>>
    /** Devuelve la función para desuscribirse. */
    onEvent(callback: (event: EventPayload<'chat:event'>) => void): () => void
  }
  app: {
    quit(restart?: boolean): Promise<Result<void>>
    /** El main pide confirmar el cierre. Devuelve la función para desuscribirse. */
    onCloseRequest(callback: (request: EventPayload<'app:closeRequest'>) => void): () => void
    onNavigate(callback: (event: EventPayload<'app:navigate'>) => void): () => void
    onCommand(callback: (event: EventPayload<'app:command'>) => void): () => void
    onOpenedProject(callback: (event: EventPayload<'app:openedProject'>) => void): () => void
  }
  /** Paula: ajustes, cerebros y servidores. */
  paula: {
    get(): Promise<Result<InvokeOutput<'paula:get'>>>
    servers(refresh?: boolean): Promise<Result<InvokeOutput<'paula:servers'>>>
    models(server: ServerId): Promise<Result<InvokeOutput<'paula:models'>>>
    saveBrain(
      brain: InvokeInput<'paula:saveBrain'>
    ): Promise<Result<InvokeOutput<'paula:saveBrain'>>>
    deleteBrain(id: string): Promise<Result<void>>
    testBrain(
      args: InvokeInput<'paula:testBrain'>
    ): Promise<Result<InvokeOutput<'paula:testBrain'>>>
    savePaula(
      paula: InvokeInput<'paula:savePaula'>
    ): Promise<Result<InvokeOutput<'paula:savePaula'>>>
    setIdle(minutes: InvokeInput<'paula:setIdle'>['minutes']): Promise<Result<void>>
    unloadNow(): Promise<Result<void>>
    saveServer(
      server: InvokeInput<'paula:saveServer'>
    ): Promise<Result<InvokeOutput<'paula:saveServer'>>>
    deleteServer(id: string): Promise<Result<void>>
    /** `null` quita la clave. */
    setKey(server: ServerId, key: string | null): Promise<Result<InvokeOutput<'paula:setKey'>>>
    /** Devuelven la función para desuscribirse. */
    onProgress(callback: (progress: EventPayload<'paula:progress'>) => void): () => void
    onFit(callback: (event: EventPayload<'paula:fit'>) => void): () => void
    onBrainTested(callback: (event: EventPayload<'paula:brainTested'>) => void): () => void
    onServers(callback: (servers: EventPayload<'paula:servers'>) => void): () => void
  }
  /** Encargos del Delineante. */
  delineante: {
    projectConfig(projectId: string): Promise<Result<InvokeOutput<'delineante:projectConfig'>>>
    saveTemplates(
      args: InvokeInput<'delineante:saveTemplates'>
    ): Promise<Result<InvokeOutput<'delineante:saveTemplates'>>>
    restoreTemplate(
      args: InvokeInput<'delineante:restoreTemplate'>
    ): Promise<Result<InvokeOutput<'delineante:restoreTemplate'>>>
    saveChecks(
      args: InvokeInput<'delineante:saveChecks'>
    ): Promise<Result<InvokeOutput<'delineante:saveChecks'>>>
    create(
      args: InvokeInput<'delineante:create'>
    ): Promise<Result<InvokeOutput<'delineante:create'>>>
    list(args: InvokeInput<'delineante:list'>): Promise<Result<InvokeOutput<'delineante:list'>>>
    get(projectId: string, jobId: string): Promise<Result<InvokeOutput<'delineante:get'>>>
    diff(args: InvokeInput<'delineante:diff'>): Promise<Result<InvokeOutput<'delineante:diff'>>>
    stop(jobId: string): Promise<Result<void>>
    dequeue(jobId: string): Promise<Result<void>>
    reorder(projectId: string, jobIds: string[]): Promise<Result<void>>
    accept(
      args: InvokeInput<'delineante:accept'>
    ): Promise<Result<InvokeOutput<'delineante:accept'>>>
    reject(
      args: InvokeInput<'delineante:reject'>
    ): Promise<Result<InvokeOutput<'delineante:reject'>>>
    correct(
      args: InvokeInput<'delineante:correct'>
    ): Promise<Result<InvokeOutput<'delineante:correct'>>>
    freeMemory(jobId: string, free: boolean): Promise<Result<void>>
    status(): Promise<Result<InvokeOutput<'delineante:status'>>>
    /** Devuelven la función para desuscribirse. */
    onChanged(callback: (job: EventPayload<'delineante:changed'>) => void): () => void
    onStep(callback: (event: EventPayload<'delineante:step'>) => void): () => void
    onStatus(callback: (status: EventPayload<'delineante:status'>) => void): () => void
  }
  update: {
    status(): Promise<Result<InvokeOutput<'update:status'>>>
    check(): Promise<Result<void>>
    skip(version: string | null): Promise<Result<void>>
    install(): Promise<Result<void>>
    /** Devuelve la función para desuscribirse. */
    onStatus(callback: (status: EventPayload<'update:status'>) => void): () => void
  }
}

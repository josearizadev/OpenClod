import { z } from 'zod'
import { isSafeRelativeDir } from './spec'

/**
 * Paula: una IA local que hace encargos acotados sobre los archivos del proyecto con uno de sus
 * cerebros (un modelo de LM Studio, Ollama u otro servidor compatible con OpenAI). Aquí van sus
 * ajustes, las plantillas, las comprobaciones y los encargos que comparten main y renderer.
 */

/** Nombre fijo de la IA local. */
export const PAULA_NAME = 'Paula'

/**
 * Paula está disponible en esta versión. Con `false` queda apagada y oculta en toda la app, sin
 * interruptor en Ajustes, aunque `state.json` la tenga activada; el código sigue ahí.
 */
export const PAULA_AVAILABLE = false

/** Paula funciona: disponible en esta versión y activada en los ajustes. */
export function paulaActive(settings: { paula: { enabled: boolean } }): boolean {
  return PAULA_AVAILABLE && settings.paula.enabled
}

/** Carpeta relativa al proyecto, con `/` y sin `..`; `.` = todo el proyecto. */
export const RelDirSchema = z
  .string()
  .max(200)
  .refine((dir) => dir === '.' || isSafeRelativeDir(dir), {
    message: 'Ruta no válida: relativa, con «/» y sin «..».'
  })

/** Quita las barras y el `/v1` del final: la app añade `/v1/...` en cada llamada. */
export function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '').replace(/\/v1$/i, '')
}

/**
 * La dirección apunta a este equipo (`localhost`, `127.0.0.0/8` o `::1`). Si no, el código del
 * proyecto saldría del equipo. Una dirección que no se puede leer cuenta como remota.
 */
export function isLocalUrl(url: string): boolean {
  let host: string
  try {
    host = new URL(url).hostname.toLowerCase()
  } catch {
    return false
  }
  if (host === 'localhost' || host === '[::1]') return true
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)
}

export const BuiltinTemplateSchema = z.enum(['tests', 'crud', 'docs'])
export type BuiltinTemplate = z.infer<typeof BuiltinTemplateSchema>

/** Plantilla de encargo de un proyecto: la palabra tras `@local`. */
export const JobTemplateSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string().regex(/^[a-z0-9][a-z0-9-]{0,23}$/),
    description: z.string().max(200),
    instructions: z.string().max(8000),
    /** `null` = las carpetas permitidas del Delineante. */
    allowedDirs: z.array(RelDirSchema).max(50).nullable(),
    runChecks: z.boolean(),
    /** Plantilla de serie de la que viene, para «Restaurar». */
    builtin: BuiltinTemplateSchema.optional()
  })
  .strict()
export type JobTemplate = z.infer<typeof JobTemplateSchema>

/** Tiempo máximo por defecto de un comando de comprobación. */
export const DEFAULT_CHECK_TIMEOUT_S = 300

/** `types` y `lint` se pasan también antes del encargo para separar los errores que ya había. */
export const CheckKindSchema = z.enum(['types', 'lint', 'tests', 'other'])
export type CheckKind = z.infer<typeof CheckKindSchema>

export const CheckCommandSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string().trim().min(1).max(40),
    command: z.string().trim().min(1).max(500),
    timeoutS: z.number().int().min(5).max(1800),
    kind: CheckKindSchema,
    enabled: z.boolean()
  })
  .strict()
export type CheckCommand = z.infer<typeof CheckCommandSchema>

/** Datos del Delineante en las preferencias de un proyecto. */
export const ProjectDelineanteSchema = z
  .object({
    /** Sin campo = aún no se han sembrado las de serie. */
    templates: z.array(JobTemplateSchema).max(30).optional(),
    checks: z.array(CheckCommandSchema).max(10).optional(),
    /** sha256 de los comandos que confirmó el usuario. */
    checksConfirmedHash: z.string().max(100).optional()
  })
  .strict()
export type ProjectDelineante = z.infer<typeof ProjectDelineanteSchema>

/* ── Paula y sus cerebros ── */

/** Servidores que OpenClod sabe manejar; `other` = compatible con OpenAI, sin gestión. */
export const ServerKindSchema = z.enum(['lmstudio', 'ollama', 'other'])
export type ServerKind = z.infer<typeof ServerKindSchema>

/** Servidores que OpenClod enciende, carga y libera. */
export const ManagedServerIdSchema = z.enum(['lmstudio', 'ollama'])
export type ManagedServerId = z.infer<typeof ManagedServerIdSchema>

/** `lmstudio`, `ollama` o el uuid de un servidor «otro». */
export const ServerIdSchema = z.union([ManagedServerIdSchema, z.string().uuid()])
export type ServerId = z.infer<typeof ServerIdSchema>

/** Dirección de serie de cada servidor gestionado. */
export const DEFAULT_SERVER_URL: Record<ManagedServerId, string> = {
  lmstudio: 'http://127.0.0.1:1234',
  ollama: 'http://127.0.0.1:11434'
}

/** Sin `/v1` final; se normaliza al guardar. */
export const BaseUrlSchema = z.url({ protocol: /^https?$/ }).max(300)

export const ManagedServerSchema = z
  .object({
    /** Sin campo = la de serie (`DEFAULT_SERVER_URL`). */
    baseUrl: BaseUrlSchema.optional(),
    /** La clave se guarda cifrada aparte, por servidor; aquí solo si la hay. */
    hasKey: z.boolean(),
    /** El usuario aceptó que la dirección no es de este equipo. */
    remoteConfirmed: z.boolean().optional()
  })
  .strict()
export type ManagedServer = z.infer<typeof ManagedServerSchema>

export const OtherServerSchema = z
  .object({
    id: z.string().uuid(),
    /** «llama.cpp», «vLLM»… */
    name: z.string().trim().min(1).max(40),
    baseUrl: BaseUrlSchema,
    /** Estos servidores no informan de su memoria de trabajo: se escribe a mano. */
    contextTokens: z.number().int().min(4096).max(1_048_576),
    hasKey: z.boolean(),
    remoteConfirmed: z.boolean().optional()
  })
  .strict()
export type OtherServer = z.infer<typeof OtherServerSchema>

/** Valores por defecto de un cerebro nuevo. */
export const DEFAULT_BRAIN = {
  temperature: 0.2,
  maxOutputTokens: 8192,
  responseTimeoutS: 300
} as const

export const BrainSchema = z
  .object({
    /** Al convertir desde perfiles de conexión, el id del perfil del que viene. */
    id: z.string().uuid(),
    nickname: z.string().trim().min(1).max(30),
    tag: z.string().trim().max(30),
    server: ServerIdSchema,
    /** Clave del modelo en su servidor (`qwen/qwen3-coder-30b`, `qwen3:14b`). */
    model: z.string().min(1).max(200),
    temperature: z.number().min(0).max(2),
    maxOutputTokens: z.number().int().min(256).max(65_536),
    /** Tiempo máximo sin recibir datos del servidor. */
    responseTimeoutS: z.number().int().min(10).max(1800),
    /** Resultado de la prueba de herramientas; sin campo = no hizo falta probar. */
    tools: z.enum(['ok', 'failed']).optional()
  })
  .strict()
export type Brain = z.infer<typeof BrainSchema>

/** Valores por defecto de los ajustes de Paula. */
export const DEFAULT_PAULA = {
  instructions: '',
  allowedDirs: ['src', 'tests'],
  maxSteps: 40,
  maxFiles: 20,
  retries: 2
} as const

export const PaulaSettingsSchema = z
  .object({
    /** Markdown del usuario. */
    instructions: z.string().max(8000),
    allowedDirs: z.array(RelDirSchema).max(50),
    maxSteps: z.number().int().min(5).max(200),
    maxFiles: z.number().int().min(1).max(200),
    retries: z.number().int().min(0).max(3)
  })
  .strict()
export type PaulaSettings = z.infer<typeof PaulaSettingsSchema>

/** Minutos sin encargos tras los que se libera la gráfica; 0 = «No liberar». */
export const IDLE_UNLOAD_OPTIONS = [5, 10, 30, 60, 0] as const
export type IdleUnloadMinutes = (typeof IDLE_UNLOAD_OPTIONS)[number]
export const IdleUnloadSchema = z.literal(IDLE_UNLOAD_OPTIONS)
export const DEFAULT_IDLE_UNLOAD_MIN: IdleUnloadMinutes = 10

export const ServersConfigSchema = z
  .object({
    lmstudio: ManagedServerSchema,
    ollama: ManagedServerSchema,
    others: z.array(OtherServerSchema).max(10)
  })
  .strict()
export type ServersConfig = z.infer<typeof ServersConfigSchema>

/** Paula, sus cerebros y los servidores en `state.json` (sin claves). */
export const LocalAiStateSchema = z
  .object({
    version: z.literal(2),
    paula: PaulaSettingsSchema,
    brains: z.array(BrainSchema).max(20),
    servers: ServersConfigSchema,
    lastBrainId: z.string().uuid().nullable(),
    idleUnloadMin: IdleUnloadSchema
  })
  .strict()
export type LocalAiState = z.infer<typeof LocalAiStateSchema>

export function defaultLocalAi(): LocalAiState {
  return {
    version: 2,
    paula: { ...DEFAULT_PAULA, allowedDirs: [...DEFAULT_PAULA.allowedDirs] },
    brains: [],
    servers: { lmstudio: { hasKey: false }, ollama: { hasKey: false }, others: [] },
    lastBrainId: null,
    idleUnloadMin: DEFAULT_IDLE_UNLOAD_MIN
  }
}

/* Para la interfaz; no se guardan. */

/** «¿Cabe en el equipo?»: `unknown` = no se pudo estimar. */
export type Fit = 'good' | 'slow' | 'none' | 'unknown'

export interface FitInfo {
  fit: Fit
  /** Memoria de trabajo con la que se cargaría; `null` si no cabe. */
  contextTokens: number | null
}

export interface ModelOption {
  server: ServerId
  key: string
  /** Nombre para mostrar («Qwen3 Coder 30B»); si el servidor no lo da, la clave. */
  name: string
  /** Apodo propuesto («Qwen3 Coder»). */
  suggestedNickname: string
  /** `false` = el servidor dice que no está preparado para herramientas; `null` = no lo dice. */
  toolsHint: boolean | null
  fit: FitInfo
}

export interface ServerInfo {
  id: ServerId
  kind: ServerKind
  /** «LM Studio», «Ollama» o el nombre del «otro». */
  label: string
  /** `other`: siempre `true`. */
  installed: boolean
  running: boolean
  /** Versión sin lo que OpenClod necesita. */
  outdated: boolean
  /** Cerebro cargado por OpenClod en este servidor, si hay. */
  loaded: { brainId: string | null; model: string; contextTokens: number } | null
  /** Modelos cargados por otros, solo nombres. */
  foreign: string[]
}

export type PaulaProgress =
  | { phase: 'starting'; server: ServerId; label: string }
  | { phase: 'loading'; brainId: string; label: string }
  | { phase: 'ready' }
  | { phase: 'error'; message: string }

export interface BrainTestStep {
  key: 'server' | 'load' | 'reply' | 'tools'
  /** `warn` = pasa con aviso; `skipped` = sin probar porque falló uno anterior. */
  status: 'ok' | 'warn' | 'fail' | 'skipped'
  /** Tiempo de respuesta; `null` si no se probó. */
  ms: number | null
  /** Texto traducido para el usuario. */
  message: string
  /** Paso `load` que falló porque otros modelos ocupan la gráfica: ofrece liberarlos. */
  blocked?: string[]
}

/* ── Encargos (en `userData/delineante/`, no en `state.json`) ── */

export type ToolName = 'list_files' | 'search' | 'read_file' | 'write_file' | 'edit_file'

export type JobStatus =
  // activos
  | 'queued'
  | 'preparing'
  | 'working'
  | 'checking'
  // pendiente de revisión
  | 'review'
  // cerrados (`partial` = unos archivos aceptados y otros rechazados)
  | 'accepted'
  | 'rejected'
  | 'partial'
  // terminan en revisión si hay cambios
  | 'failed'
  | 'stopped'
  | 'interrupted'

export const ACTIVE_JOB_STATUSES: readonly JobStatus[] = [
  'queued',
  'preparing',
  'working',
  'checking'
]

/** Cerrados: ya no cambian. `failed`, `stopped` e `interrupted` = sin cambios que revisar. */
export const CLOSED_JOB_STATUSES: readonly JobStatus[] = [
  'accepted',
  'rejected',
  'partial',
  'failed',
  'stopped',
  'interrupted'
]

export const JobStatusSchema = z.enum([
  'queued',
  'preparing',
  'working',
  'checking',
  'review',
  'accepted',
  'rejected',
  'partial',
  'failed',
  'stopped',
  'interrupted'
])

/** Por qué acabó un encargo antes de tiempo; con cambios, el encargo queda en revisión. */
export type JobOutcomeReason = 'steps' | 'timeout' | 'server' | 'stopped' | 'checks' | 'interrupted'

export interface JobStep {
  /** ISO. */
  at: string
  tool: ToolName | 'message' | 'error'
  /** Ruta o patrón sobre el que actuó. */
  target?: string
  ok: boolean
  note?: string
}

export interface CheckResult {
  checkId: string
  name: string
  ok: boolean
  durationMs: number
  newErrors: number
  preexisting: number
  /** Recortada a 8 KB. */
  output: string
}

export interface JobRound {
  kind: 'initial' | 'retry' | 'correction'
  /** Errores de las comprobaciones o texto de «Corregir». */
  feedback?: string
  steps: JobStep[]
  checks: CheckResult[]
}

export interface JobFile {
  /** Relativa al proyecto, con `/`. */
  path: string
  change: 'created' | 'modified'
  /** `absent` si no existía; si no, sha256 de la copia. */
  snapshot: 'absent' | string
  /** sha256 del contenido que dejó el Delineante. */
  afterHash: string
  /** Carpeta más alta que no existía al crear el archivo; se borra al restaurar si queda vacía. */
  createdDir?: string
  decision?: 'accepted' | 'rejected'
}

export interface Job {
  id: string
  projectId: string
  sessionId: string | null
  /** Cerebro que lo hizo; en un encargo antiguo, el perfil de conexión del que viene. */
  brainId: string
  /** «Apodo · Etiqueta», fijado al crearlo. */
  brainLabel: string
  /** Solo en encargos anteriores a los cerebros. */
  agentId?: string
  connectionId?: string
  model: string
  /** Nombre de la plantilla. */
  template: string | null
  /** Texto sin «@local [plantilla]». */
  request: string
  mentions: string[]
  attachments: { name: string; chars: number }[]
  /** Primera línea de la petición, ≤ 80 caracteres. */
  title: string
  status: JobStatus
  outcome?: { reason: JobOutcomeReason; detail?: string }
  /** ISO. */
  createdAt: string
  startedAt?: string
  endedAt?: string
  /** La inicial, más reintentos y correcciones. */
  rounds: JobRound[]
  files: JobFile[]
  /** Último mensaje del modelo. */
  summary: string | null
  usage: { promptTokens: number; completionTokens: number } | null
}

/** Lo que viaja en listas y eventos: sin pasos ni salidas de las comprobaciones. */
export type JobSummary = Omit<Job, 'rounds' | 'summary'> & {
  /** Rondas hechas. */
  rounds: number
  /** Comprobaciones de la última ronda, sin salida. */
  checks: Omit<CheckResult, 'output'>[]
}

/** Estado de Paula para la píldora de la cabecera. */
export interface DelineanteStatus {
  /**
   * `unconfigured` = sin cerebros; `unavailable` = su servidor no está instalado o no se puede
   * encender. Un servidor apagado que OpenClod enciende solo cuenta como `idle`.
   */
  state: 'unconfigured' | 'unavailable' | 'idle' | 'starting' | 'loading' | 'working' | 'review'
  /** Servidor que se enciende o cerebro que se carga («LM Studio», «Coder»). */
  label?: string
  /** Encargos en cola, sin contar el que está en marcha. */
  queued: number
  /** Encargos pendientes de revisión. */
  review: number
  /** Id del encargo en marcha (de cualquier proyecto). */
  running: string | null
  /** Ids de la cola en el orden en que se harán, de todos los proyectos. */
  queue: string[]
}

/* ── IPC ── */

/**
 * Fase de un encargo en marcha. `starting`, `loading` y `blocked` son partes de `preparing`:
 * encender el servidor, cargar el cerebro y esperar a que el usuario deje liberar la gráfica.
 */
export type JobPhase = 'preparing' | 'starting' | 'loading' | 'blocked' | 'working' | 'checking'

/** Paso de un encargo en marcha (`delineante:step`), como mucho uno cada 100 ms. */
export interface JobStepEvent {
  jobId: string
  projectId: string
  phase: JobPhase
  /** Ronda en curso: `n` = número de reintento o de corrección (0 en la inicial). */
  round: { kind: JobRound['kind']; n: number; retries: number }
  /** Último paso, o `null` si aún no hay. */
  step: JobStep | null
  /** Archivos tocados hasta ahora. */
  files: number
  elapsedMs: number
  /** Fase `blocked`: modelos ajenos que ocupan la gráfica. */
  blocked?: { foreign: string[] }
}

/** Ruta relativa al proyecto, con `/` y sin `..`. */
export const JobPathSchema = z
  .string()
  .min(1)
  .max(1024)
  .refine((path) => isSafeRelativeDir(path), {
    message: 'Ruta no válida: relativa, con «/» y sin «..».'
  })

const IdSchema = z.string().uuid()
const ProjectRef = { projectId: IdSchema }

export const REQUEST_MAX = 20_000
export const MENTIONS_MAX = 20
export const ATTACHMENTS_MAX_CHARS = 200 * 1024
export const FEEDBACK_MAX = 5000

export const ProjectRefInputSchema = z.object(ProjectRef).strict()

export const SaveTemplatesInputSchema = z
  .object({ ...ProjectRef, templates: z.array(JobTemplateSchema).max(30) })
  .strict()
  .refine(({ templates }) => new Set(templates.map((tpl) => tpl.name)).size === templates.length, {
    message: 'Hay dos plantillas con el mismo nombre.'
  })

export const RestoreTemplateInputSchema = z
  .object({ ...ProjectRef, builtin: BuiltinTemplateSchema })
  .strict()

export const SaveChecksInputSchema = z
  .object({ ...ProjectRef, checks: z.array(CheckCommandSchema).max(10), confirm: z.boolean() })
  .strict()

export const JobAttachmentSchema = z
  .object({ name: z.string().min(1).max(260), text: z.string().max(ATTACHMENTS_MAX_CHARS) })
  .strict()
export type JobAttachment = z.infer<typeof JobAttachmentSchema>

/** Adjunto del compositor: un archivo del disco, que el main lee antes de crear el encargo. */
export const JobAttachmentFileSchema = z
  .object({ name: z.string().min(1).max(260), path: z.string().min(1).max(1024) })
  .strict()

export const CreateJobInputSchema = z
  .object({
    ...ProjectRef,
    sessionId: z.string().min(1).max(100).nullable().optional(),
    template: JobTemplateSchema.shape.name.nullable().optional(),
    request: z.string().trim().min(1).max(REQUEST_MAX),
    mentions: z.array(JobPathSchema).max(MENTIONS_MAX),
    attachments: z.array(z.union([JobAttachmentSchema, JobAttachmentFileSchema])).max(20),
    /** Sin campo, el último cerebro usado. */
    brainId: IdSchema.optional(),
    /** Crear aunque toque archivos de otro encargo pendiente. */
    force: z.boolean().optional()
  })
  .strict()
  .refine(
    ({ attachments }) =>
      attachments.reduce((sum, a) => sum + ('text' in a ? a.text.length : 0), 0) <=
      ATTACHMENTS_MAX_CHARS,
    { message: 'Los adjuntos pasan de 200 KB.' }
  )
export type CreateJobRequest = z.infer<typeof CreateJobInputSchema>
/** El encargo con el texto de los adjuntos ya leído: lo que recibe el servicio. */
export type CreateJobInput = Omit<CreateJobRequest, 'attachments'> & {
  attachments: JobAttachment[]
}

export const ListJobsInputSchema = z
  .object({
    ...ProjectRef,
    status: z.array(JobStatusSchema).max(11).optional(),
    sessionId: z.string().min(1).max(100).optional(),
    limit: z.number().int().min(1).max(500).optional()
  })
  .strict()

export const JobRefInputSchema = z.object({ ...ProjectRef, jobId: IdSchema }).strict()

export const JobIdInputSchema = z.object({ jobId: IdSchema }).strict()

export const JobDiffInputSchema = z
  .object({ ...ProjectRef, jobId: IdSchema, path: JobPathSchema })
  .strict()

export const ReorderJobsInputSchema = z
  .object({ ...ProjectRef, jobIds: z.array(IdSchema).max(500) })
  .strict()

export const AcceptJobInputSchema = z
  .object({ ...ProjectRef, jobId: IdSchema, paths: z.array(JobPathSchema).max(200).optional() })
  .strict()

export const RejectJobInputSchema = z
  .object({
    ...ProjectRef,
    jobId: IdSchema,
    paths: z.array(JobPathSchema).max(200).optional(),
    /** Restaurar también los que han cambiado después del Delineante. */
    force: z.boolean().optional()
  })
  .strict()

export const CorrectJobInputSchema = z
  .object({
    ...ProjectRef,
    jobId: IdSchema,
    feedback: z.string().trim().min(1).max(FEEDBACK_MAX)
  })
  .strict()

/** Configuración del Delineante en un proyecto (`delineante:projectConfig`). */
export interface DelineanteProjectConfig {
  templates: JobTemplate[]
  checks: CheckCommand[]
  /** Los comandos habilitados coinciden con los que confirmó el usuario. */
  checksConfirmed: boolean
  /** Comandos que propone `package.json` si aún no hay ninguno. */
  suggested: CheckCommand[]
}

/** Paula, sus cerebros y sus servidores para Ajustes (`paula:get`); sin claves. */
export interface PaulaConfig {
  paula: PaulaSettings
  brains: Brain[]
  servers: ServersConfig
  lastBrainId: string | null
  idleUnloadMin: IdleUnloadMinutes
  /** Se pueden guardar claves cifradas. */
  safeStorage: boolean
  /** Se pudo medir la memoria de la gráfica; si no, «¿cabe?» solo cuenta con la RAM. */
  gpuMeasured: boolean
}

export const ServersInputSchema = z.object({ refresh: z.boolean().optional() }).strict()

export const ModelsInputSchema = z.object({ server: ServerIdSchema }).strict()

/** Cerebro a guardar: `tools` lo pone el main con la prueba. */
export const SaveBrainInputSchema = BrainSchema.omit({ tools: true })

export const BrainRefInputSchema = z.object({ id: IdSchema }).strict()

export const TestBrainInputSchema = z
  .object({
    id: IdSchema,
    /** El usuario aceptó liberar los modelos ajenos que estorban. */
    allowFreeForeign: z.boolean().optional()
  })
  .strict()

export const SetIdleInputSchema = z.object({ minutes: IdleUnloadSchema }).strict()

/** LM Studio u Ollama: `baseUrl: null` vuelve a la dirección de serie. */
export const SaveManagedServerInputSchema = z
  .object({
    id: ManagedServerIdSchema,
    baseUrl: BaseUrlSchema.nullable().optional(),
    remoteConfirmed: z.boolean().optional()
  })
  .strict()

export const SaveServerInputSchema = z.union([
  SaveManagedServerInputSchema,
  OtherServerSchema.omit({ hasKey: true })
])
export type SaveServerInput = z.infer<typeof SaveServerInputSchema>

export const ServerRefInputSchema = z.object({ id: IdSchema }).strict()

export const SetKeyInputSchema = z
  .object({ server: ServerIdSchema, key: z.string().min(1).max(500).nullable() })
  .strict()

/** Respuesta a «Hay otro modelo ocupando la gráfica. ¿Lo libero?». */
export const FreeMemoryInputSchema = z.object({ jobId: IdSchema, free: z.boolean() }).strict()

/** Resultado de «Probar» que llega por `paula:brainTested`. */
export interface BrainTested {
  id: string
  /** `null` = no se llegó a probar si usa herramientas (falló antes). */
  tools: 'ok' | 'failed' | null
  steps: BrainTestStep[]
}

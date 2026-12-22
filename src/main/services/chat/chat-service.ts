import type { Options } from '@anthropic-ai/claude-agent-sdk'
import type { LimitWindow } from '../../../shared/usage'
import type {
  ChatActiveEntry,
  ChatAttachment,
  ChatCatalog,
  ChatEvent,
  ChatMode,
  ChatPermissionInput,
  ChatPluginError,
  ChatSnapshot
} from '../../../shared/chat'
import { logger as defaultLogger, type Logger } from '../logger'
import { AttachmentError, buildUserContent, type UserContent } from './attachments'
import { checkCwd, cwdErrorMessage } from './claude-runtime'
import { ChatSession, IncognitoRestartError, type QueryFactory } from './chat-session'
import type { SddRole } from '../../../shared/spec'
import { t } from '../../i18n'
import { pathKey } from '../paths'

/**
 * Registro de las sesiones de chat activas. Varias a la vez, sin límite
 *; una en reposo se cierra tras 10 min sin actividad ni tareas vivas y el
 * siguiente mensaje la reanuda. Las de Claude Code las escribe Claude Code: la app nunca escribe
 * en su carpeta.
 */

export const IDLE_CLOSE_MS = 10 * 60_000
const IDLE_CHECK_MS = 60_000

/** Error previsto: la capa IPC lo pasa tal cual al renderer. */
export class ChatServiceError extends Error {
  constructor(
    readonly code: 'INVALID_CWD' | 'NOT_FOUND' | 'INVALID_ARGS',
    message: string
  ) {
    super(message)
    this.name = 'ChatServiceError'
  }
}

/** Sesión que reanudar: la última de su conversación, su carpeta y el último modelo. */
export interface ResumeTarget {
  sessionId: string
  cwd: string
  model?: string
}

export interface ChatServiceDeps {
  query: QueryFactory
  /** Opciones comunes (`baseOptions`); se leen en cada sesión nueva por si cambian los ajustes. */
  base: () => Options
  claudeDir: () => string
  resumeTarget: (sessionId: string) => ResumeTarget | null
  emit: (event: ChatEvent) => void
  onTurnEnd?: () => void
  onCatalog?: (catalog: ChatCatalog) => void
  /** Plugins que no se cargaron en el último `init` de una sesión. */
  onPluginErrors?: (errors: ChatPluginError[]) => void
  onRateLimit?: (window: LimitWindow) => void
  /** Claude en Chrome por defecto en esa carpeta (preferencia del proyecto). */
  chromeDefault?: (cwd: string) => boolean
  /** Una sesión nueva (no de incógnito) recibió su id: meterla en su carpeta, fijar su contexto. */
  onNewSession?: (sessionId: string, info: NewSessionInfo) => void
  /** Vuelve a tener proceso una sesión ya empezada (se reanuda o se reabre tras cerrarse). */
  onSessionOpened?: (sessionId: string, cwd: string) => void
  /**
   * Una sesión se cierra o su proceso termina: todos los ids por los que se la conocía. Puede
   * llegar más de una vez por sesión (proceso terminado y luego cerrada).
   */
  onSessionEnded?: (sessionIds: string[]) => void
  /**
   * Contexto de OpenClod para una sesión nueva en `cwd` (y carpeta de sesiones), con las pautas
   * del modo SDD si viene `sdd`. `base: false`: solo las pautas.
   */
  contextFor?: (
    cwd: string,
    folderId: string | undefined,
    options?: { sdd?: SddRole; base?: boolean }
  ) => Promise<string>
  /**
   * Carpetas fuera de `cwd` que necesita la sesión (las specs del almacén de OpenClod). Al empezar
   * llega su carpeta y su papel SDD; al reanudar, el id de la sesión.
   */
  extraDirs?: (
    cwd: string,
    info: { folderId?: string; sdd?: SddRole; sessionId?: string }
  ) => Promise<string[]>
  /** Contexto que se fijó al empezar la conversación de `sessionId`, o `null`. */
  appliedContext?: (sessionId: string) => Promise<string | null>
  /** Modelos conocidos: `setModel` solo acepta estos (y `null`). */
  knownModels?: () => string[]
  log?: Pick<Logger, 'info' | 'warn' | 'error'>
  now?: () => number
  closeGraceMs?: number
}

export interface NewSessionInfo {
  /** Carpeta de trabajo comprobada (ruta real). */
  cwd: string
  folderId?: string
  /** Contexto enviado (vacío si no había). */
  context: string
  /** Papel en el modo SDD. */
  sdd?: SddRole
}

export interface StartArgs {
  cwd: string
  text: string
  attachments?: ChatAttachment[] | undefined
  uuid?: string
  model?: string | null
  mode?: ChatMode
  chrome?: boolean
  /** No se guarda en disco: al cerrarla desaparece. */
  incognito?: boolean
  /** Carpeta de sesiones donde nace. */
  folderId?: string
  /** `false`: sin contexto de OpenClod (las pautas SDD, si las hay, se mandan igual). */
  context?: boolean
  /** Modo SDD: planificar una spec o hacer una de sus tareas. No vale con incógnito. */
  sdd?: SddRole
}

export interface SendArgs {
  sessionId: string
  text: string
  attachments?: ChatAttachment[] | undefined
  uuid?: string
  now?: boolean
  chrome?: boolean
}

export class ChatService {
  private readonly sessions = new Set<ChatSession>()
  private readonly bySessionId = new Map<string, ChatSession>()
  private readonly log: Pick<Logger, 'info' | 'warn' | 'error'>
  private readonly now: () => number
  private timer: ReturnType<typeof setInterval> | null = null

  constructor(private readonly deps: ChatServiceDeps) {
    this.log = deps.log ?? defaultLogger
    this.now = deps.now ?? Date.now
  }

  /** Sesión nueva en una carpeta. */
  async start(args: StartArgs): Promise<{ chatId: string; uuid: string }> {
    // Una sesión de incógnito no se guarda: no puede planificar ni enlazarse a una tarea.
    if (args.sdd && args.incognito) {
      throw new ChatServiceError('INVALID_ARGS', t('El modo SDD no está disponible en incógnito.'))
    }
    const check = await checkCwd(args.cwd, this.deps.claudeDir())
    if (!check.ok) throw new ChatServiceError('INVALID_CWD', cwdErrorMessage(check.reason))
    const content = await this.content(args.text, args.attachments)
    const base = args.context !== false
    const context =
      base || args.sdd
        ? await this.contextOf(check.path, args.folderId, {
            ...(args.sdd ? { sdd: args.sdd } : {}),
            ...(base ? {} : { base: false })
          })
        : ''
    const addDirs = args.incognito
      ? []
      : await this.dirsOf(check.path, {
          ...(args.folderId ? { folderId: args.folderId } : {}),
          ...(args.sdd ? { sdd: args.sdd } : {})
        })
    const session = this.create(
      {
        cwd: check.path,
        ...(addDirs.length > 0 ? { addDirs } : {}),
        ...(args.model !== undefined ? { model: args.model } : {}),
        ...(args.mode ? { mode: args.mode } : {}),
        chrome: args.chrome ?? this.deps.chromeDefault?.(check.path) ?? false,
        ...(args.incognito ? { incognito: true } : {}),
        ...(context ? { context } : {})
      },
      {
        cwd: check.path,
        ...(args.folderId ? { folderId: args.folderId } : {}),
        context,
        ...(args.sdd ? { sdd: args.sdd } : {})
      }
    )
    const uuid = session.send(content.text, args.uuid, false, content.images)
    this.log.info(
      'chat',
      `Sesión nueva ${session.chatId}${session.incognito ? ' (incógnito)' : ''}`
    )
    return { chatId: session.chatId, uuid }
  }

  /** Mensaje a una sesión: si no está activa, se reanuda la última de su conversación. */
  async send(args: SendArgs): Promise<{ chatId: string; uuid: string }> {
    // Los adjuntos se validan antes de reanudar nada: un error no deja un proceso abierto.
    const content = await this.content(args.text, args.attachments)
    let session = this.bySessionId.get(args.sessionId)
    // Con el proceso terminado, este mensaje vuelve a arrancarlo.
    let opened = session?.status === 'closed'
    if (!session) {
      const target = this.deps.resumeTarget(args.sessionId)
      if (!target) throw new ChatServiceError('NOT_FOUND', t('La sesión ya no existe.'))
      session = this.bySessionId.get(target.sessionId)
      opened = session?.status === 'closed'
      if (!session) {
        const check = await checkCwd(target.cwd, this.deps.claudeDir())
        if (!check.ok) {
          throw new ChatServiceError(
            'INVALID_CWD',
            check.reason === 'missing'
              ? t('La carpeta de esta sesión ya no existe.')
              : cwdErrorMessage(check.reason)
          )
        }
        const model = this.validModel(target.model)
        // El contexto con el que empezó: se reenvía igual (fijado).
        const context = await this.appliedOf(target.sessionId)
        const addDirs = await this.dirsOf(check.path, { sessionId: target.sessionId })
        // Otro mensaje pudo reanudarla mientras se leía el contexto.
        const running = this.bySessionId.get(target.sessionId)
        opened = !running || running.status === 'closed'
        session =
          running ??
          this.create({
            cwd: check.path,
            resume: target.sessionId,
            ...(addDirs.length > 0 ? { addDirs } : {}),
            ...(model ? { model } : {}),
            chrome: args.chrome ?? this.deps.chromeDefault?.(check.path) ?? false,
            ...(context ? { context } : {})
          })
        // El renderer puede seguir usando el id que tenía (la sesión anterior de la cadena).
        if (args.sessionId !== target.sessionId) this.bySessionId.set(args.sessionId, session)
        this.log.info('chat', `Sesión ${target.sessionId} reanudada (${session.chatId})`)
      }
    }
    const uuid = session.send(content.text, args.uuid, args.now === true, content.images)
    if (opened)
      this.notify(() =>
        this.deps.onSessionOpened?.(session.sessionId ?? args.sessionId, session.cwd)
      )
    return { chatId: session.chatId, uuid }
  }

  /** Avisos hacia fuera: un fallo se registra y no afecta al chat. */
  private notify(fn: () => void): void {
    try {
      fn()
    } catch (error) {
      this.log.error('chat', error)
    }
  }

  /** Ids por los que se conoce a la sesión (el suyo y los de la cadena que la reanudó). */
  private idsOf(session: ChatSession): string[] {
    const ids = new Set<string>()
    if (session.sessionId) ids.add(session.sessionId)
    for (const [id, s] of this.bySessionId) if (s === session) ids.add(id)
    return [...ids]
  }

  private ended(session: ChatSession): void {
    const ids = this.idsOf(session)
    if (ids.length > 0) this.notify(() => this.deps.onSessionEnded?.(ids))
  }

  /** Carpetas añadidas; un fallo deja la sesión sin ellas, no sin sesión. */
  private async dirsOf(
    cwd: string,
    info: { folderId?: string; sdd?: SddRole; sessionId?: string }
  ): Promise<string[]> {
    try {
      return (await this.deps.extraDirs?.(cwd, info)) ?? []
    } catch (error) {
      this.log.error('chat', error)
      return []
    }
  }

  /** Contexto para una sesión nueva; un fallo deja la sesión sin contexto, no sin sesión. */
  private async contextOf(
    cwd: string,
    folderId: string | undefined,
    options: { sdd?: SddRole; base?: boolean }
  ): Promise<string> {
    try {
      return (await this.deps.contextFor?.(cwd, folderId, options)) ?? ''
    } catch (error) {
      this.log.error('chat', error)
      return ''
    }
  }

  private async appliedOf(sessionId: string): Promise<string> {
    try {
      return (await this.deps.appliedContext?.(sessionId)) ?? ''
    } catch (error) {
      this.log.error('chat', error)
      return ''
    }
  }

  /** Texto e imágenes del mensaje. */
  private async content(text: string, attachments: ChatAttachment[] = []): Promise<UserContent> {
    if (attachments.length === 0) return { text, images: [] }
    try {
      return await buildUserContent(text, attachments, { claudeDir: this.deps.claudeDir() })
    } catch (error) {
      if (error instanceof AttachmentError)
        throw new ChatServiceError('INVALID_ARGS', error.message)
      throw error
    }
  }

  get(sessionId: string): ChatSession | undefined {
    return this.bySessionId.get(sessionId)
  }

  require(sessionId: string): ChatSession {
    const session = this.bySessionId.get(sessionId)
    if (!session) throw new ChatServiceError('NOT_FOUND', t('La sesión no está activa.'))
    return session
  }

  queueEdit(sessionId: string, uuid: string, text: string): void {
    this.require(sessionId).queueEdit(uuid, text)
  }

  queueRemove(sessionId: string, uuid: string): void {
    this.require(sessionId).queueRemove(uuid)
  }

  queueSendNow(sessionId: string, uuid: string): void {
    this.require(sessionId).queueSendNow(uuid)
  }

  interrupt(sessionId: string): Promise<void> {
    return this.require(sessionId).interrupt()
  }

  respond(input: ChatPermissionInput): void {
    const { sessionId, ...answer } = input
    this.require(sessionId).respond(answer)
  }

  async setModel(sessionId: string, model: string | null): Promise<void> {
    if (model !== null && this.validModel(model) === undefined)
      throw new ChatServiceError('INVALID_ARGS', t('Modelo desconocido.'))
    await this.require(sessionId).setModel(model)
  }

  async setMode(sessionId: string, mode: ChatMode): Promise<void> {
    const session = this.require(sessionId)
    await rejectRestart(() => session.setMode(mode))
  }

  async setChrome(sessionId: string, enabled: boolean): Promise<void> {
    const session = this.require(sessionId)
    await rejectRestart(() => session.setChrome(enabled))
  }

  stopTask(sessionId: string, taskId: string): Promise<void> {
    return this.require(sessionId).stopTask(taskId)
  }

  /**
   * Los plugins cambiaron: recargan las sesiones con proceso; las que trabajan, al terminar el
   * turno. `projectCwd`: el cambio es de ámbito `local` y solo afecta a las de esa carpeta.
   */
  reloadPluginsAll(projectCwd?: string): void {
    const key = projectCwd ? pathKey(projectCwd) : null
    for (const session of this.sessions) {
      if (key && pathKey(session.cwd) !== key) continue
      session.pluginsChanged()
    }
  }

  /** «Recargar plugins»: aplica la recarga que Claude Code retuvo. */
  reloadPlugins(sessionId: string): Promise<void> {
    return this.require(sessionId).reloadPlugins(true)
  }

  reconcile(sessionId: string, uuids: string[]): void {
    this.bySessionId.get(sessionId)?.reconcile(uuids)
  }

  snapshot(sessionId: string): ChatSnapshot | null {
    return this.bySessionId.get(sessionId)?.snapshot() ?? null
  }

  active(): ChatActiveEntry[] {
    return [...this.sessions].map((s) => ({
      chatId: s.chatId,
      sessionId: s.sessionId,
      status: s.status,
      incognito: s.incognito
    }))
  }

  /** Para la confirmación al cerrar la app. */
  busy(): { working: number; waiting: number } {
    let working = 0
    let waiting = 0
    for (const s of this.sessions) {
      if (s.pendingPermissions > 0) waiting += 1
      else if (s.working) working += 1
    }
    return { working, waiting }
  }

  /** Para eliminar una conversación: `active` si Claude trabaja o espera. */
  chatState(sessionId: string): 'active' | 'idle' | null {
    const session = this.bySessionId.get(sessionId)
    if (!session || session.status === 'closed') return session ? 'idle' : null
    return session.status === 'idle' ? 'idle' : 'active'
  }

  /**
   * Hay algún chat trabajando, arrancando o esperando en `cwd`, también de incógnito o recién
   * creado (aún sin sesión en el índice).
   */
  busyIn(cwd: string): boolean {
    const key = pathKey(cwd)
    return [...this.sessions].some(
      (s) => s.status !== 'idle' && s.status !== 'closed' && pathKey(s.cwd) === key
    )
  }

  /**
   * Cierre explícito: libera el proceso; el siguiente mensaje reanuda. Una de incógnito
   * no se puede reanudar: cerrarla la borra.
   */
  async close(sessionId: string): Promise<void> {
    const session = this.bySessionId.get(sessionId)
    if (!session) return
    this.forget(session)
    await session.close()
  }

  /** Cierra todo de forma ordenada (salida de la app). */
  async closeAll(): Promise<void> {
    this.stopTimer()
    const all = [...this.sessions]
    for (const s of all) this.forget(s)
    await Promise.all(
      all.map(async (s) => {
        await s.interrupt().catch(() => undefined)
        await s.close()
      })
    )
  }

  /** Cierra las sesiones en reposo sin actividad desde hace `IDLE_CLOSE_MS`. */
  sweepIdle(): void {
    const now = this.now()
    for (const session of [...this.sessions]) {
      if (session.idleForClose && now - session.lastActivity > IDLE_CLOSE_MS) {
        this.log.info('chat', `Sesión ${session.chatId} cerrada por inactividad`)
        this.forget(session)
        void session.close()
      }
    }
  }

  /** Consulta de uso por el primer chat con proceso vivo, o `null`. */
  readUsage(): Promise<unknown> | null {
    for (const session of this.sessions) {
      const call = session.readUsage()
      if (call) return call
    }
    return null
  }

  get size(): number {
    return this.sessions.size
  }

  /** `info`: solo para sesiones nuevas; se entrega con su primer id (`onNewSession`). */
  private create(
    init: ConstructorParameters<typeof ChatSession>[0],
    info?: NewSessionInfo
  ): ChatSession {
    const fresh = !init.resume && !init.incognito
    let self: ChatSession | null = null
    const session = new ChatSession(init, {
      query: this.deps.query,
      base: this.deps.base(),
      emit: (event) => {
        this.deps.emit(event)
        // El proceso terminó (cierre, error o fin propio): la sesión deja de estar viva.
        if (self && event.kind === 'status' && event.status === 'closed') this.ended(self)
      },
      onTurnEnd: () => this.deps.onTurnEnd?.(),
      // Si Claude Code la continuó en otra sesión, se llega por los dos ids.
      onSessionId: (s, previous) => {
        if (!s.sessionId) return
        this.bySessionId.set(s.sessionId, s)
        const id = s.sessionId
        if (fresh && previous === null) {
          this.notify(() => this.deps.onNewSession?.(id, info ?? { cwd: s.cwd, context: '' }))
        }
      },
      ...(this.deps.onCatalog ? { onCatalog: this.deps.onCatalog } : {}),
      ...(this.deps.onPluginErrors ? { onPluginErrors: this.deps.onPluginErrors } : {}),
      ...(this.deps.onRateLimit ? { onRateLimit: this.deps.onRateLimit } : {}),
      log: this.log,
      now: this.now,
      ...(this.deps.closeGraceMs !== undefined ? { closeGraceMs: this.deps.closeGraceMs } : {})
    })
    self = session
    this.sessions.add(session)
    if (init.resume) this.bySessionId.set(init.resume, session)
    this.startTimer()
    return session
  }

  private forget(session: ChatSession): void {
    if (!this.sessions.has(session)) return
    this.ended(session)
    this.sessions.delete(session)
    for (const [id, s] of [...this.bySessionId]) if (s === session) this.bySessionId.delete(id)
    if (this.sessions.size === 0) this.stopTimer()
  }

  private validModel(model: string | undefined): string | undefined {
    if (!model) return undefined
    const known = this.deps.knownModels?.()
    if (!known || known.length === 0) return model
    return known.includes(model) ? model : undefined
  }

  private startTimer(): void {
    if (this.timer) return
    this.timer = setInterval(() => this.sweepIdle(), IDLE_CHECK_MS)
    this.timer.unref?.()
  }

  private stopTimer(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }
}

/** El cambio pedido haría perder una sesión de incógnito: error previsto para el renderer. */
async function rejectRestart(fn: () => unknown): Promise<void> {
  try {
    await fn()
  } catch (error) {
    if (error instanceof IncognitoRestartError)
      throw new ChatServiceError('INVALID_ARGS', error.message)
    throw error
  }
}

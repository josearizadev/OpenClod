import { randomUUID } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import type { FileDiff } from '../../../shared/files'
import { TEXT_PREVIEW_MAX } from '../../../shared/files'
import type { Locale } from '../../../shared/i18n'
import {
  ACTIVE_JOB_STATUSES,
  PAULA_NAME,
  type Brain,
  type CheckCommand,
  type CreateJobInput,
  type DelineanteStatus,
  type Job,
  type JobFile,
  type JobOutcomeReason,
  type JobPhase,
  type JobRound,
  type JobStatus,
  type JobStep,
  type JobStepEvent,
  type JobSummary,
  type JobTemplate,
  type PaulaProgress,
  type PaulaSettings,
  type ServerInfo
} from '../../../shared/local-ai'
import type { State } from '../../../shared/types'
import { t } from '../../i18n'
import type { AppStore } from '../app-store'
import type { Logger } from '../logger'
import {
  resumeConversation,
  runAgent,
  startConversation,
  type AgentOptions,
  type AgentResult
} from './agent-loop'
import type { BrainRuntime, Prepared as PreparedBrain } from './brain-runtime'
import {
  confirmedChecks,
  feedback as checksFeedback,
  feedbackTokens,
  needsRetry,
  reference,
  runChecks,
  type CheckError,
  type CheckReference,
  type Runner
} from './checks'
import { DelineanteError, projectDelineante } from './config'
import { isActive, isClosed, toSummary, type JobStore, type ListFilter } from './job-store'
import type { ChatMessage } from './openai-client'
import { brainLabel, resolveBrain, setLastBrain } from './paula-config'
import { createGuard, type PathGuard } from './path-guard'
import {
  buildJobMessage,
  buildSystemPrompt,
  estimateTokens,
  readMentions,
  type JobMessage
} from './prompt'
import { createSnapshots, type Snapshots } from './snapshots'

/**
 * Cola y ciclo de los encargos de Paula. Hay una sola cola para toda la app y un solo encargo en
 * marcha: `queued → preparing → working → checking → review`. Al preparar, el gestor de cerebros
 * enciende el servidor y carga el cerebro; si un modelo ajeno estorba, el encargo espera a que el
 * usuario deje liberar la gráfica (`freeMemory`). Con cambios, el encargo siempre
 * acaba en revisión (con el motivo si se paró o falló); sin cambios se cierra. Aceptar y Rechazar
 * van por archivos, y Corregir vuelve a poner el encargo el primero de la cola.
 */

/** Intervalo mínimo entre dos `delineante:step`. */
const STEP_INTERVAL_MS = 100

export interface DelineanteEvents {
  'delineante:changed': JobSummary
  'delineante:step': JobStepEvent
  'delineante:status': DelineanteStatus
}

export interface DelineanteDeps {
  store: Pick<AppStore, 'get' | 'set'>
  jobs: JobStore
  /** Gestor de cerebros: enciende, carga y da la memoria de trabajo real. */
  runtime: Pick<BrainRuntime, 'prepare'>
  /** Último estado conocido de los servidores, o `null` si aún no se ha comprobado. */
  servers: () => ServerInfo[] | null
  claudeDir: () => string
  /** Contexto del proyecto ya compuesto (los `.md` activos). */
  projectContext: (projectId: string) => Promise<string>
  /** Archivos del proyecto, relativos y con `/`. */
  listFiles: (root: string) => Promise<string[]>
  locale: () => Locale
  emit: <C extends keyof DelineanteEvents>(channel: C, payload: DelineanteEvents[C]) => void
  notify: (job: JobSummary, agentName: string) => void
  /** El servidor ha fallado: conviene volver a comprobarlo. */
  onServerError?: () => void
  isIncognito: (sessionId: string) => boolean
  /** Paula puede trabajar; por defecto, lo que diga su ajuste. */
  enabled?: () => boolean
  log: Pick<Logger, 'info' | 'warn' | 'error'>
  /** Bucle del agente; se sustituye en los tests. */
  agent?: (conversation: readonly ChatMessage[], options: AgentOptions) => Promise<AgentResult>
  /** Ejecutor de comandos de comprobación; se sustituye en los tests. */
  runner?: Runner
  now?: () => Date
  newId?: () => string
  stepIntervalMs?: number
}

export type CreateResult = JobSummary | { overlap: string[] }
export type RejectResult = JobSummary | { conflicts: string[]; job: JobSummary }

export interface DelineanteService {
  /** Al arrancar: encargos interrumpidos y recuento de pendientes. */
  init(): Promise<void>
  create(input: CreateJobInput): Promise<CreateResult>
  list(projectId: string, filter?: ListFilter): Promise<JobSummary[]>
  get(projectId: string, jobId: string): Promise<Job>
  diff(projectId: string, jobId: string, path: string): Promise<FileDiff>
  stop(jobId: string): Promise<void>
  dequeue(jobId: string): Promise<void>
  reorder(projectId: string, jobIds: readonly string[]): void
  accept(projectId: string, jobId: string, paths?: readonly string[]): Promise<JobSummary>
  reject(
    projectId: string,
    jobId: string,
    paths?: readonly string[],
    force?: boolean
  ): Promise<RejectResult>
  correct(projectId: string, jobId: string, feedback: string): Promise<JobSummary>
  /** Respuesta a «¿Lo libero?» del encargo en marcha; `false` lo deja fallido. */
  freeMemory(jobId: string, free: boolean): void
  status(): DelineanteStatus
  /** Cambió el estado de los servidores o de los cerebros: recalcula la píldora. */
  refreshStatus(): void
  /** Hay un encargo en marcha (para el diálogo de salida). */
  running(): boolean
  /**
   * Paula se desactiva: vacía la cola (los nuevos quedan parados, las correcciones vuelven a
   * revisión) y para el encargo en marcha. No borra nada.
   */
  stopAll(): Promise<void>
  /** Para el encargo en marcha sin esperar: al volver a abrir, queda `interrupted`. */
  dispose(): void
  /** Termina cuando la cola está vacía y no hay nada en marcha (tests). */
  idle(): Promise<void>
}

interface QueueEntry {
  projectId: string
  jobId: string
}

interface Running {
  job: Job
  controller: AbortController
  phase: JobPhase
  round: JobRound
  lastStep: JobStep | null
  startedMs: number
  /** Servidor que se enciende o cerebro que se carga. */
  label?: string
  /** Fase `blocked`: modelos ajenos que estorban y cómo responder a la pregunta. */
  blocked?: string[]
  answer?: (free: boolean) => void
}

interface Texts {
  correction: (feedback: string) => string
  cuts: (names: string) => string
}

const TEXTS: Record<Locale, Texts> = {
  es: {
    correction: (feedback) =>
      `El usuario ha revisado tus cambios y pide esta corrección:\n\n${feedback}\n\nAplícala con las herramientas y, al terminar, contesta con un resumen breve de lo que has cambiado.`,
    cuts: (names) => `Recortado para que quepa en el contexto: ${names}`
  },
  en: {
    correction: (feedback) =>
      `The user has reviewed your changes and asks for this correction:\n\n${feedback}\n\nApply it with the tools and reply with a short summary of what you changed when you are done.`,
    cuts: (names) => `Cut to fit in the context: ${names}`
  }
}

function titleOf(request: string): string {
  const line = request.trim().split(/\r?\n/)[0]!.trim()
  return line.length > 80 ? `${line.slice(0, 79)}…` : line
}

const hasNul = (data: Buffer): boolean => data.subarray(0, 8192).includes(0)

/** Contenido actual para el diff: `null` si no existe. */
async function currentText(abs: string): Promise<string | null | 'binary' | 'too-large'> {
  let info
  try {
    info = await stat(abs)
  } catch {
    return null
  }
  if (!info.isFile()) return 'binary'
  if (info.size > TEXT_PREVIEW_MAX) return 'too-large'
  const data = await readFile(abs)
  return hasNul(data) ? 'binary' : data.toString('utf8')
}

const lf = (text: string | null): string | null =>
  text === null ? null : text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')

export function createDelineanteService(deps: DelineanteDeps): DelineanteService {
  const agentFn = deps.agent ?? runAgent
  const now = deps.now ?? ((): Date => new Date())
  const newId = deps.newId ?? randomUUID
  const stepInterval = deps.stepIntervalMs ?? STEP_INTERVAL_MS

  const queue: QueueEntry[] = []
  /** Adjuntos de texto hasta que el encargo empieza (no se guardan en disco). */
  const attachmentTexts = new Map<string, { name: string; text: string }[]>()
  /** Texto de «Corregir» hasta que empieza la ronda. */
  const corrections = new Map<string, string>()
  /** Encargos pendientes de revisión en toda la app. */
  const reviewIds = new Set<string>()
  let current: Running | null = null
  let pumping: Promise<void> | null = null
  let disposed = false
  let lastStatus = ''
  /** Operaciones del usuario en fila, para no pisar un encargo con dos a la vez. */
  let lock: Promise<unknown> = Promise.resolve()

  function exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const next = lock.then(fn, fn)
    lock = next.catch(() => undefined)
    return next
  }

  /* ── Estado y eventos ── */

  function status(): DelineanteStatus {
    const counts = {
      queued: queue.length,
      review: reviewIds.size,
      running: current?.job.id ?? null,
      queue: queue.map((e) => e.jobId)
    }
    if (current) {
      const { phase, label } = current
      if ((phase === 'starting' || phase === 'loading') && label) {
        return { state: phase, label, ...counts }
      }
      return { state: 'working', ...counts }
    }
    if (reviewIds.size > 0) return { state: 'review', ...counts }
    const brain = resolveBrain(deps.store.get().localAi)
    if (!brain) return { state: 'unconfigured', ...counts }
    // Un servidor apagado que se puede encender no es un problema; uno «otro» no se enciende solo.
    const server = deps.servers()?.find((info) => info.id === brain.server)
    const unavailable =
      server && (server.kind === 'other' ? !server.running : !server.installed || server.outdated)
    return { state: unavailable ? 'unavailable' : 'idle', ...counts }
  }

  function emitStatus(): void {
    const next = status()
    const key = JSON.stringify(next)
    if (key === lastStatus) return
    lastStatus = key
    deps.emit('delineante:status', next)
  }

  async function persist(job: Job): Promise<void> {
    await deps.jobs.update(job)
    if (job.status === 'review') reviewIds.add(job.id)
    else reviewIds.delete(job.id)
    deps.emit('delineante:changed', toSummary(job))
    emitStatus()
  }

  let stepTimer: ReturnType<typeof setTimeout> | null = null
  let lastStepAt = 0

  function stepPayload(run: Running): JobStepEvent {
    const { round, job } = run
    const sameKind = job.rounds.filter((r) => r.kind === round.kind).length
    const { paula } = deps.store.get().localAi
    return {
      jobId: job.id,
      projectId: job.projectId,
      phase: run.phase,
      round: {
        kind: round.kind,
        n: round.kind === 'initial' ? 0 : sameKind,
        retries: paula.retries
      },
      step: run.lastStep,
      files: job.files.length,
      elapsedMs: Date.now() - run.startedMs,
      ...(run.phase === 'blocked' && run.blocked ? { blocked: { foreign: run.blocked } } : {})
    }
  }

  /** `delineante:step` agrupado: como mucho uno cada `stepInterval`, y el último siempre llega. */
  function emitStep(): void {
    if (!current || stepTimer) return
    const wait = lastStepAt + stepInterval - Date.now()
    if (wait > 0) {
      stepTimer = setTimeout(() => {
        stepTimer = null
        emitStep()
      }, wait)
      return
    }
    lastStepAt = Date.now()
    deps.emit('delineante:step', stepPayload(current))
  }

  /* ── Ayudantes ── */

  function projectOf(state: State, projectId: string): State['projects'][number] {
    const project = state.projects.find((p) => p.id === projectId)
    if (!project) throw new DelineanteError('NOT_FOUND', t('El proyecto ya no existe'))
    return project
  }

  /** Carpeta del proyecto, que tiene que existir. */
  async function rootOf(projectId: string): Promise<string> {
    const project = projectOf(deps.store.get(), projectId)
    try {
      if ((await stat(project.path)).isDirectory()) return project.path
    } catch {
      // Abajo.
    }
    throw new DelineanteError('NOT_FOUND', t('La carpeta del proyecto ya no existe.'))
  }

  async function load(projectId: string, jobId: string): Promise<Job> {
    if (current?.job.id === jobId && current.job.projectId === projectId) return current.job
    const job = await deps.jobs.get(projectId, jobId)
    if (!job) throw new DelineanteError('NOT_FOUND', t('El encargo ya no existe.'))
    return job
  }

  function inReview(job: Job): void {
    if (job.status !== 'review') {
      throw new DelineanteError('INVALID_ARGS', t('El encargo no está pendiente de revisión.'))
    }
  }

  /** Guardián para deshacer y comparar: todo el proyecto, nunca fuera de él. */
  const wholeGuard = (root: string): PathGuard =>
    createGuard({ root, allowedDirs: ['.'], claudeDir: deps.claudeDir() })

  const snapshotsOf = (job: Job, root: string): Snapshots =>
    createSnapshots({ dir: deps.jobs.dirOf(job.projectId, job.id), root })

  async function cleanup(job: Job): Promise<void> {
    await deps.jobs.removeExtra(job.projectId, job.id, 'conversation')
    await deps.jobs.removeExtra(job.projectId, job.id, 'reference')
  }

  /** Con todos los archivos decididos, el encargo se cierra. */
  async function closeIfDecided(job: Job, snapshots: Snapshots): Promise<void> {
    if (job.files.some((f) => !f.decision)) return
    const accepted = job.files.filter((f) => f.decision === 'accepted').length
    job.status =
      accepted === job.files.length ? 'accepted' : accepted === 0 ? 'rejected' : 'partial'
    // `endedAt` es el final del trabajo, no de la revisión: la duración no cuenta la espera.
    job.endedAt ??= now().toISOString()
    await snapshots.discard(job.files, null)
    await cleanup(job)
  }

  const undecided = (job: Job, paths?: readonly string[]): JobFile[] =>
    job.files.filter((f) => !f.decision && (!paths || paths.includes(f.path)))

  /* ── Ciclo de un encargo ── */

  interface Prepared {
    root: string
    paula: PaulaSettings
    brain: Brain
    template: JobTemplate | null
    allowedDirs: string[]
    checks: CheckCommand[]
  }

  async function prepare(job: Job): Promise<Prepared | string> {
    const state = deps.store.get()
    const { paula } = state.localAi
    const brain = state.localAi.brains.find((b) => b.id === job.brainId)
    if (!brain) return t('El cerebro ya no existe.')
    let root: string
    try {
      root = await rootOf(job.projectId)
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
    const prefs = projectDelineante(state, job.projectId)
    const template = job.template
      ? (prefs.templates?.find((tpl) => tpl.name === job.template) ?? null)
      : null
    const runChecks = template ? template.runChecks : true
    return {
      root,
      paula,
      brain,
      template,
      allowedDirs: [...(template?.allowedDirs ?? paula.allowedDirs)],
      checks: runChecks ? (confirmedChecks(prefs) ?? []) : []
    }
  }

  async function firstConversation(
    job: Job,
    ctx: Prepared,
    contextTokens: number,
    guard: PathGuard,
    attachments: { name: string; text: string }[]
  ): Promise<{ messages: ChatMessage[]; message: JobMessage }> {
    const locale = deps.locale()
    const system = buildSystemPrompt({
      locale,
      agentInstructions: ctx.paula.instructions,
      template: ctx.template
        ? { name: ctx.template.name, instructions: ctx.template.instructions }
        : null,
      allowedDirs: ctx.allowedDirs
    })
    const [files, mentions, projectContext] = await Promise.all([
      deps.listFiles(ctx.root).catch(() => [] as string[]),
      readMentions(guard, job.mentions),
      deps.projectContext(job.projectId).catch(() => '')
    ])
    const message = buildJobMessage({
      locale,
      request: job.request,
      projectContext,
      files,
      allowedDirs: ctx.allowedDirs,
      mentions,
      attachments,
      contextTokens,
      maxOutputTokens: ctx.brain.maxOutputTokens,
      systemTokens: estimateTokens(system)
    })
    return { messages: startConversation(system, message.text), message }
  }

  function finishRound(
    job: Job,
    result: AgentResult,
    round: JobRound
  ): { status: AgentResult['status']; outcome?: AgentResult['outcome'] } {
    if (result.summary) job.summary = result.summary
    if (result.usage) {
      job.usage = {
        promptTokens: (job.usage?.promptTokens ?? 0) + result.usage.promptTokens,
        completionTokens: (job.usage?.completionTokens ?? 0) + result.usage.completionTokens
      }
    }
    // Los pasos ya se han ido añadiendo con `onStep`; si el agente no los avisó, se toman de aquí.
    if (round.steps.length === 0 && result.steps.length > 0) round.steps.push(...result.steps)
    return { status: result.status, ...(result.outcome ? { outcome: result.outcome } : {}) }
  }

  async function finish(
    job: Job,
    status: JobStatus,
    outcome?: { reason: JobOutcomeReason; detail?: string }
  ): Promise<void> {
    job.status = status
    if (outcome) job.outcome = outcome
    else delete job.outcome
    job.endedAt = now().toISOString()
    await persist(job)
    if (isClosed(status)) await cleanup(job)
    deps.log.info(
      'delineante',
      `Encargo ${job.id}: ${status}${outcome ? ` (${outcome.reason})` : ''} · ${job.files.length} archivos`
    )
    if (!disposed && (status === 'review' || status === 'failed')) {
      deps.notify(toSummary(job), PAULA_NAME)
    }
  }

  /**
   * Acaba con cambios en revisión y, sin cambios, cerrado con `closed`. Si la app se está cerrando,
   * queda como interrumpido.
   */
  const end = (
    job: Job,
    closed: JobStatus,
    outcome?: { reason: JobOutcomeReason; detail?: string }
  ): Promise<void> => {
    if (disposed) {
      return job.files.length > 0
        ? finish(job, 'review', { reason: 'interrupted' })
        : finish(job, 'interrupted')
    }
    return finish(job, job.files.length > 0 ? 'review' : closed, outcome)
  }

  async function work(run: Running): Promise<void> {
    const { job, controller } = run
    const signal = controller.signal
    const correction = corrections.get(job.id)
    corrections.delete(job.id)
    const attachments = attachmentTexts.get(job.id) ?? []
    attachmentTexts.delete(job.id)

    const ctx = await prepare(job)
    if (typeof ctx === 'string') return end(job, 'failed', { reason: 'server', detail: ctx })
    const brain = await loadBrain(run, ctx.brain)
    if (signal.aborted) return end(job, 'stopped', { reason: 'stopped' })
    if (!brain.ok) {
      const detail = 'error' in brain ? brain.error : t('No se liberó la gráfica.')
      return end(job, 'failed', { reason: 'server', detail })
    }
    const locale = deps.locale()
    const guard = createGuard({
      root: ctx.root,
      allowedDirs: ctx.allowedDirs,
      claudeDir: deps.claudeDir()
    })
    const snapshots = snapshotsOf(job, ctx.root)

    // Referencia previa: solo lee, así que va a la vez que el agente.
    const refController = new AbortController()
    const stopRef = (): void => refController.abort()
    signal.addEventListener('abort', stopRef, { once: true })
    let referenceDone: Promise<CheckReference | null>
    let conversation: ChatMessage[]

    const initial = job.rounds.length === 0
    if (initial) {
      run.round = { kind: 'initial', steps: [], checks: [] }
      job.rounds.push(run.round)
      const withReference = ctx.checks.some((c) => c.kind === 'types' || c.kind === 'lint')
      referenceDone = withReference
        ? reference(ctx.checks, ctx.root, {
            signal: refController.signal,
            ...(deps.runner ? { runner: deps.runner } : {})
          }).catch(() => null)
        : Promise.resolve(null)
      const first = await firstConversation(job, ctx, brain.contextTokens, guard, attachments)
      conversation = first.messages
      if (first.message.cuts.length > 0) {
        const names = first.message.cuts.map((c) => c.name).join(', ')
        run.round.steps.push({
          at: now().toISOString(),
          tool: 'message',
          ok: true,
          note: TEXTS[locale].cuts(names)
        })
      }
    } else {
      const text = TEXTS[locale].correction(correction ?? '')
      run.round = { kind: 'correction', feedback: correction ?? '', steps: [], checks: [] }
      job.rounds.push(run.round)
      const saved = await deps.jobs.readExtra<ChatMessage[]>(job.projectId, job.id, 'conversation')
      conversation = Array.isArray(saved)
        ? resumeConversation(saved, text)
        : resumeConversation(
            (await firstConversation(job, ctx, brain.contextTokens, guard, [])).messages,
            text
          )
      const savedRef = await deps.jobs.readExtra<[string, CheckError[]][]>(
        job.projectId,
        job.id,
        'reference'
      )
      referenceDone = Promise.resolve(Array.isArray(savedRef) ? new Map(savedRef) : null)
    }
    await persist(job)

    let retriesLeft = ctx.paula.retries
    try {
      for (;;) {
        if (signal.aborted) return await end(job, 'stopped', { reason: 'stopped' })
        setPhase(run, 'working')
        await persist(job)
        let files = job.files.length
        const result = await agentFn(conversation, {
          endpoint: brain.endpoint,
          chat: brain.chat,
          connection: {
            model: brain.model,
            temperature: ctx.brain.temperature,
            maxOutputTokens: ctx.brain.maxOutputTokens,
            responseTimeoutS: ctx.brain.responseTimeoutS,
            contextTokens: brain.contextTokens
          },
          maxSteps: ctx.paula.maxSteps,
          tools: {
            guard,
            snapshots,
            files: job.files,
            maxFiles: ctx.paula.maxFiles,
            listFiles: () => deps.listFiles(ctx.root)
          },
          signal,
          onStep: (step) => {
            run.round.steps.push(step)
            run.lastStep = step
            emitStep()
            if (job.files.length !== files) {
              files = job.files.length
              void persist(job).catch((error: unknown) => deps.log.error('delineante', error))
            }
          }
        })
        await snapshots.afterHash(job.files)
        conversation = result.messages
        await deps.jobs.writeExtra(job.projectId, job.id, 'conversation', conversation)
        const outcome = finishRound(job, result, run.round)

        if (outcome.status === 'stopped') return await end(job, 'stopped', { reason: 'stopped' })
        if (outcome.status === 'failed') {
          if (outcome.outcome?.reason === 'server' || outcome.outcome?.reason === 'timeout') {
            deps.onServerError?.()
          }
          return await end(job, 'failed', outcome.outcome)
        }
        // Sin cambios no hay nada que comprobar ni revisar.
        if (job.files.length === 0) return await finish(job, 'failed')
        if (ctx.checks.length === 0) return await finish(job, 'review')

        setPhase(run, 'checking')
        await persist(job)
        const ref = await referenceDone
        if (initial && ref && job.rounds.length === 1) {
          await deps.jobs.writeExtra(job.projectId, job.id, 'reference', [...ref.entries()])
        }
        const runs = await runChecks(ctx.checks, ctx.root, {
          ...(ref ? { reference: ref } : {}),
          signal,
          ...(deps.runner ? { runner: deps.runner } : {})
        })
        run.round.checks = runs.map((r) => r.result)
        if (signal.aborted) return await end(job, 'stopped', { reason: 'stopped' })
        if (!needsRetry(runs)) return await finish(job, 'review')
        if (retriesLeft <= 0) return await finish(job, 'review', { reason: 'checks' })
        retriesLeft--
        const text = checksFeedback(
          runs,
          job.files.map((f) => f.path),
          locale,
          feedbackTokens(brain.contextTokens)
        )
        run.round = { kind: 'retry', feedback: text, steps: [], checks: [] }
        job.rounds.push(run.round)
        conversation = resumeConversation(conversation, text)
      }
    } finally {
      signal.removeEventListener('abort', stopRef)
      refController.abort()
    }
  }

  /**
   * Prepara el cerebro con el gestor. Si un modelo ajeno estorba, el encargo queda en `blocked`
   * hasta que el usuario responde con `freeMemory` o lo para.
   */
  async function loadBrain(run: Running, brain: Brain): Promise<PreparedBrain> {
    const { signal } = run.controller
    const onProgress = (progress: PaulaProgress): void => {
      if (progress.phase !== 'starting' && progress.phase !== 'loading') return
      run.label = progress.label
      setPhase(run, progress.phase)
      emitStatus()
    }
    let allowFreeForeign = false
    for (;;) {
      const prepared = await deps.runtime.prepare(brain, { signal, onProgress, allowFreeForeign })
      if (prepared.ok || 'error' in prepared || signal.aborted) return prepared
      run.blocked = prepared.blocked
      setPhase(run, 'blocked')
      emitStatus()
      const free = await new Promise<boolean>((resolve) => {
        run.answer = resolve
        signal.addEventListener('abort', () => resolve(false), { once: true })
      })
      delete run.answer
      delete run.blocked
      if (!free) return prepared
      allowFreeForeign = true
      setPhase(run, 'preparing')
    }
  }

  function setPhase(run: Running, phase: JobPhase): void {
    run.phase = phase
    // Encender, cargar y esperar la respuesta son partes de `preparing`.
    if (phase === 'working' || phase === 'checking' || phase === 'preparing') {
      run.job.status = phase
    }
    emitStep()
  }

  async function runJob(job: Job): Promise<void> {
    const run: Running = {
      job,
      controller: new AbortController(),
      phase: 'preparing',
      round: job.rounds.at(-1) ?? { kind: 'initial', steps: [], checks: [] },
      lastStep: null,
      startedMs: Date.now()
    }
    current = run
    job.status = 'preparing'
    job.startedAt ??= now().toISOString()
    delete job.endedAt
    delete job.outcome
    deps.log.info('delineante', `Encargo ${job.id}: empieza`)
    try {
      await persist(job)
      await work(run)
    } catch (error) {
      deps.log.error('delineante', error)
      if (!disposed) {
        await end(job, 'failed', {
          reason: 'server',
          detail: t('Error interno de Paula.')
        }).catch((e: unknown) => deps.log.error('delineante', e))
      }
    } finally {
      if (stepTimer) clearTimeout(stepTimer)
      stepTimer = null
      current = null
      emitStatus()
    }
  }

  /** Arranca el siguiente de la cola si no hay ninguno en marcha. */
  function pump(): void {
    if (pumping || disposed) return
    pumping = (async () => {
      while (!disposed && queue.length > 0) {
        const next = queue.shift()!
        emitStatus()
        const job = await deps.jobs.get(next.projectId, next.jobId)
        if (!job || job.status !== 'queued') continue
        await runJob(job)
      }
    })()
      .catch((error: unknown) => deps.log.error('delineante', error))
      .finally(() => {
        pumping = null
      })
  }

  /** Quita un encargo de la cola: una corrección vuelve a revisión; uno nuevo se cierra. */
  const dequeue = (jobId: string): Promise<void> =>
    exclusive(async () => {
      const index = queue.findIndex((e) => e.jobId === jobId)
      if (index < 0) return
      const [entry] = queue.splice(index, 1)
      attachmentTexts.delete(jobId)
      corrections.delete(jobId)
      const job = await deps.jobs.get(entry!.projectId, jobId)
      if (!job || job.status !== 'queued') return emitStatus()
      // Una corrección quitada de la cola vuelve a revisión tal como estaba.
      if (job.files.length > 0) {
        job.status = 'review'
        await persist(job)
      } else {
        job.status = 'stopped'
        job.outcome = { reason: 'stopped' }
        job.endedAt = now().toISOString()
        await persist(job)
      }
    })

  function ensureEnabled(): void {
    const enabled = deps.enabled?.() ?? deps.store.get().paula.enabled
    if (!enabled) {
      throw new DelineanteError('PAULA_DISABLED', t('Paula está desactivada. Actívala en Ajustes.'))
    }
  }

  /* ── API ── */

  return {
    async init() {
      const changed = await deps.jobs.recover(now())
      if (changed.length > 0) {
        deps.log.info('delineante', `${changed.length} encargos interrumpidos al cerrar la app`)
      }
      for (const projectId of await deps.jobs.projects()) {
        for (const s of await deps.jobs.list(projectId, { status: ['review'] })) {
          reviewIds.add(s.id)
        }
      }
      emitStatus()
    },

    create: (input) =>
      exclusive(async () => {
        ensureEnabled()
        const state = deps.store.get()
        const project = projectOf(state, input.projectId)
        if (project.kind === 'computer') {
          throw new DelineanteError(
            'FORBIDDEN',
            t('Paula no trabaja en «Mi PC»: abre la carpeta de un proyecto.')
          )
        }
        const sessionId = input.sessionId ?? null
        if (sessionId && deps.isIncognito(sessionId)) {
          throw new DelineanteError(
            'FORBIDDEN',
            t('Las sesiones de incógnito no pueden hacer encargos.')
          )
        }
        if (state.localAi.brains.length === 0) {
          throw new DelineanteError(
            'NO_BRAIN',
            t('Añade un cerebro en Ajustes → Paula para hacerle encargos.')
          )
        }
        const brain = resolveBrain(state.localAi, input.brainId)
        if (!brain) throw new DelineanteError('NOT_FOUND', t('El cerebro ya no existe.'))
        if (brain.tools === 'failed') {
          throw new DelineanteError(
            'INVALID_ARGS',
            t('Este cerebro no sirve para Paula: no sabe trabajar con archivos.')
          )
        }
        const template = input.template ?? null
        if (template) {
          const templates = projectDelineante(state, input.projectId).templates ?? []
          if (!templates.some((tpl) => tpl.name === template)) {
            throw new DelineanteError(
              'NOT_FOUND',
              t('La plantilla «{name}» no existe.', { name: template })
            )
          }
        }
        await rootOf(input.projectId)

        const mentions = [...new Set(input.mentions)]
        if (!input.force && mentions.length > 0) {
          const pending = await deps.jobs.list(input.projectId, {
            status: ['review', ...ACTIVE_JOB_STATUSES]
          })
          const busy = new Set<string>()
          for (const s of pending) {
            for (const f of s.files) if (!f.decision) busy.add(f.path)
            if (isActive(s.status)) for (const m of s.mentions) busy.add(m)
          }
          const overlap = mentions.filter((m) => busy.has(m))
          if (overlap.length > 0) return { overlap }
        }

        const job: Job = {
          id: newId(),
          projectId: input.projectId,
          sessionId,
          brainId: brain.id,
          brainLabel: brainLabel(brain),
          model: brain.model,
          template,
          request: input.request.trim(),
          mentions,
          attachments: input.attachments.map((a) => ({ name: a.name, chars: a.text.length })),
          title: titleOf(input.request),
          status: 'queued',
          createdAt: now().toISOString(),
          rounds: [],
          files: [],
          summary: null,
          usage: null
        }
        await deps.jobs.create(job)
        if (state.localAi.lastBrainId !== brain.id) {
          deps.store.set({ localAi: setLastBrain(deps.store.get().localAi, brain.id) })
        }
        if (input.attachments.length > 0) attachmentTexts.set(job.id, input.attachments)
        queue.push({ projectId: job.projectId, jobId: job.id })
        deps.log.info('delineante', `Encargo ${job.id}: en cola`)
        deps.emit('delineante:changed', toSummary(job))
        emitStatus()
        pump()
        return toSummary(job)
      }),

    list: (projectId, filter) => deps.jobs.list(projectId, filter),

    get: (projectId, jobId) => load(projectId, jobId),

    async diff(projectId, jobId, path) {
      const job = await load(projectId, jobId)
      const file = job.files.find((f) => f.path === path)
      if (!file) throw new DelineanteError('NOT_FOUND', t('El encargo no ha tocado ese archivo.'))
      const root = await rootOf(projectId)
      const checked = await wholeGuard(root).write(path)
      if (!checked.ok) return { kind: 'outside', path }
      let before: string | null = null
      if (file.snapshot !== 'absent') {
        const original = await snapshotsOf(job, root).original(file)
        if (!original) return { kind: 'no-copy', path }
        if (hasNul(original)) return { kind: 'binary', path }
        before = original.toString('utf8')
      }
      const after = await currentText(checked.abs)
      if (after === 'binary' || after === 'too-large') return { kind: after, path }
      if (lf(before) === lf(after)) return { kind: 'unchanged', path }
      return { kind: 'text', path, before: lf(before), after: lf(after) }
    },

    async stop(jobId) {
      if (current?.job.id === jobId) {
        current.controller.abort()
        return
      }
      await dequeue(jobId)
    },

    dequeue,

    reorder(projectId, jobIds) {
      const slots = queue.flatMap((e, i) => (e.projectId === projectId ? [i] : []))
      const mine = slots.map((i) => queue[i]!)
      const ordered = [
        ...jobIds.flatMap((id) => mine.filter((e) => e.jobId === id)),
        ...mine.filter((e) => !jobIds.includes(e.jobId))
      ]
      slots.forEach((slot, i) => (queue[slot] = ordered[i]!))
      emitStatus()
    },

    accept: (projectId, jobId, paths) =>
      exclusive(async () => {
        const job = await load(projectId, jobId)
        inReview(job)
        const root = await rootOf(projectId)
        const snapshots = snapshotsOf(job, root)
        const targets = undecided(job, paths)
        await snapshots.discard(
          job.files,
          targets.map((f) => f.path)
        )
        for (const f of targets) f.decision = 'accepted'
        await closeIfDecided(job, snapshots)
        await persist(job)
        deps.log.info('delineante', `Encargo ${job.id}: ${targets.length} archivos aceptados`)
        return toSummary(job)
      }),

    reject: (projectId, jobId, paths, force = false) =>
      exclusive(async () => {
        const job = await load(projectId, jobId)
        inReview(job)
        const root = await rootOf(projectId)
        const guard = wholeGuard(root)
        const snapshots = snapshotsOf(job, root)
        const allowed: string[] = []
        const blocked: string[] = []
        for (const f of undecided(job, paths)) {
          if ((await guard.write(f.path)).ok) allowed.push(f.path)
          else blocked.push(f.path)
        }
        const result = await snapshots.restore(job.files, allowed, force)
        for (const f of job.files) if (result.restored.includes(f.path)) f.decision = 'rejected'
        await snapshots.discard(job.files, result.restored)
        await closeIfDecided(job, snapshots)
        await persist(job)
        deps.log.info(
          'delineante',
          `Encargo ${job.id}: ${result.restored.length} restaurados, ${result.conflicts.length} con conflicto`
        )
        const failed = [...blocked, ...result.failed]
        if (result.conflicts.length > 0) {
          return { conflicts: result.conflicts, job: toSummary(job) }
        }
        if (failed.length > 0 && result.restored.length === 0) {
          throw new DelineanteError(
            'INTERNAL',
            t('No se pudieron restaurar: {files}', { files: failed.join(', ') })
          )
        }
        return toSummary(job)
      }),

    correct: (projectId, jobId, feedback) =>
      exclusive(async () => {
        ensureEnabled()
        const job = await load(projectId, jobId)
        inReview(job)
        await rootOf(projectId)
        job.status = 'queued'
        corrections.set(job.id, feedback.trim())
        queue.unshift({ projectId, jobId })
        await persist(job)
        pump()
        return toSummary(job)
      }),

    freeMemory(jobId, free) {
      if (current?.job.id === jobId) current.answer?.(free)
    },

    status,

    refreshStatus: emitStatus,

    running: () => current !== null,

    async stopAll() {
      // Primero la cola: así, al parar el que está en marcha, no arranca el siguiente.
      for (const entry of [...queue]) await dequeue(entry.jobId)
      current?.controller.abort()
      emitStatus()
    },

    dispose() {
      disposed = true
      current?.controller.abort()
      if (stepTimer) clearTimeout(stepTimer)
      stepTimer = null
    },

    async idle() {
      for (;;) {
        await lock
        if (!pumping) return
        await pumping
      }
    }
  }
}

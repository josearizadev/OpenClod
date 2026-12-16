import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  ACTIVE_JOB_STATUSES,
  CLOSED_JOB_STATUSES,
  JobStatusSchema,
  type Job,
  type JobStatus,
  type JobSummary
} from '../../../shared/local-ai'
import type { Logger } from '../logger'

/**
 * Encargos de Paula en disco: `userData/delineante/<proyecto>/<encargo>/job.json` y un índice
 * por proyecto (`index.json`, más reciente primero) que se reconstruye si falta o no se puede leer.
 * Las escrituras son atómicas y van en fila por proyecto. Se guardan los 200 últimos encargos
 * cerrados; los activos y los pendientes de revisión no se borran nunca.
 */

/** Encargos cerrados que se conservan por proyecto. */
export const KEEP_CLOSED = 200

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface ListFilter {
  status?: readonly JobStatus[]
  sessionId?: string
  limit?: number
}

export interface JobStore {
  /** Carpeta del encargo (copias, conversación). */
  dirOf(projectId: string, jobId: string): string
  /** Guarda un encargo nuevo y poda los cerrados más viejos. */
  create(job: Job): Promise<void>
  update(job: Job): Promise<void>
  /** `null` si no existe o no se puede leer. */
  get(projectId: string, jobId: string): Promise<Job | null>
  list(projectId: string, filter?: ListFilter): Promise<JobSummary[]>
  /** Proyectos con encargos. */
  projects(): Promise<string[]>
  /**
   * Al arrancar: los encargos que estaban activos pasan a `interrupted` (a revisión si tienen
   * archivos). Devuelve los que ha cambiado.
   */
  recover(now?: Date): Promise<Job[]>
  /** Lee y escribe un archivo auxiliar del encargo (JSON); `null` si falta o no es válido. */
  readExtra<T>(projectId: string, jobId: string, name: ExtraName): Promise<T | null>
  writeExtra(projectId: string, jobId: string, name: ExtraName, data: unknown): Promise<void>
  removeExtra(projectId: string, jobId: string, name: ExtraName): Promise<void>
}

/** Archivos auxiliares de un encargo, que se borran al cerrarlo. */
export type ExtraName = 'conversation' | 'reference'

export interface JobStoreOptions {
  /** `userData/delineante`. */
  dir: string
  log: Pick<Logger, 'warn'>
  keep?: number
  /** «Apodo · Etiqueta» de un cerebro, para los encargos de antes de los cerebros. */
  brainLabel?: (brainId: string) => string | null
}

type BrainFields = Pick<Job, 'brainId' | 'brainLabel' | 'connectionId' | 'model'>

/**
 * Un encargo de antes de los cerebros apunta al perfil de conexión del que viene el cerebro: se
 * muestra su apodo si sigue existiendo y, si no, el modelo.
 */
export function withBrain<T extends BrainFields>(
  job: T,
  labelOf: (brainId: string) => string | null = () => null
): T {
  if (typeof job.brainId === 'string' && typeof job.brainLabel === 'string') return job
  const brainId = typeof job.brainId === 'string' ? job.brainId : (job.connectionId ?? '')
  const model = typeof job.model === 'string' ? job.model : ''
  return { ...job, brainId, brainLabel: (brainId && labelOf(brainId)) || model }
}

export function toSummary(job: Job): JobSummary {
  const out: JobSummary & Partial<Pick<Job, 'summary'>> = {
    ...job,
    rounds: job.rounds.length,
    checks: (job.rounds.at(-1)?.checks ?? []).map((c) => ({
      checkId: c.checkId,
      name: c.name,
      ok: c.ok,
      durationMs: c.durationMs,
      newErrors: c.newErrors,
      preexisting: c.preexisting
    }))
  }
  delete out.summary
  return out
}

export const isClosed = (status: JobStatus): boolean => CLOSED_JOB_STATUSES.includes(status)
export const isActive = (status: JobStatus): boolean => ACTIVE_JOB_STATUSES.includes(status)

/** Comprobación mínima de un `job.json`: lo justo para listarlo y abrirlo sin fallar. */
function asJob(raw: unknown, projectId: string, jobId: string): Job | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const job = raw as Partial<Job>
  if (job.id !== jobId || job.projectId !== projectId) return null
  if (!JobStatusSchema.safeParse(job.status).success) return null
  if (typeof job.request !== 'string' || typeof job.title !== 'string') return null
  if (typeof job.createdAt !== 'string') return null
  if (!Array.isArray(job.rounds) || !Array.isArray(job.files)) return null
  if (!Array.isArray(job.mentions) || !Array.isArray(job.attachments)) return null
  return job as Job
}

function asSummaries(raw: unknown): JobSummary[] | null {
  if (!Array.isArray(raw)) return null
  const ok = raw.every(
    (s: unknown) =>
      typeof s === 'object' &&
      s !== null &&
      typeof (s as JobSummary).id === 'string' &&
      typeof (s as JobSummary).createdAt === 'string' &&
      JobStatusSchema.safeParse((s as JobSummary).status).success
  )
  return ok ? (raw as JobSummary[]) : null
}

const newestFirst = (a: JobSummary, b: JobSummary): number => b.createdAt.localeCompare(a.createdAt)

async function writeAtomic(file: string, data: unknown): Promise<void> {
  const tmp = `${file}.tmp`
  try {
    await writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
    await rename(tmp, file)
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => undefined)
    throw error
  }
}

export function createJobStore({
  dir,
  log,
  keep = KEEP_CLOSED,
  brainLabel
}: JobStoreOptions): JobStore {
  const projectDir = (projectId: string): string => join(dir, projectId)
  const dirOf = (projectId: string, jobId: string): string => join(dir, projectId, jobId)
  const jobFile = (projectId: string, jobId: string): string =>
    join(dirOf(projectId, jobId), 'job.json')
  const indexFile = (projectId: string): string => join(projectDir(projectId), 'index.json')

  /** Índice en memoria por proyecto. */
  const indexes = new Map<string, JobSummary[]>()
  /** Fila de escrituras por proyecto. */
  const queues = new Map<string, Promise<unknown>>()

  function serial<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
    const previous = queues.get(projectId) ?? Promise.resolve()
    const next = previous.then(fn, fn)
    queues.set(
      projectId,
      next.catch(() => undefined)
    )
    return next
  }

  async function readJob(projectId: string, jobId: string): Promise<Job | null> {
    let text: string
    try {
      text = await readFile(jobFile(projectId, jobId), 'utf8')
    } catch {
      return null
    }
    try {
      const job = asJob(JSON.parse(text), projectId, jobId)
      if (job) return withBrain(job, brainLabel)
    } catch {
      // Se avisa abajo.
    }
    log.warn('delineante', `job.json no válido: ${projectId}/${jobId}; se ignora`)
    return null
  }

  /** Lee cada `job.json` del proyecto: para reconstruir el índice. */
  async function rebuild(projectId: string): Promise<JobSummary[]> {
    let entries: string[]
    try {
      entries = await readdir(projectDir(projectId))
    } catch {
      return []
    }
    const jobs = await Promise.all(
      entries.filter((e) => UUID.test(e)).map((jobId) => readJob(projectId, jobId))
    )
    return jobs
      .filter((job): job is Job => job !== null)
      .map(toSummary)
      .sort(newestFirst)
  }

  async function loadIndex(projectId: string): Promise<JobSummary[]> {
    const cached = indexes.get(projectId)
    if (cached) return cached
    let summaries: JobSummary[] | null = null
    try {
      summaries = asSummaries(JSON.parse(await readFile(indexFile(projectId), 'utf8')))
      if (!summaries) log.warn('delineante', `index.json no válido en ${projectId}; se rehace`)
    } catch {
      summaries = null
    }
    if (!summaries) {
      summaries = await rebuild(projectId)
      if (summaries.length > 0) {
        await mkdir(projectDir(projectId), { recursive: true })
        await writeAtomic(indexFile(projectId), summaries)
      }
    }
    summaries = summaries.map((summary) => withBrain(summary, brainLabel))
    indexes.set(projectId, summaries)
    return summaries
  }

  async function saveJob(job: Job): Promise<void> {
    await mkdir(dirOf(job.projectId, job.id), { recursive: true })
    await writeAtomic(jobFile(job.projectId, job.id), job)
  }

  async function saveIndex(projectId: string, summaries: JobSummary[]): Promise<void> {
    summaries.sort(newestFirst)
    indexes.set(projectId, summaries)
    await mkdir(projectDir(projectId), { recursive: true })
    await writeAtomic(indexFile(projectId), summaries)
  }

  /** Borra los cerrados que pasan de `keep`, del más viejo al más nuevo. */
  async function prune(projectId: string, summaries: JobSummary[]): Promise<JobSummary[]> {
    const closed = summaries.filter((s) => isClosed(s.status))
    if (closed.length <= keep) return summaries
    const drop = new Set(closed.slice(keep).map((s) => s.id))
    for (const jobId of drop) {
      await rm(dirOf(projectId, jobId), { recursive: true, force: true }).catch(
        (error: unknown) => {
          log.warn('delineante', `No se pudo borrar el encargo ${jobId}: ${String(error)}`)
        }
      )
    }
    return summaries.filter((s) => !drop.has(s.id))
  }

  async function upsert(job: Job, pruneAfter: boolean): Promise<void> {
    await saveJob(job)
    const current = await loadIndex(job.projectId)
    let next = [...current.filter((s) => s.id !== job.id), toSummary(job)].sort(newestFirst)
    if (pruneAfter) next = await prune(job.projectId, next)
    await saveIndex(job.projectId, next)
  }

  async function projects(): Promise<string[]> {
    try {
      const entries = await readdir(dir, { withFileTypes: true })
      return entries.filter((e) => e.isDirectory() && UUID.test(e.name)).map((e) => e.name)
    } catch {
      return []
    }
  }

  const extraFile = (projectId: string, jobId: string, name: ExtraName): string =>
    join(dirOf(projectId, jobId), `${name}.json`)

  return {
    dirOf,

    create: (job) => serial(job.projectId, () => upsert(job, true)),

    update: (job) => serial(job.projectId, () => upsert(job, false)),

    get: (projectId, jobId) => readJob(projectId, jobId),

    async list(projectId, filter = {}) {
      const summaries = await serial(projectId, () => loadIndex(projectId))
      let out = summaries
      if (filter.status) out = out.filter((s) => filter.status!.includes(s.status))
      if (filter.sessionId) out = out.filter((s) => s.sessionId === filter.sessionId)
      return out.slice(0, filter.limit ?? out.length)
    },

    projects,

    async recover(now = new Date()) {
      const changed: Job[] = []
      for (const projectId of await projects()) {
        await serial(projectId, async () => {
          // El índice puede ir por detrás de `job.json` si la app se cerró a mitad: se rehace.
          const summaries = await rebuild(projectId)
          for (const summary of summaries) {
            if (!isActive(summary.status)) continue
            const job = await readJob(projectId, summary.id)
            if (!job) continue
            if (job.files.length > 0) {
              job.status = 'review'
              job.outcome = { reason: 'interrupted' }
            } else {
              job.status = 'interrupted'
            }
            job.endedAt = now.toISOString()
            await saveJob(job)
            changed.push(job)
          }
          const fresh = await rebuild(projectId)
          await saveIndex(projectId, fresh)
        })
      }
      return changed
    },

    async readExtra<T>(projectId: string, jobId: string, name: ExtraName): Promise<T | null> {
      try {
        return JSON.parse(await readFile(extraFile(projectId, jobId, name), 'utf8')) as T
      } catch {
        return null
      }
    },

    async writeExtra(projectId, jobId, name, data) {
      await mkdir(dirOf(projectId, jobId), { recursive: true })
      await writeAtomic(extraFile(projectId, jobId, name), data)
    },

    async removeExtra(projectId, jobId, name) {
      await rm(extraFile(projectId, jobId, name), { force: true }).catch(() => undefined)
    }
  }
}

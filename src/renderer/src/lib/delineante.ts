import type {
  DelineanteStatus,
  JobOutcomeReason,
  JobStatus,
  JobStep,
  JobStepEvent,
  JobSummary
} from '../../../shared/local-ai'
import { t } from '../i18n'
import { formatDuration } from './dates'

/**
 * Textos y agrupaciones del Delineante para la píldora, el panel y la línea del chat. Funciones
 * puras: los componentes solo las pintan.
 */

const STATUS_LABEL: Record<JobStatus, string> = {
  queued: t('En cola'),
  preparing: t('Preparando'),
  working: t('Trabajando'),
  checking: t('Comprobando'),
  review: t('Por revisar'),
  accepted: t('Aceptado'),
  rejected: t('Rechazado'),
  partial: t('Aceptado en parte'),
  failed: t('Fallido'),
  stopped: t('Parado'),
  interrupted: t('Interrumpido')
}

export function statusLabel(status: JobStatus): string {
  return STATUS_LABEL[status]
}

/** Color del estado: en marcha, por revisar, bien, mal o neutro. */
export type StatusTone = 'active' | 'review' | 'ok' | 'danger' | 'muted'

export function statusTone(status: JobStatus): StatusTone {
  switch (status) {
    case 'queued':
      return 'muted'
    case 'preparing':
    case 'working':
    case 'checking':
      return 'active'
    case 'review':
      return 'review'
    case 'accepted':
    case 'partial':
      return 'ok'
    case 'failed':
      return 'danger'
    default:
      return 'muted'
  }
}

/** Clase de texto de cada tono, siempre con tokens. */
export const TONE_CLASS: Record<StatusTone, string> = {
  active: 'text-delineante',
  review: 'text-delineante',
  ok: 'text-diff-add',
  danger: 'text-danger',
  muted: 'text-muted'
}

const OUTCOME_LABEL: Record<JobOutcomeReason, string> = {
  steps: t('Se quedó sin pasos'),
  timeout: t('El servidor tardó demasiado'),
  server: t('Error del servidor'),
  stopped: t('Parado a mano'),
  checks: t('Comprobaciones en rojo'),
  interrupted: t('Interrumpido al cerrar la app')
}

export function outcomeLabel(reason: JobOutcomeReason): string {
  return OUTCOME_LABEL[reason]
}

/** «Comprobando · reintento 1/2», «Trabajando · corrección 1». */
export function phaseLabel(event: Pick<JobStepEvent, 'phase' | 'round'>): string {
  const phase = statusLabel(event.phase)
  const { kind, n, retries } = event.round
  if (kind === 'retry') return `${phase} · ${t('reintento {n}/{max}', { n, max: retries })}`
  if (kind === 'correction') return `${phase} · ${t('corrección {n}', { n })}`
  return phase
}

/** Lo que hizo el Delineante en un paso: «Editando src/x.ts». */
export function stepLabel(step: JobStep): string {
  const target = step.target ?? ''
  switch (step.tool) {
    case 'list_files':
      return target ? t('Listando {target}', { target }) : t('Listando archivos')
    case 'search':
      return t('Buscando «{target}»', { target })
    case 'read_file':
      return t('Leyendo {target}', { target })
    case 'write_file':
      return t('Escribiendo {target}', { target })
    case 'edit_file':
      return t('Editando {target}', { target })
    case 'message':
      return t('Respondiendo')
    case 'error':
      return step.note ? t('Error: {note}', { note: step.note }) : t('Error')
  }
}

/** Tiempo del encargo: hasta que acabó o, si sigue, hasta `now`. `null` si no ha empezado. */
export function jobElapsedMs(
  job: Pick<JobSummary, 'startedAt' | 'endedAt'>,
  now: number
): number | null {
  if (!job.startedAt) return null
  const start = Date.parse(job.startedAt)
  const end = job.endedAt ? Date.parse(job.endedAt) : now
  return Number.isNaN(start) || Number.isNaN(end) ? null : Math.max(0, end - start)
}

export function jobDuration(
  job: Pick<JobSummary, 'startedAt' | 'endedAt'>,
  now: number
): string | null {
  const ms = jobElapsedMs(job, now)
  return ms === null ? null : formatDuration(ms)
}

/** Lo que enseña la píldora de la cabecera. */
export interface PillView {
  /** Texto corto; `null` = solo el avatar. */
  text: string | null
  /** Punto: animado trabajando, gris sin servidor. */
  dot: 'working' | 'offline' | null
  /** Insignia con los encargos por revisar. */
  badge: number | null
  /** Atenuada: aún no hay perfil. */
  muted: boolean
  /** Nombre accesible completo. */
  aria: string
}

export function pillView(status: DelineanteStatus | null, name: string): PillView {
  const badge = status && status.review > 0 ? status.review : null
  const reviewText =
    badge === null ? null : badge === 1 ? t('1 por revisar') : t('{n} por revisar', { n: badge })
  const base = { badge, muted: false }
  switch (status?.state ?? 'idle') {
    case 'unconfigured':
      return {
        text: name,
        dot: null,
        badge,
        muted: true,
        aria: t('{name}: sin configurar. Abre Ajustes → IA local', { name })
      }
    case 'offline':
      return {
        ...base,
        text: t('Sin servidor'),
        dot: 'offline',
        aria: [t('{name}: el servidor local no responde', { name }), reviewText]
          .filter(Boolean)
          .join(' · ')
      }
    case 'working': {
      const queued = status?.queued ?? 0
      const text =
        queued > 0 ? `${t('Trabajando')} · ${t('{n} en cola', { n: queued })}` : t('Trabajando')
      return {
        ...base,
        text,
        dot: 'working',
        aria: [`${name}: ${text}`, reviewText].filter(Boolean).join(' · ')
      }
    }
    case 'review':
      return { ...base, text: reviewText, dot: null, aria: `${name}: ${reviewText ?? ''}` }
    default:
      return { ...base, text: null, dot: null, aria: t('{name}: libre', { name }) }
  }
}

/** Filtros del historial. */
export type HistoryFilter = 'all' | 'accepted' | 'rejected' | 'failed'

export const HISTORY_FILTERS: { id: HistoryFilter; label: string; statuses: JobStatus[] }[] = [
  { id: 'all', label: t('Todos'), statuses: [] },
  { id: 'accepted', label: t('Aceptados'), statuses: ['accepted', 'partial'] },
  { id: 'rejected', label: t('Rechazados'), statuses: ['rejected'] },
  { id: 'failed', label: t('Sin cambios'), statuses: ['failed', 'stopped', 'interrupted'] }
]

/** Secciones del panel: en curso, cola (en su orden), por revisar e historial (más reciente primero). */
export interface JobGroups {
  running: JobSummary | null
  queue: JobSummary[]
  review: JobSummary[]
  history: JobSummary[]
}

export function groupJobs(
  jobs: readonly JobSummary[],
  status: Pick<DelineanteStatus, 'running' | 'queue'> | null,
  filter: HistoryFilter = 'all'
): JobGroups {
  const byId = new Map(jobs.map((j) => [j.id, j]))
  const order = status?.queue ?? []
  const queued = jobs.filter((j) => j.status === 'queued')
  // Los que el main aún no ha puesto en la cola van al final, por fecha.
  const queue = [
    ...order.flatMap((id) => {
      const job = byId.get(id)
      return job && job.status === 'queued' ? [job] : []
    }),
    ...queued
      .filter((j) => !order.includes(j.id))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  ]
  const running =
    (status?.running ? byId.get(status.running) : undefined) ??
    jobs.find(
      (j) => j.status === 'preparing' || j.status === 'working' || j.status === 'checking'
    ) ??
    null
  const allowed = HISTORY_FILTERS.find((f) => f.id === filter)?.statuses ?? []
  const closed = jobs.filter(
    (j) => j.status !== 'review' && j !== running && j.status !== 'queued' && !isActive(j.status)
  )
  return {
    running,
    queue,
    review: jobs.filter((j) => j.status === 'review'),
    history: allowed.length ? closed.filter((j) => allowed.includes(j.status)) : closed
  }
}

function isActive(status: JobStatus): boolean {
  return status === 'preparing' || status === 'working' || status === 'checking'
}

/** Mueve `id` delante de `before` (o al final con `null`). */
export function moveBefore(ids: readonly string[], id: string, before: string | null): string[] {
  if (id === before) return [...ids]
  const rest = ids.filter((x) => x !== id)
  const at = before === null ? rest.length : rest.indexOf(before)
  rest.splice(at < 0 ? rest.length : at, 0, id)
  return rest
}

/** Archivos con decisión pendiente. */
export function undecidedFiles(job: Pick<JobSummary, 'files'>): string[] {
  return job.files.filter((f) => !f.decision).map((f) => f.path)
}

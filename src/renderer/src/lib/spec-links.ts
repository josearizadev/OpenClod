import type { SddRole, SpecTask } from '../../../shared/spec'

/** Lo que hace falta de una sesión para enlazarla con su tarea. */
export interface LinkableSession {
  sessionId: string
  sdd?: SddRole | undefined
  updatedAt?: string | undefined
}

export interface SpecChats<S extends LinkableSession> {
  /** Sesiones de planificación, la más reciente primero. */
  plan: S[]
  /** Chats de cada tarea por su número actual, el más reciente primero. */
  byTask: Map<string, S[]>
  /** Chats cuya tarea ya no está en el plan, el más reciente primero. */
  orphans: S[]
}

/** Título comparable: sin mayúsculas, acentos, negritas, puntuación final ni espacios de más. */
export function normalizeTitle(title: string): string {
  return title
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[*_`]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[\s.:;,]+$/, '')
    .trim()
}

/**
 * Tarea actual de un chat que se empezó para la tarea `n` («`title`»):
 * 1) mismo número y mismo título; 2) mismo título con otro número (renumerada);
 * 3) mismo número con otro título (título cambiado); 4) ninguna (quitada del plan).
 * No se guarda nada: si el cambio de la spec se deshace, el enlace vuelve a cuadrar.
 */
export function taskFor(
  tasks: readonly SpecTask[],
  role: { n: string; title: string }
): SpecTask | null {
  const title = normalizeTitle(role.title)
  const sameN = tasks.find((task) => task.n === role.n)
  if (sameN && normalizeTitle(sameN.title) === title) return sameN
  if (title) {
    const sameTitle = tasks.find((task) => normalizeTitle(task.title) === title)
    if (sameTitle) return sameTitle
  }
  return sameN ?? null
}

const time = (s: LinkableSession): number => {
  const ms = s.updatedAt ? Date.parse(s.updatedAt) : NaN
  return Number.isNaN(ms) ? 0 : ms
}

/** Reparte las sesiones de una carpeta SDD entre planificación, tareas y «quitadas del plan». */
export function linkChats<S extends LinkableSession>(
  tasks: readonly SpecTask[],
  sessions: readonly S[]
): SpecChats<S> {
  const recent = [...sessions].sort((a, b) => time(b) - time(a))
  const result: SpecChats<S> = { plan: [], byTask: new Map(), orphans: [] }
  for (const session of recent) {
    const sdd = session.sdd
    if (!sdd) continue
    if (sdd.role === 'plan') {
      result.plan.push(session)
      continue
    }
    const task = taskFor(tasks, sdd)
    if (!task) {
      result.orphans.push(session)
      continue
    }
    const list = result.byTask.get(task.n)
    if (list) list.push(session)
    else result.byTask.set(task.n, [session])
  }
  return result
}

/** Progreso de la spec: tareas hechas y total. */
export function progressOf(tasks: readonly SpecTask[]): { done: number; total: number } {
  return { done: tasks.filter((task) => task.done).length, total: tasks.length }
}

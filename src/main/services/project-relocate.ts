import type Database from 'better-sqlite3'
import { existsSync } from 'node:fs'
import { mkdir, rename } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type {
  ProjectRelocateCheck,
  ProjectRelocateResult,
  ProjectView
} from '../../shared/projects'
import type { Project } from '../../shared/types'
import { t } from '../i18n'
import { projectSessionFiles, type ProjectSessionFile } from './index-queries'
import { isInside, pathKey } from './paths'
import { ProjectError } from './projects'
import { claudeFolderName, moveSessions } from './session-move'

/**
 * Cambiar la carpeta de un proyecto (p. ej. tras renombrarla). El proyecto conserva su `id`, así
 * que carpetas de sesiones, contexto y preferencias siguen igual; lo que depende de la ruta se
 * mueve dentro de `projects/` de la carpeta de Claude Code: las conversaciones (como «Mover a
 * proyecto…», sin tocar su contenido) y la memoria de Claude Code (`memory/`). La carpeta real
 * del proyecto no se toca.
 */

export interface RelocateDeps {
  reader: Database.Database
  /** `projects/` de la carpeta de Claude Code. */
  projectsDir: string
  project(id: string): Project
  view(id: string): Promise<ProjectView>
  checkTarget(id: string, path: string): Promise<string>
  repoint(id: string, path: string, sessionIds: readonly string[]): void
  /** Hay un chat que no está en reposo en esa ruta. */
  busyIn(cwd: string): boolean
  chatState(sessionId: string): 'active' | 'idle' | null
  closeChat(sessionId: string): Promise<void>
  /** Ejecuta `fn` con la vigilancia de la carpeta de Claude Code en pausa. */
  paused<T>(fn: () => Promise<T>): Promise<T>
  /** Nueva pasada del índice tras el cambio. */
  refresh(): Promise<void>
  log?: { warn(scope: string, message: string): void }
  /** Para tests: `rename` de `node:fs/promises`. */
  rename?: (from: string, to: string) => Promise<void>
  platform?: NodeJS.Platform
}

type Memory = ProjectRelocateResult['memory']

/** Dos nombres de carpeta de `projects/` son la misma (en Windows, sin distinguir mayúsculas). */
function sameName(a: string, b: string, platform: NodeJS.Platform): boolean {
  return platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
}

/** La carpeta más usada por las filas, o `null` si no hay. */
function mostUsed(rows: readonly ProjectSessionFile[]): string | null {
  const counts = new Map<string, number>()
  for (const row of rows) counts.set(row.folder, (counts.get(row.folder) ?? 0) + 1)
  let best: string | null = null
  let max = 0
  for (const [folder, count] of counts) {
    if (count > max) [best, max] = [folder, count]
  }
  return best
}

/** Ruta dentro de `projects/` de una carpeta de nombre válido, o `null`. */
function folderPath(projectsDir: string, folder: string): string | null {
  if (!folder) return null
  const path = join(projectsDir, folder)
  return isInside(path, projectsDir) && basename(path) === folder && path !== projectsDir
    ? path
    : null
}

interface Plan {
  project: Project
  path: string
  sameFolder: boolean
  rows: ProjectSessionFile[]
  /** Carpeta de `projects/` de la ruta nueva. */
  target: string | null
  /** Filas que aún no están en `target`. */
  pending: ProjectSessionFile[]
}

async function plan(id: string, raw: string, deps: RelocateDeps): Promise<Plan> {
  const platform = deps.platform ?? process.platform
  const path = await deps.checkTarget(id, raw)
  const project = deps.project(id)
  const rows = projectSessionFiles(deps.reader, pathKey(project.path))
  const sameFolder = pathKey(path) === pathKey(project.path)
  // Con una ruta demasiado larga, Claude Code acorta el nombre con un hash: solo se conoce si ya
  // hay sesiones de esa ruta.
  const target = claudeFolderName(path) ?? mostUsed(projectSessionFiles(deps.reader, pathKey(path)))
  const pending = rows.filter((row) => !target || !sameName(row.folder, target, platform))
  if (!target && pending.length > 0) {
    throw new ProjectError(
      'INVALID_CWD',
      t('La ruta es demasiado larga para mover las conversaciones.')
    )
  }
  return { project, path, sameFolder, rows, target, pending }
}

/** Un id de sesión por conversación, para contar y mover por conversación. */
function onePerConversation(rows: readonly ProjectSessionFile[]): string[] {
  const out = new Map<string, string>()
  for (const row of rows)
    if (!out.has(row.conversationId)) out.set(row.conversationId, row.sessionId)
  return [...out.values()]
}

export async function checkRelocate(
  id: string,
  raw: string,
  deps: RelocateDeps
): Promise<ProjectRelocateCheck> {
  const { path, sameFolder, pending } = await plan(id, raw, deps)
  const writes = pending.map((row) => row.lastWrite ?? 0)
  const lastWriteAt = writes.length > 0 ? Math.max(...writes) : 0
  return {
    path,
    sameFolder,
    conversations: onePerConversation(pending).length,
    ...(lastWriteAt > 0 ? { lastWriteAt: Math.round(lastWriteAt) } : {})
  }
}

/**
 * Mueve `projects/<from>/memory/` a `projects/<to>/memory/`. Si el destino ya tiene memoria no se
 * toca ninguna; la carpeta antigua no se borra aunque quede vacía.
 */
export async function moveMemory(
  from: string,
  to: string,
  deps: Pick<RelocateDeps, 'projectsDir' | 'rename' | 'log'>
): Promise<Memory> {
  const fromDir = folderPath(deps.projectsDir, from)
  const toDir = folderPath(deps.projectsDir, to)
  if (!fromDir || !toDir) return 'failed'
  const source = join(fromDir, 'memory')
  const target = join(toDir, 'memory')
  if (!existsSync(source)) return 'none'
  if (existsSync(target)) return 'conflict'
  try {
    await mkdir(toDir, { recursive: true })
    await (deps.rename ?? rename)(source, target)
    return 'moved'
  } catch (error) {
    deps.log?.warn('projects', `No se pudo mover la memoria de ${from}: ${String(error)}`)
    return 'failed'
  }
}

export async function relocateProject(
  id: string,
  raw: string,
  deps: RelocateDeps
): Promise<ProjectRelocateResult> {
  const platform = deps.platform ?? process.platform
  const { project, path, sameFolder, rows, target, pending } = await plan(id, raw, deps)
  if (deps.busyIn(project.path) || rows.some((row) => deps.chatState(row.sessionId) === 'active')) {
    throw new ProjectError(
      'BUSY',
      t('Claude está trabajando en este proyecto. Espera a que termine para cambiar la carpeta.')
    )
  }
  // La memoria está junto a las sesiones: se busca antes de moverlas.
  const memoryFrom = mostUsed(rows) ?? claudeFolderName(project.path)

  const result = await deps.paused(async () => {
    const outcome =
      pending.length > 0 && target
        ? await moveSessions(onePerConversation(pending), path, {
            reader: deps.reader,
            projectsDir: deps.projectsDir,
            chatState: deps.chatState,
            closeChat: deps.closeChat,
            folder: target,
            ...(deps.log ? { log: deps.log } : {}),
            ...(deps.rename ? { rename: deps.rename } : {})
          })
        : { moved: [], skipped: [], sessions: [] }
    // También las no movidas: si no, dejarían de verse en el proyecto (la lista va por ruta).
    deps.repoint(
      id,
      path,
      rows.map((row) => row.sessionId)
    )
    let memory: Memory = 'none'
    if (!sameFolder && memoryFrom) {
      if (!target) {
        memory = existsSync(join(deps.projectsDir, memoryFrom, 'memory')) ? 'failed' : 'none'
      } else if (!sameName(memoryFrom, target, platform)) {
        memory = await moveMemory(memoryFrom, target, deps)
      }
    }
    return { moved: outcome.moved, skipped: outcome.skipped, memory }
  })
  await deps.refresh().catch(() => undefined)
  return { project: await deps.view(id), ...result }
}

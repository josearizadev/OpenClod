import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { DEFAULT_SPECS_DIR, isSafeRelativeDir, type SpecView } from '../../shared/spec'
import type { Project, SessionFolder } from '../../shared/types'
import type { AppStore } from './app-store'
import { logger as defaultLogger, type Logger } from './logger'
import { isInside, pathKey } from './paths'
import type { ProjectsService } from './projects'
import { nextNumber } from './spec-guidelines'
import { readSpec, titleOf, type SpecFiles } from './spec-reader'
import { t } from '../i18n'

/**
 * Specs del modo SDD en disco: resuelve rutas seguras dentro de la carpeta de specs del proyecto,
 * lee los tres documentos de una spec y crea o reenlaza carpetas SDD. Solo lee: nunca escribe en
 * la spec ni fuera de `state.json`.
 */

/** Tamaño máximo de cada documento: uno mayor se trata como ausente. */
export const SPEC_FILE_MAX = 1024 * 1024

const DOCS = ['requirements', 'design', 'tasks'] as const

/** Rechazo previsto; la capa IPC lo traduce a `IpcError`. */
export class SpecError extends Error {
  constructor(
    readonly code: 'NOT_FOUND' | 'INVALID_ARGS',
    message: string
  ) {
    super(message)
    this.name = 'SpecError'
  }
}

/** Lo que el servicio usa del sistema de archivos (inyectable en los tests). */
export interface SpecFs {
  realpath(path: string): Promise<string>
  stat(
    path: string
  ): Promise<{ isDirectory(): boolean; isFile(): boolean; size: number; mtimeMs: number }>
  readFile(path: string): Promise<string>
  readdir(path: string): Promise<{ name: string; isDirectory(): boolean }[]>
}

const nodeFs: SpecFs = {
  realpath: (path) => realpath(path),
  stat: (path) => stat(path),
  readFile: (path) => readFile(path, 'utf8'),
  readdir: (path) => readdir(path, { withFileTypes: true })
}

export interface SpecCandidate {
  /** Relativa a la carpeta del proyecto, con `/`. */
  dir: string
  title: string
  /** Ya hay una carpeta SDD del proyecto enlazada a ella. */
  hasFolder: boolean
}

export interface SpecServiceOptions {
  store: AppStore
  projects: ProjectsService
  fs?: SpecFs
  log?: Pick<Logger, 'info' | 'warn' | 'error'>
}

export interface SpecService {
  /** Carpeta de specs del proyecto, relativa a la suya: la de sus ajustes o `docs/specs`. */
  specsDir(projectId: string): string
  /** Ruta real de la carpeta de specs, o `null` si no existe o sale de la carpeta del proyecto. */
  specsRoot(project: Project): Promise<string | null>
  /** Ruta real de la spec `dir`, o `null` si no existe o no queda dentro de la carpeta de specs. */
  resolveDir(project: Project, dir: string): Promise<string | null>
  read(folderId: string): Promise<SpecView>
  candidates(projectId: string): Promise<SpecCandidate[]>
  nextNumber(projectId: string): Promise<{ next: string; specsDir: string }>
  /** Carpeta SDD de la spec `dir`; si ya la hay, la devuelve. */
  createFolder(projectId: string, dir: string): Promise<SessionFolder>
  /** Enlaza la carpeta a otra spec; `null` la convierte en carpeta normal. */
  relink(folderId: string, dir: string | null): Promise<SessionFolder>
}

interface Cached {
  key: string
  view: SpecView
}

export function createSpecService(options: SpecServiceOptions): SpecService {
  const { store, projects } = options
  const fs = options.fs ?? nodeFs
  const log = options.log ?? defaultLogger
  const cache = new Map<string, Cached>()

  function specsDir(projectId: string): string {
    const dir = store.get().projectPrefs[projectId]?.specsDir
    return dir && isSafeRelativeDir(dir) ? dir : DEFAULT_SPECS_DIR
  }

  async function real(path: string): Promise<string | null> {
    try {
      return await fs.realpath(path)
    } catch {
      return null
    }
  }

  async function isDir(path: string): Promise<boolean> {
    try {
      return (await fs.stat(path)).isDirectory()
    } catch {
      return false
    }
  }

  function absolute(project: Project, dir: string): string {
    return join(project.path, ...dir.split('/'))
  }

  async function specsRoot(project: Project): Promise<string | null> {
    const base = await real(project.path)
    const root = await real(absolute(project, specsDir(project.id)))
    if (!base || !root || !isInside(root, base) || !(await isDir(root))) return null
    return root
  }

  async function resolveDir(project: Project, dir: string): Promise<string | null> {
    if (!isSafeRelativeDir(dir)) return null
    const root = await specsRoot(project)
    if (!root) return null
    const target = await real(absolute(project, dir))
    if (!target || pathKey(target) === pathKey(root) || !isInside(target, root)) return null
    return (await isDir(target)) ? target : null
  }

  /** Texto de un documento de la spec, o `undefined` si falta, es enorme o sale de la carpeta. */
  async function readDoc(dir: string, name: string): Promise<string | undefined> {
    const path = await real(join(dir, `${name}.md`))
    if (!path || !isInside(path, dir)) return undefined
    try {
      const info = await fs.stat(path)
      if (!info.isFile()) return undefined
      if (info.size > SPEC_FILE_MAX) {
        log.warn('spec', `${path}: más de 1 MB, se trata como ausente`)
        return undefined
      }
      return await fs.readFile(path)
    } catch (error) {
      log.warn('spec', `No se pudo leer ${path}: ${error}`)
      return undefined
    }
  }

  /** Huella de los tres documentos para la caché: cambia con cualquier escritura o borrado. */
  async function fingerprint(dir: string): Promise<string> {
    const parts = await Promise.all(
      DOCS.map(async (name) => {
        try {
          const info = await fs.stat(join(dir, `${name}.md`))
          return `${info.mtimeMs}:${info.size}`
        } catch {
          return '-'
        }
      })
    )
    return `${pathKey(dir)}|${parts.join('|')}`
  }

  function folderOf(folderId: string): SessionFolder & { spec: { dir: string } } {
    const folder = store.get().sessionFolders.find((f) => f.id === folderId)
    if (!folder?.spec) throw new SpecError('NOT_FOUND', t('La carpeta SDD no existe.'))
    return folder as SessionFolder & { spec: { dir: string } }
  }

  /** Subcarpetas de primer nivel de la carpeta de specs con nombre válido, en orden natural. */
  async function specNames(root: string): Promise<string[]> {
    try {
      const entries = await fs.readdir(root)
      return entries
        .filter((e) => e.isDirectory() && isSafeRelativeDir(e.name))
        .map((e) => e.name)
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
    } catch {
      return []
    }
  }

  async function titleFor(project: Project, dir: string): Promise<string> {
    const path = await resolveDir(project, dir)
    return titleOf(dir, path ? await readDoc(path, 'requirements') : undefined)
  }

  function linkedFolder(projectId: string, dir: string, except?: string): SessionFolder | null {
    return projects.folders(projectId).find((f) => f.spec?.dir === dir && f.id !== except) ?? null
  }

  return {
    specsDir,
    specsRoot,
    resolveDir,

    async read(folderId) {
      const folder = folderOf(folderId)
      const { dir } = folder.spec
      const path = await resolveDir(projects.get(folder.projectId), dir)
      if (!path) {
        cache.delete(folderId)
        return readSpec(dir, {}, true)
      }
      const key = await fingerprint(path)
      const cached = cache.get(folderId)
      if (cached?.key === key) return cached.view
      const files: SpecFiles = {}
      for (const name of DOCS) {
        const text = await readDoc(path, name)
        if (text !== undefined) files[name] = text
      }
      const view = readSpec(dir, files)
      cache.set(folderId, { key, view })
      return view
    },

    async candidates(projectId) {
      const project = projects.get(projectId)
      const root = await specsRoot(project)
      if (!root) return []
      const base = specsDir(projectId)
      return Promise.all(
        (await specNames(root)).map(async (name) => {
          const dir = `${base}/${name}`
          return {
            dir,
            title: await titleFor(project, dir),
            hasFolder: linkedFolder(projectId, dir) !== null
          }
        })
      )
    },

    async nextNumber(projectId) {
      const project = projects.get(projectId)
      const root = await specsRoot(project)
      return {
        next: nextNumber(root ? await specNames(root) : []),
        specsDir: specsDir(projectId)
      }
    },

    async createFolder(projectId, dir) {
      const project = projects.get(projectId)
      const existing = linkedFolder(projectId, dir)
      if (existing) return existing
      if (!(await resolveDir(project, dir))) {
        throw new SpecError('NOT_FOUND', t('La spec no existe en la carpeta de specs.'))
      }
      return projects.createFolder({ projectId, name: await titleFor(project, dir), spec: { dir } })
    },

    async relink(folderId, dir) {
      const current = store.get().sessionFolders.find((f) => f.id === folderId)
      if (!current) throw new SpecError('NOT_FOUND', t('La carpeta no existe.'))
      cache.delete(folderId)
      if (dir === null) return projects.updateFolder({ id: folderId, spec: null })
      if (linkedFolder(current.projectId, dir, folderId)) {
        throw new SpecError('INVALID_ARGS', t('Esa spec ya tiene su carpeta SDD.'))
      }
      if (!(await resolveDir(projects.get(current.projectId), dir))) {
        throw new SpecError('NOT_FOUND', t('La spec no existe en la carpeta de specs.'))
      }
      return projects.updateFolder({ id: folderId, spec: { dir } })
    }
  }
}

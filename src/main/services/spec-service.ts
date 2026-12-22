import { watch as chokidarWatch } from 'chokidar'
import { cp, readdir, readFile, realpath, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  DEFAULT_SPECS_DIR,
  isSafeName,
  isSafeRelativeDir,
  type SpecCandidate,
  type SpecPlace,
  type SpecChangedEvent,
  type SpecCreatedEvent,
  type SpecView
} from '../../shared/spec'
import type { Project, SessionFolder } from '../../shared/types'
import type { AppStore } from './app-store'
import type { FsWatcherLike } from './claude-watcher'
import { logger as defaultLogger, type Logger } from './logger'
import { isInside, pathKey } from './paths'
import type { ProjectsService } from './projects'
import { nextNumber } from './spec-guidelines'
import { readSpec, titleOf, type SpecFiles } from './spec-reader'
import type { SpecStore } from './spec-store'
import { t } from '../i18n'

/**
 * Specs del modo SDD en disco: resuelve rutas seguras dentro de la carpeta de specs del proyecto
 * o de su subcarpeta en el almacén de OpenClod (`SpecStore`), lee los tres documentos de una spec y
 * crea o reenlaza carpetas SDD. No escribe en las specs salvo al copiar una al almacén.
 *
 * Vigilancia: un único watcher (`depth: 0`) con las specs de las carpetas SDD del proyecto activo
 * y, mientras haya sesiones de planificación vivas, la carpeta de specs de sus proyectos (o, si aún
 * no existe, la carpeta más cercana que sí, para enterarse de cuándo aparece).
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

export type SpecEvent =
  | { channel: 'spec:changed'; payload: SpecChangedEvent }
  | { channel: 'spec:created'; payload: SpecCreatedEvent }

export type CreateSpecWatcher = (
  paths: string[],
  options: { depth: number; ignored: (path: string, stats?: { isFile(): boolean }) => boolean }
) => FsWatcherLike

/** Dentro de una spec solo cuentan los `.md`; las carpetas pasan (en la raíz son specs nuevas). */
export function isIgnoredSpecPath(path: string, stats?: { isFile(): boolean }): boolean {
  return stats?.isFile() === true && !/\.md$/i.test(path)
}

const defaultCreateWatcher: CreateSpecWatcher = (paths, options) =>
  chokidarWatch(paths, { ignoreInitial: true, awaitWriteFinish: false, ...options })

const FILE_EVENTS = new Set(['add', 'change', 'unlink'])

export interface SpecServiceOptions {
  store: AppStore
  projects: ProjectsService
  /** Almacén de OpenClod; sin él, todas las specs están en el proyecto. */
  specStore?: SpecStore
  emit?: (event: SpecEvent) => void
  fs?: SpecFs
  createWatcher?: CreateSpecWatcher
  /** Ventana de agrupado de los cambios de una spec (ms). */
  windowMs?: number
  log?: Pick<Logger, 'info' | 'warn' | 'error'>
}

export interface SpecService {
  /** Carpeta de specs del proyecto, relativa a la suya: la de sus ajustes o `docs/specs`. */
  specsDir(projectId: string): string
  /** Dónde se guardan las specs nuevas del proyecto: sus ajustes o los generales. */
  location(projectId: string): SpecPlace
  /**
   * Ruta real de la carpeta de specs (en `place`), o `null` si no existe o sale de su base. Con
   * `app` y `create`, crea la subcarpeta del proyecto en el almacén.
   */
  specsRoot(project: Project, place?: SpecPlace, create?: boolean): Promise<string | null>
  /** Ruta real de la spec `dir`, o `null` si no existe o no queda dentro de la carpeta de specs. */
  resolveDir(project: Project, dir: string, place?: SpecPlace): Promise<string | null>
  /** Carpeta desde la que se leen los documentos de la spec de una carpeta SDD (vista previa). */
  fileRoot(folderId: string): Promise<string | null>
  read(folderId: string): Promise<SpecView>
  candidates(projectId: string): Promise<SpecCandidate[]>
  /** Siguiente número libre en el sitio de las specs nuevas; con `app`, `specsDir` es absoluta. */
  nextNumber(
    projectId: string,
    create?: boolean
  ): Promise<{ next: string; specsDir: string; place: SpecPlace }>
  /** Carpeta SDD de la spec `dir`; si ya la hay, la devuelve. */
  createFolder(projectId: string, dir: string, place?: SpecPlace): Promise<SessionFolder>
  /** Enlaza la carpeta a otra spec; `null` la convierte en carpeta normal. */
  relink(folderId: string, dir: string | null, place?: SpecPlace): Promise<SessionFolder>
  /** Copia la spec del proyecto al almacén y enlaza la carpeta a la copia (el original no se toca). */
  copyToStore(folderId: string): Promise<SessionFolder>
  /** Recalcula qué se vigila: al cambiar de proyecto activo o tocar sus carpetas. */
  refresh(): Promise<void>
  /** Empieza una sesión de planificación SDD: se vigila la carpeta de specs de su proyecto. */
  planStarted(projectId: string, conversationId: string): Promise<void>
  /** Termina (se cierra la sesión o su proceso): sin otras, se deja de vigilar esa carpeta. */
  planEnded(conversationId: string): Promise<void>
  /** Espera a que acabe el trabajo pendiente (vigilancia y carpetas creadas solas). */
  whenIdle(): Promise<void>
  dispose(): void
}

interface Cached {
  key: string
  view: SpecView
}

export function createSpecService(options: SpecServiceOptions): SpecService {
  const { store, projects, specStore } = options
  const fs = options.fs ?? nodeFs
  const log = options.log ?? defaultLogger
  const createWatcher = options.createWatcher ?? defaultCreateWatcher
  const windowMs = options.windowMs ?? 200
  const cache = new Map<string, Cached>()

  /** Sesiones de planificación vivas: conversación → proyecto, en orden de inicio. */
  const plans = new Map<string, string>()
  /** Specs ya vistas en la carpeta de specs de cada proyecto con planificación viva. */
  const known = new Map<string, Set<string>>()
  /** Sitio en que planifica cada proyecto con planificación viva (fijado al empezar). */
  const planPlace = new Map<string, SpecPlace>()
  /** Lo vigilado, por clave de ruta: spec → carpetas SDD; raíz o carpeta superior → proyecto. */
  let specDirs = new Map<string, string[]>()
  let roots = new Map<string, string>()
  let ancestors = new Map<string, string>()
  let watcher: FsWatcherLike | null = null
  let watchedKey = ''
  let generation = 0
  let disposed = false
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  let queue: Promise<void> = Promise.resolve()

  function emit(event: SpecEvent): void {
    try {
      options.emit?.(event)
    } catch (error) {
      log.error('spec', error)
    }
  }

  /** Lo que cambia la vigilancia o crea carpetas va en fila, sin solaparse. */
  function enqueue(job: () => Promise<void>): Promise<void> {
    const next = queue.then(job).catch((error: unknown) => log.error('spec', error))
    queue = next
    return next
  }

  function specsDir(projectId: string): string {
    const dir = store.get().projectPrefs[projectId]?.specsDir
    return dir && isSafeRelativeDir(dir) ? dir : DEFAULT_SPECS_DIR
  }

  function location(projectId: string): SpecPlace {
    if (!specStore) return 'project'
    const state = store.get()
    return state.projectPrefs[projectId]?.specsLocation ?? state.specs.location
  }

  function placeOf(spec: { store?: 'app' | undefined }): SpecPlace {
    return spec.store === 'app' ? 'app' : 'project'
  }

  function storeFlag(place: SpecPlace): { store?: 'app' } {
    return place === 'app' ? { store: 'app' } : {}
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

  async function specsRoot(
    project: Project,
    place: SpecPlace = 'project',
    create = false
  ): Promise<string | null> {
    if (place === 'app') {
      if (!specStore) return null
      const dir = await specStore.projectDir(project, create).catch((error: unknown) => {
        log.warn('spec', `Almacén de specs no disponible: ${error}`)
        return null
      })
      const root = dir ? await real(dir) : null
      return root && (await isDir(root)) ? root : null
    }
    const base = await real(project.path)
    const root = await real(absolute(project, specsDir(project.id)))
    if (!base || !root || !isInside(root, base) || !(await isDir(root))) return null
    return root
  }

  /** `dir` es relativa a la carpeta del proyecto o, en el almacén, el nombre de la spec. */
  async function resolveDir(
    project: Project,
    dir: string,
    place: SpecPlace = 'project'
  ): Promise<string | null> {
    if (place === 'app' ? !isSafeName(dir) : !isSafeRelativeDir(dir)) return null
    const root = await specsRoot(project, place)
    if (!root) return null
    const target = await real(place === 'app' ? join(root, dir) : absolute(project, dir))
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

  type SpecFolder = SessionFolder & { spec: NonNullable<SessionFolder['spec']> }

  function folderOf(folderId: string): SpecFolder {
    const folder = store.get().sessionFolders.find((f) => f.id === folderId)
    if (!folder?.spec) throw new SpecError('NOT_FOUND', t('La carpeta SDD no existe.'))
    return folder as SpecFolder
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

  async function titleFor(project: Project, dir: string, place: SpecPlace): Promise<string> {
    const path = await resolveDir(project, dir, place)
    return titleOf(dir, path ? await readDoc(path, 'requirements') : undefined)
  }

  function linkedFolder(
    projectId: string,
    dir: string,
    place: SpecPlace,
    except?: string
  ): SessionFolder | null {
    return (
      projects
        .folders(projectId)
        .find((f) => f.spec?.dir === dir && placeOf(f.spec) === place && f.id !== except) ?? null
    )
  }

  async function ensureFolder(
    projectId: string,
    dir: string,
    place: SpecPlace
  ): Promise<SessionFolder> {
    const project = projects.get(projectId)
    const existing = linkedFolder(projectId, dir, place)
    if (existing) return existing
    if (!(await resolveDir(project, dir, place))) {
      throw new SpecError('NOT_FOUND', t('La spec no existe en la carpeta de specs.'))
    }
    return projects.createFolder({
      projectId,
      name: await titleFor(project, dir, place),
      spec: { dir, ...storeFlag(place) }
    })
  }

  // --- Vigilancia ---

  /** Cambio en una spec: se avisa una vez por ventana (fija, no se alarga con más cambios). */
  function bump(folderId: string): void {
    cache.delete(folderId)
    if (timers.has(folderId)) return
    timers.set(
      folderId,
      setTimeout(() => {
        timers.delete(folderId)
        if (!disposed) emit({ channel: 'spec:changed', payload: { folderId } })
      }, windowMs)
    )
  }

  function onEvent(event: string, path: string): void {
    const key = pathKey(path)
    const parent = pathKey(dirname(path))
    // La propia carpeta de la spec (borrada o vuelta a crear).
    for (const id of specDirs.get(key) ?? []) bump(id)
    if (FILE_EVENTS.has(event) && /\.md$/i.test(path)) {
      for (const id of specDirs.get(parent) ?? []) bump(id)
    }
    if (event !== 'addDir' && event !== 'unlinkDir') return
    const projectId = roots.get(parent)
    if (projectId) void enqueue(() => scan(projectId))
    // Aparece o desaparece la carpeta de specs: hay que vigilar otra cosa.
    if (ancestors.has(parent) || ancestors.has(key) || roots.has(key)) void refresh()
  }

  async function closeWatcher(): Promise<void> {
    generation++
    const w = watcher
    watcher = null
    await w?.close().catch((error: unknown) => log.warn('spec', `No se pudo cerrar: ${error}`))
  }

  function open(paths: string[]): void {
    const gen = ++generation
    try {
      const w = createWatcher(paths, { depth: 0, ignored: isIgnoredSpecPath })
      watcher = w
      w.on('all', (event, path) => {
        if (gen === generation) onEvent(event, path)
      })
      w.on('ready', () => {
        if (gen === generation) log.info('spec', `Vigilando ${paths.length} carpetas de specs`)
      })
      w.on('error', (error) => {
        if (gen !== generation) return
        // Sin vigilancia la vista se refresca al volver a la ventana; se reintenta al recalcular.
        log.warn('spec', `Sin vigilancia de specs: ${error}`)
        watchedKey = ''
        void closeWatcher()
      })
    } catch (error) {
      log.warn('spec', `Sin vigilancia de specs: ${error}`)
      watchedKey = ''
    }
  }

  /** La carpeta existente más cercana a la de specs, sin salir de la del proyecto. */
  async function existingAncestor(project: Project, place: SpecPlace): Promise<string | null> {
    // La subcarpeta del almacén se crea al empezar a planificar.
    if (place === 'app') return null
    const base = await real(project.path)
    if (!base) return null
    const parts = specsDir(project.id).split('/')
    for (let i = parts.length - 1; i >= 0; i--) {
      const path = await real(join(project.path, ...parts.slice(0, i)))
      if (path && isInside(path, base) && (await isDir(path))) return path
    }
    return null
  }

  function find(projectId: string): Project | null {
    try {
      return projects.get(projectId)
    } catch {
      return null
    }
  }

  async function rebuild(): Promise<void> {
    if (disposed) return
    const nextSpecs = new Map<string, string[]>()
    const nextRoots = new Map<string, string>()
    const nextAncestors = new Map<string, string>()
    const paths = new Map<string, string>()
    const activeId = projects.active()
    const active = activeId ? find(activeId) : null
    if (active) {
      for (const folder of projects.folders(active.id)) {
        if (!folder.spec) continue
        const dir = await resolveDir(active, folder.spec.dir, placeOf(folder.spec))
        if (!dir) continue
        const key = pathKey(dir)
        nextSpecs.set(key, [...(nextSpecs.get(key) ?? []), folder.id])
        paths.set(key, dir)
      }
    }
    for (const projectId of new Set(plans.values())) {
      const project = find(projectId)
      if (!project) continue
      const place = planPlace.get(projectId) ?? 'project'
      const root = await specsRoot(project, place)
      const target = root ?? (await existingAncestor(project, place))
      if (!target) continue
      const map = root ? nextRoots : nextAncestors
      map.set(pathKey(target), projectId)
      paths.set(pathKey(target), target)
    }
    specDirs = nextSpecs
    roots = nextRoots
    ancestors = nextAncestors
    const key = [...paths.keys()].sort().join('|')
    if (key !== watchedKey) {
      await closeWatcher()
      watchedKey = key
      if (paths.size > 0) open([...paths.values()])
    }
    // Specs creadas mientras no se vigilaba (o antes de que existiera la carpeta de specs).
    for (const projectId of new Set(nextRoots.values())) await scan(projectId)
  }

  function refresh(): Promise<void> {
    return enqueue(rebuild)
  }

  async function namesIn(project: Project, place: SpecPlace): Promise<string[]> {
    const root = await specsRoot(project, place)
    return root ? specNames(root) : []
  }

  /** `dir` de la spec `name` en la carpeta de specs de `place`. */
  function dirFor(projectId: string, name: string, place: SpecPlace): string {
    return place === 'app' ? name : `${specsDir(projectId)}/${name}`
  }

  /** Compara las specs de la carpeta de specs con las ya vistas y adopta las nuevas. */
  async function scan(projectId: string): Promise<void> {
    const project = find(projectId)
    const seen = known.get(projectId)
    if (!project || !seen || disposed) return
    const place = planPlace.get(projectId) ?? 'project'
    const names = await namesIn(project, place)
    known.set(projectId, new Set(names))
    for (const name of names) {
      if (!seen.has(name)) await adopt(projectId, dirFor(projectId, name, place), place)
    }
  }

  /** Spec nueva escrita por una sesión de planificación: su carpeta SDD y, si toca, la sesión. */
  async function adopt(projectId: string, dir: string, place: SpecPlace): Promise<void> {
    if (linkedFolder(projectId, dir, place)) return
    const conversationId = [...plans].filter(([, p]) => p === projectId).pop()?.[0]
    if (!conversationId) return
    let folder: SessionFolder
    try {
      folder = await ensureFolder(projectId, dir, place)
    } catch (error) {
      log.warn('spec', `No se pudo crear la carpeta SDD de ${dir}: ${error}`)
      return
    }
    // La sesión se queda en la primera spec que creó.
    const state = store.get()
    const currentId = state.sessionMeta[conversationId]?.folderId
    const current = state.sessionFolders.find((f) => f.id === currentId)
    const moved = !current?.spec
    if (moved) projects.assignFolder(conversationId, folder.id)
    log.info('spec', `Carpeta SDD creada para ${dir}`)
    emit({
      channel: 'spec:created',
      payload: { folder, sessionId: conversationId, undo: true, moved }
    })
    void refresh()
  }

  async function relinkTo(
    folderId: string,
    dir: string | null,
    place: SpecPlace
  ): Promise<SessionFolder> {
    const current = store.get().sessionFolders.find((f) => f.id === folderId)
    if (!current) throw new SpecError('NOT_FOUND', t('La carpeta no existe.'))
    cache.delete(folderId)
    if (dir !== null) {
      if (linkedFolder(current.projectId, dir, place, folderId)) {
        throw new SpecError('INVALID_ARGS', t('Esa spec ya tiene su carpeta SDD.'))
      }
      if (!(await resolveDir(projects.get(current.projectId), dir, place))) {
        throw new SpecError('NOT_FOUND', t('La spec no existe en la carpeta de specs.'))
      }
    }
    const folder = projects.updateFolder({
      id: folderId,
      spec: dir === null ? null : { dir, ...storeFlag(place) }
    })
    await refresh()
    return folder
  }

  return {
    specsDir,
    location,
    specsRoot,
    resolveDir,

    async fileRoot(folderId) {
      const folder = folderOf(folderId)
      const project = projects.get(folder.projectId)
      const place = placeOf(folder.spec)
      return place === 'app' ? specsRoot(project, 'app') : project.path
    },

    async read(folderId) {
      const folder = folderOf(folderId)
      const { dir } = folder.spec
      const place = placeOf(folder.spec)
      const path = await resolveDir(projects.get(folder.projectId), dir, place)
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
      if (place === 'app') view.absolute = path
      cache.set(folderId, { key, view })
      return view
    },

    async candidates(projectId) {
      const project = projects.get(projectId)
      const out: SpecCandidate[] = []
      for (const place of ['app', 'project'] as const) {
        const root = await specsRoot(project, place)
        if (!root) continue
        for (const name of await specNames(root)) {
          const dir = dirFor(projectId, name, place)
          out.push({
            dir,
            ...storeFlag(place),
            title: await titleFor(project, dir, place),
            hasFolder: linkedFolder(projectId, dir, place) !== null
          })
        }
      }
      return out
    },

    async nextNumber(projectId, create = false) {
      const project = projects.get(projectId)
      const place = location(projectId)
      const root = await specsRoot(project, place, create)
      if (place === 'app') {
        const absolutePath =
          root ?? (await specStore?.projectDir(project, false).catch(() => null)) ?? null
        return {
          next: nextNumber(root ? await specNames(root) : []),
          specsDir: (absolutePath ?? specStore?.root() ?? '').replace(/\\/g, '/'),
          place
        }
      }
      return {
        next: nextNumber(root ? await specNames(root) : []),
        specsDir: specsDir(projectId),
        place
      }
    },

    async createFolder(projectId, dir, place = 'project') {
      const folder = await ensureFolder(projectId, dir, place)
      await refresh()
      return folder
    },

    relink: (folderId, dir, place = 'project') => relinkTo(folderId, dir, place),

    async copyToStore(folderId) {
      const folder = folderOf(folderId)
      if (placeOf(folder.spec) === 'app') return folder
      const project = projects.get(folder.projectId)
      const source = await resolveDir(project, folder.spec.dir, 'project')
      if (!source) throw new SpecError('NOT_FOUND', t('La spec no existe en la carpeta de specs.'))
      const root = await specsRoot(project, 'app', true)
      if (!root) {
        throw new SpecError('NOT_FOUND', t('El almacén de specs de OpenClod no está disponible.'))
      }
      const name = folder.spec.dir.split('/').pop() ?? folder.spec.dir
      const target = join(root, name)
      if (await real(target)) {
        throw new SpecError(
          'INVALID_ARGS',
          t('Ya hay una spec «{name}» en OpenClod: no se ha copiado.', { name })
        )
      }
      await cp(source, target, { recursive: true, errorOnExist: true, force: false })
      log.info('spec', `Spec ${folder.spec.dir} copiada al almacén`)
      return relinkTo(folderId, name, 'app')
    },

    refresh,

    planStarted(projectId, conversationId) {
      return enqueue(async () => {
        const project = find(projectId)
        if (!project) return
        plans.delete(conversationId)
        plans.set(conversationId, projectId)
        if (!known.has(projectId)) {
          const place = location(projectId)
          // La subcarpeta del almacén se crea ya: Claude escribirá ahí la spec.
          if (place === 'app') await specsRoot(project, 'app', true)
          planPlace.set(projectId, place)
          known.set(projectId, new Set(await namesIn(project, place)))
        }
        await rebuild()
      })
    },

    planEnded(conversationId) {
      return enqueue(async () => {
        const projectId = plans.get(conversationId)
        if (!projectId) return
        // Una spec recién creada que aún no se había visto también cuenta.
        await scan(projectId)
        plans.delete(conversationId)
        if (![...plans.values()].includes(projectId)) {
          known.delete(projectId)
          planPlace.delete(projectId)
        }
        await rebuild()
      })
    },

    whenIdle: () => queue,

    dispose() {
      disposed = true
      for (const timer of timers.values()) clearTimeout(timer)
      timers.clear()
      void closeWatcher()
    }
  }
}

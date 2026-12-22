import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import {
  access,
  cp,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  unlink,
  writeFile
} from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { isSafeName, type OrphanStore, type SpecStoreInfo } from '../../shared/spec'
import type { Project } from '../../shared/types'
import type { AppStore } from './app-store'
import { logger as defaultLogger, type Logger } from './logger'
import { isInside, pathKey } from './paths'
import { t } from '../i18n'

/**
 * Almacén de specs de OpenClod: una carpeta de la app, fuera de los repositorios, con una
 * subcarpeta por proyecto. Las specs que se guardan ahí no dependen de la rama.
 *
 * Cada subcarpeta lleva un manifiesto (`.openclod.json`) con el id, el nombre y la ruta del
 * proyecto: sirve para volver a asociarla si se reimporta la misma carpeta, para listar las de
 * proyectos quitados y para no tocar en la limpieza nada que no haya creado OpenClod.
 */

export const MANIFEST = '.openclod.json'

const ManifestSchema = z.object({
  projectId: z.string().max(100),
  name: z.string().max(512),
  path: z.string().min(1).max(1024)
})
type Manifest = z.infer<typeof ManifestSchema>

/** Rechazo previsto; la capa IPC lo traduce a `IpcError`. */
export class SpecStoreError extends Error {
  constructor(
    readonly code: 'NOT_FOUND' | 'INVALID_ARGS',
    message: string
  ) {
    super(message)
    this.name = 'SpecStoreError'
  }
}

export interface SpecStoreOptions {
  store: AppStore
  /** Raíz por defecto: `<userData>/specs`. */
  defaultRoot: string
  claudeDir: () => string
  /** Mover a la papelera del sistema (`shell.trashItem`). */
  trash: (path: string) => Promise<void>
  log?: Pick<Logger, 'info' | 'warn' | 'error'>
}

export interface SpecStore {
  info(): Promise<SpecStoreInfo>
  /** Raíz efectiva: la elegida por el usuario o la de por defecto. */
  root(): string
  /**
   * Subcarpeta del proyecto en el almacén. Sin una asignada, reutiliza la que tenga su misma ruta;
   * si no la hay y `create`, la crea con su manifiesto. `null` si no existe y no se crea.
   */
  projectDir(project: Project, create: boolean): Promise<string | null>
  /** Hay alguna subcarpeta de proyecto en la raíz actual. */
  hasSpecs(): Promise<boolean>
  orphans(): Promise<OrphanStore[]>
  /** Manda a la papelera subcarpetas de proyectos quitados (solo las que lo son). */
  trash(names: string[]): Promise<void>
  /** Cambia la raíz (`null` = la de por defecto); con `move`, se lleva las subcarpetas. */
  setRoot(root: string | null, move: boolean): Promise<{ skipped: string[] }>
}

/** `mi proyecto` → `mi-proyecto`: minúsculas, sin acentos, solo letras, cifras y guiones. */
export function slug(name: string): string {
  const out = name
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '')
  return out || 'proyecto'
}

export function createSpecStore(options: SpecStoreOptions): SpecStore {
  const { store } = options
  const log = options.log ?? defaultLogger

  function root(): string {
    return store.get().specsRoot ?? options.defaultRoot
  }

  async function isDir(path: string): Promise<boolean> {
    try {
      return (await stat(path)).isDirectory()
    } catch {
      return false
    }
  }

  async function readManifest(dir: string): Promise<Manifest | null> {
    try {
      const parsed = ManifestSchema.safeParse(
        JSON.parse(await readFile(join(dir, MANIFEST), 'utf8'))
      )
      return parsed.success ? parsed.data : null
    } catch {
      return null
    }
  }

  async function writeManifest(dir: string, project: Project): Promise<void> {
    const manifest: Manifest = { projectId: project.id, name: project.name, path: project.path }
    await writeFile(join(dir, MANIFEST), JSON.stringify(manifest, null, 2) + '\n', 'utf8')
  }

  /** Subcarpetas de la raíz con manifiesto válido. */
  async function entries(base = root()): Promise<{ name: string; manifest: Manifest }[]> {
    let list: { name: string; isDirectory(): boolean }[]
    try {
      list = await readdir(base, { withFileTypes: true })
    } catch {
      return []
    }
    const out: { name: string; manifest: Manifest }[] = []
    for (const entry of list) {
      if (!entry.isDirectory() || !isSafeName(entry.name)) continue
      const manifest = await readManifest(join(base, entry.name))
      if (manifest) out.push({ name: entry.name, manifest })
    }
    return out
  }

  function assigned(projectId: string): string | null {
    const name = store.get().projectPrefs[projectId]?.specsStore
    return name && isSafeName(name) ? name : null
  }

  function assign(projectId: string, name: string): void {
    const prefs = store.get().projectPrefs
    store.set({
      projectPrefs: { ...prefs, [projectId]: { ...prefs[projectId], specsStore: name } }
    })
  }

  /** Nombres de subcarpeta ya usados por otros proyectos (en disco o asignados). */
  function takenBy(projectId: string): Set<string> {
    const out = new Set<string>()
    for (const [id, prefs] of Object.entries(store.get().projectPrefs)) {
      if (id !== projectId && prefs.specsStore) out.add(prefs.specsStore.toLowerCase())
    }
    return out
  }

  async function freeName(project: Project): Promise<string> {
    const base = `${slug(project.name)}-${project.id.replace(/-/g, '').slice(0, 4)}`
    const taken = takenBy(project.id)
    for (let i = 1; i < 1000; i++) {
      const name = i === 1 ? base : `${base}-${i}`
      if (taken.has(name.toLowerCase())) continue
      const dir = join(root(), name)
      if (!(await isDir(dir))) return name
      const manifest = await readManifest(dir)
      if (manifest?.projectId === project.id) return name
    }
    return `${base}-${randomUUID().slice(0, 8)}`
  }

  /** Busca una subcarpeta de este proyecto (mismo id o misma ruta) aún sin asignar. */
  async function findExisting(project: Project): Promise<string | null> {
    const key = pathKey(project.path)
    const taken = takenBy(project.id)
    const list = await entries()
    const match =
      list.find((e) => e.manifest.projectId === project.id) ??
      list.find((e) => pathKey(e.manifest.path) === key && !taken.has(e.name.toLowerCase()))
    return match?.name ?? null
  }

  async function projectDir(project: Project, create: boolean): Promise<string | null> {
    let name = assigned(project.id)
    if (!name) {
      name = await findExisting(project)
      if (name) {
        assign(project.id, name)
        await writeManifest(join(root(), name), project).catch((error: unknown) =>
          log.warn('spec-store', `No se pudo actualizar el manifiesto de ${name}: ${error}`)
        )
        log.info('spec-store', `Specs de ${project.name} recuperadas del almacén`)
      }
    }
    if (name) {
      const dir = join(root(), name)
      if (await isDir(dir)) return dir
      if (!create) return null
    }
    if (!create) return null
    if (!name) name = await freeName(project)
    const dir = join(root(), name)
    await mkdir(dir, { recursive: true })
    if (!(await readManifest(dir))) await writeManifest(dir, project)
    assign(project.id, name)
    return dir
  }

  /** Tamaño en bytes y número de specs (subcarpetas) de una subcarpeta del almacén. */
  async function measure(dir: string): Promise<{ specs: number; bytes: number }> {
    let specs = 0
    let bytes = 0
    async function walk(path: string, depth: number): Promise<void> {
      let list: { name: string; isDirectory(): boolean; isFile(): boolean }[]
      try {
        list = await readdir(path, { withFileTypes: true })
      } catch {
        return
      }
      for (const entry of list) {
        const child = join(path, entry.name)
        if (entry.isDirectory()) {
          if (depth === 0) specs++
          await walk(child, depth + 1)
        } else if (entry.isFile()) {
          bytes += await stat(child).then(
            (s) => s.size,
            () => 0
          )
        }
      }
    }
    await walk(dir, 0)
    return { specs, bytes }
  }

  async function orphanEntries(): Promise<{ name: string; manifest: Manifest }[]> {
    const state = store.get()
    const ids = new Set(state.projects.map((p) => p.id))
    const paths = new Set(state.projects.map((p) => pathKey(p.path)))
    const names = new Set(
      Object.entries(state.projectPrefs)
        .filter(([id, prefs]) => ids.has(id) && prefs.specsStore)
        .map(([, prefs]) => (prefs.specsStore ?? '').toLowerCase())
    )
    return (await entries()).filter(
      (e) =>
        !names.has(e.name.toLowerCase()) &&
        !ids.has(e.manifest.projectId) &&
        !paths.has(pathKey(e.manifest.path))
    )
  }

  /** Se puede crear y borrar un archivo en la carpeta. */
  async function writable(dir: string): Promise<boolean> {
    const probe = join(dir, `.openclod-${randomUUID()}.tmp`)
    try {
      await access(dir, constants.W_OK)
      await writeFile(probe, '')
      await unlink(probe)
      return true
    } catch {
      return false
    }
  }

  async function moveDir(from: string, to: string): Promise<void> {
    try {
      await rename(from, to)
    } catch (error) {
      // Entre unidades: copiar y luego borrar el original.
      if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error
      await cp(from, to, { recursive: true, errorOnExist: true, force: false })
      await rm(from, { recursive: true, force: true })
    }
  }

  async function validateRoot(path: string): Promise<void> {
    if (!(await isDir(path))) {
      throw new SpecStoreError('INVALID_ARGS', t('La carpeta no existe.'))
    }
    const claudeDir = options.claudeDir()
    if (isInside(path, claudeDir) || isInside(claudeDir, path)) {
      throw new SpecStoreError(
        'INVALID_ARGS',
        t('No se pueden guardar las specs en la carpeta de Claude Code.')
      )
    }
    if (store.get().projects.some((p) => p.kind !== 'computer' && isInside(path, p.path))) {
      throw new SpecStoreError(
        'INVALID_ARGS',
        t('Elige una carpeta fuera de tus proyectos: dentro de uno dependería de su rama.')
      )
    }
    const current = root()
    if (
      pathKey(path) !== pathKey(current) &&
      (isInside(path, current) || isInside(current, path))
    ) {
      throw new SpecStoreError(
        'INVALID_ARGS',
        t('La carpeta nueva no puede estar dentro de la actual ni contenerla.')
      )
    }
    if (!(await writable(path))) {
      throw new SpecStoreError('INVALID_ARGS', t('No se puede escribir en esa carpeta.'))
    }
  }

  return {
    root,

    async info() {
      return {
        root: root(),
        isDefault: store.get().specsRoot === null,
        available: await isDir(root())
      }
    },

    projectDir,

    async hasSpecs() {
      return (await entries()).length > 0
    },

    async orphans() {
      const base = root()
      return Promise.all(
        (await orphanEntries()).map(async ({ name, manifest }) => ({
          name,
          projectName: manifest.name,
          projectPath: manifest.path,
          ...(await measure(join(base, name)))
        }))
      )
    },

    async trash(names) {
      const allowed = new Set((await orphanEntries()).map((e) => e.name))
      for (const name of names) {
        if (!allowed.has(name)) {
          throw new SpecStoreError('NOT_FOUND', t('Esa carpeta ya no está en el almacén.'))
        }
      }
      for (const name of names) {
        await options.trash(join(root(), name))
        log.info('spec-store', `Specs de un proyecto quitado a la papelera: ${name}`)
      }
    },

    async setRoot(next, move) {
      const current = root()
      const target = next ?? options.defaultRoot
      if (next === null) await mkdir(target, { recursive: true })
      if (pathKey(target) === pathKey(current)) {
        store.set({ specsRoot: next })
        return { skipped: [] }
      }
      await validateRoot(target)
      const skipped: string[] = []
      if (move) {
        for (const { name } of await entries(current)) {
          const to = join(target, name)
          if (await isDir(to)) {
            skipped.push(name)
            continue
          }
          try {
            await moveDir(join(current, name), to)
          } catch (error) {
            log.warn('spec-store', `No se pudo mover ${name}: ${error}`)
            skipped.push(name)
          }
        }
      }
      store.set({ specsRoot: next })
      log.info('spec-store', `Raíz del almacén de specs cambiada${move ? ' (con sus specs)' : ''}`)
      return { skipped }
    }
  }
}

import type Database from 'better-sqlite3'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { rename } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createAppStore } from '../../src/main/services/app-store'
import { openIndex } from '../../src/main/services/index-schema'
import { runPass } from '../../src/main/services/indexer'
import {
  checkRelocate,
  moveMemory,
  relocateProject,
  type RelocateDeps
} from '../../src/main/services/project-relocate'
import { ProjectError, createProjectsService } from '../../src/main/services/projects'
import { claudeFolderName } from '../../src/main/services/session-move'
import type { SessionFolder } from '../../src/shared/types'

const FIXTURES = join(__dirname, '../fixtures/claude')
const NUBE = 'Z:\\web\\Nube'
const PROJECT_ID = '11111111-1111-4111-8111-111111111111'
const quiet = { info: (): void => {}, warn: (): void => {}, error: (): void => {} }
const dirs: string[] = []
const connections: Database.Database[] = []

afterEach(() => {
  for (const db of connections.splice(0)) db.close()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/**
 * Proyecto «Nube» (la ruta de los fixtures, que no existe en disco: «Carpeta no encontrada») con
 * una carpeta de sesiones, y una carpeta nueva a la que apuntarlo.
 */
interface Ctx {
  root: string
  claudeDir: string
  projectsDir: string
  nube: string
  target: string
  targetFolder: string
  store: ReturnType<typeof createAppStore>
  service: ReturnType<typeof createProjectsService>
  folder: SessionFolder
  deps: RelocateDeps
  setBusy: (value: boolean) => void
}

async function setup(name = 'Nube'): Promise<Ctx> {
  const root = mkdtempSync(join(tmpdir(), 'bitacora-relocate-'))
  dirs.push(root)
  const claudeDir = join(root, 'claude')
  cpSync(FIXTURES, claudeDir, { recursive: true })
  const projectsDir = join(claudeDir, 'projects')
  const opened = openIndex(join(root, 'bitacora.db'), quiet)
  if (!opened.ok) throw new Error(opened.error)
  connections.push(opened.db)
  const db = opened.db
  await runPass(db, claudeDir, quiet)
  const store = createAppStore(join(root, 'state.json'), quiet)
  const at = '2026-11-01T10:00:00.000Z'
  store.set({
    projects: [{ id: PROJECT_ID, path: NUBE, name, addedAt: at, lastOpenedAt: at }],
    activeProjectId: PROJECT_ID
  })
  const service = createProjectsService({ store, reader: db, claudeDir: () => claudeDir })
  const folder = service.createFolder({ projectId: PROJECT_ID, name: 'Tarea' })
  const target = join(root, 'work', 'NubeNueva')
  mkdirSync(target, { recursive: true })
  const targetFolder = join(projectsDir, claudeFolderName(target) ?? 'x')
  let busy = false
  const deps: RelocateDeps = {
    reader: db,
    projectsDir,
    project: (id) => service.get(id),
    view: (id) => service.view(id),
    checkTarget: (id, path) => service.checkTarget(id, path),
    repoint: (id, path, ids) => service.repoint(id, path, ids),
    busyIn: () => busy,
    chatState: () => null,
    closeChat: () => Promise.resolve(),
    paused: (fn) => fn(),
    refresh: async () => {
      await runPass(db, claudeDir, quiet, undefined, store.get().sessionMoves)
    }
  }
  return {
    root,
    claudeDir,
    projectsDir,
    nube: join(projectsDir, 'Z--web-Nube'),
    target,
    targetFolder,
    store,
    service,
    folder,
    deps,
    setBusy: (value) => {
      busy = value
    }
  }
}

async function rejection(promise: Promise<unknown>): Promise<ProjectError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e
  )
  expect(error).toBeInstanceOf(ProjectError)
  return error as ProjectError
}

describe('cambiar la carpeta de un proyecto', () => {
  it('comprueba sin tocar nada', async () => {
    const { deps, target, nube } = await setup()
    const before = (await import('node:fs')).readdirSync(nube).sort()
    const check = await checkRelocate(PROJECT_ID, target, deps)
    expect(check).toMatchObject({ path: target, sameFolder: false })
    expect(check.conversations).toBeGreaterThan(0)
    expect((await import('node:fs')).readdirSync(nube).sort()).toEqual(before)
  })

  it('mueve sesiones y memoria y conserva id, carpetas y contexto', async () => {
    const { deps, target, targetFolder, nube, service, store, folder } = await setup()
    const listed = service.sessions(PROJECT_ID)
    expect(listed.length).toBeGreaterThan(0)
    const first = listed[0]!
    service.update({ sessionId: first.sessionId, folderId: folder.id })
    const memory = readFileSync(join(nube, 'memory', 'MEMORY.md'), 'utf8')

    const result = await relocateProject(PROJECT_ID, target, deps)

    expect(result.skipped).toEqual([])
    expect(result.moved).toHaveLength(listed.length)
    expect(result.memory).toBe('moved')
    expect(result.project).toMatchObject({
      id: PROJECT_ID,
      path: target,
      name: 'NubeNueva',
      missing: false
    })
    expect(readFileSync(join(targetFolder, 'memory', 'MEMORY.md'), 'utf8')).toBe(memory)
    expect(existsSync(join(nube, 'memory'))).toBe(false)
    expect(existsSync(join(targetFolder, `${first.sessionId}.jsonl`))).toBe(true)
    // Misma lista, con la carpeta de sesiones intacta.
    const after = service.sessions(PROJECT_ID)
    expect(after.map((s) => s.sessionId).sort()).toEqual(listed.map((s) => s.sessionId).sort())
    expect(after.find((s) => s.sessionId === first.sessionId)?.folderId).toBe(folder.id)
    expect(store.get().sessionFolders).toHaveLength(1)
  })

  it('un nombre personalizado no cambia', async () => {
    const { deps, target } = await setup('Mi nube')
    const result = await relocateProject(PROJECT_ID, target, deps)
    expect(result.project.name).toBe('Mi nube')
  })

  it('con un chat trabajando no mueve nada', async () => {
    const { deps, target, nube, setBusy, store } = await setup()
    setBusy(true)
    const error = await rejection(relocateProject(PROJECT_ID, target, deps))
    expect(error.code).toBe('BUSY')
    expect(existsSync(join(nube, 'memory'))).toBe(true)
    expect(store.get().projects[0]?.path).toBe(NUBE)

    setBusy(false)
    const active = await rejection(
      relocateProject(PROJECT_ID, target, { ...deps, chatState: () => 'active' })
    )
    expect(active.code).toBe('BUSY')
  })

  it('si el destino ya tiene memoria, no toca ninguna', async () => {
    const { deps, target, targetFolder, nube } = await setup()
    mkdirSync(join(targetFolder, 'memory'), { recursive: true })
    const result = await relocateProject(PROJECT_ID, target, deps)
    expect(result.memory).toBe('conflict')
    expect(existsSync(join(nube, 'memory', 'MEMORY.md'))).toBe(true)
  })

  it('moveMemory: sin memoria, con fallo y fuera de projects/', async () => {
    const { projectsDir } = await setup()
    expect(await moveMemory('Z--demo', 'Z--otra', { projectsDir })).toBe('none')
    expect(
      await moveMemory('Z--web-Nube', 'Z--otra', {
        projectsDir,
        rename: () => Promise.reject(new Error('EBUSY'))
      })
    ).toBe('failed')
    expect(existsSync(join(projectsDir, 'Z--web-Nube', 'memory'))).toBe(true)
    expect(await moveMemory('Z--web-Nube', '..', { projectsDir })).toBe('failed')
  })

  it('un fallo parcial deja todo visible y se reintenta con la misma carpeta', async () => {
    const { deps, target, service } = await setup()
    const listed = service.sessions(PROJECT_ID)
    let failed = false
    const result = await relocateProject(PROJECT_ID, target, {
      ...deps,
      rename: async (from, to) => {
        if (!failed && from.endsWith('.jsonl')) {
          failed = true
          throw new Error('EBUSY')
        }
        await rename(from, to)
      }
    })
    expect(result.skipped).toHaveLength(1)
    expect(result.moved).toHaveLength(listed.length - 1)
    expect(result.project.path).toBe(target)
    // Siguen todas en el proyecto, también la pendiente.
    expect(service.sessions(PROJECT_ID)).toHaveLength(listed.length)

    const check = await checkRelocate(PROJECT_ID, target, deps)
    expect(check).toMatchObject({ sameFolder: true, conversations: 1 })
    const retry = await relocateProject(PROJECT_ID, target, deps)
    expect(retry).toMatchObject({ skipped: [], memory: 'none' })
    expect(retry.moved).toHaveLength(1)
    expect((await checkRelocate(PROJECT_ID, target, deps)).conversations).toBe(0)
  })

  it('rechaza rutas no válidas, Mi PC y la carpeta de otro proyecto', async () => {
    const { deps, root, claudeDir, store } = await setup()
    expect((await rejection(checkRelocate(PROJECT_ID, join(root, 'nada'), deps))).code).toBe(
      'INVALID_CWD'
    )
    expect((await rejection(checkRelocate(PROJECT_ID, claudeDir, deps))).code).toBe('INVALID_CWD')

    const other = join(root, 'work', 'Otro')
    mkdirSync(other, { recursive: true })
    const at = '2026-11-01T10:00:00.000Z'
    const otherId = '22222222-2222-4222-8222-222222222222'
    store.set({
      projects: [
        ...store.get().projects,
        { id: otherId, path: other, name: 'Otro', addedAt: at, lastOpenedAt: at }
      ]
    })
    expect((await rejection(checkRelocate(PROJECT_ID, other, deps))).code).toBe('INVALID_CWD')

    store.set({
      projects: store
        .get()
        .projects.map((p) => (p.id === otherId ? { ...p, kind: 'computer' as const } : p))
    })
    expect((await rejection(checkRelocate(otherId, root, deps))).code).toBe('PROTECTED')
  })

  it('repoint pasa a la ruta nueva las sesiones ya reasignadas a la anterior', async () => {
    const { service, store, target } = await setup()
    store.set({ sessionMoves: { s1: NUBE, s2: 'Z:\\otra' } })
    service.repoint(PROJECT_ID, target, ['s3'])
    expect(store.get().sessionMoves).toEqual({ s1: target, s2: 'Z:\\otra', s3: target })
  })
})

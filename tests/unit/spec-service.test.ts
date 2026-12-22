import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { readFile, readdir, realpath, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createAppStore } from '../../src/main/services/app-store'
import { createProjectsService } from '../../src/main/services/projects'
import {
  SPEC_FILE_MAX,
  SpecError,
  createSpecService,
  isIgnoredSpecPath,
  type SpecEvent,
  type SpecFs
} from '../../src/main/services/spec-service'
import { createSpecStore } from '../../src/main/services/spec-store'

const SPECS = join(__dirname, '../fixtures/specs')
const PROJECT_ID = '6f1c2b4e-8d3a-4f5b-9c7e-1a2b3c4d5e6f'
const quiet = { info: (): void => {}, warn: (): void => {}, error: (): void => {} }
const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** Watcher falso: guarda qué vigila y deja disparar eventos a mano. */
class FakeWatcher {
  closed = false
  private listeners: ((event: string, path: string) => void)[] = []
  constructor(
    readonly paths: string[],
    readonly depth: number
  ) {}
  on(event: string, listener: (...args: never[]) => void): this {
    if (event === 'all') this.listeners.push(listener as (event: string, path: string) => void)
    return this
  }
  fire(event: string, path: string): void {
    for (const listener of this.listeners) listener(event, path)
  }
  close(): Promise<void> {
    this.closed = true
    return Promise.resolve()
  }
}

/** Proyecto temporal con las specs de los fixtures en `docs/specs`; con `store`, almacén vacío. */
function setup(opts: { store?: boolean } = {}): {
  root: string
  /** Raíz del almacén de specs (solo con `store`). */
  storeRoot: string
  path: string
  specs: string
  store: ReturnType<typeof createAppStore>
  projects: ReturnType<typeof createProjectsService>
  service: ReturnType<typeof createSpecService>
  reads: string[]
  events: SpecEvent[]
  watchers: FakeWatcher[]
  /** El watcher abierto ahora (falla si no hay ninguno). */
  live: () => FakeWatcher
  /** Espera a que el servicio acabe lo que tiene en fila (también lo que encola al acabar). */
  idle: () => Promise<void>
} {
  const root = mkdtempSync(join(tmpdir(), 'openclod-spec-'))
  dirs.push(root)
  const path = join(root, 'proyecto')
  const specs = join(path, 'docs', 'specs')
  mkdirSync(specs, { recursive: true })
  cpSync(SPECS, specs, { recursive: true })
  const store = createAppStore(join(root, 'state.json'), quiet)
  store.set({
    projects: [
      {
        id: PROJECT_ID,
        path,
        name: 'Proyecto',
        addedAt: '2026-12-14T10:00:00.000Z',
        lastOpenedAt: '2026-12-14T10:00:00.000Z'
      }
    ],
    activeProjectId: PROJECT_ID
  })
  const projects = createProjectsService({ store, reader: null, claudeDir: () => join(root, 'c') })
  const storeRoot = join(root, 'userdata', 'specs')
  const specStore = opts.store
    ? createSpecStore({
        store,
        defaultRoot: storeRoot,
        claudeDir: () => join(root, 'c'),
        trash: async () => {},
        log: quiet
      })
    : undefined
  const reads: string[] = []
  const fs: SpecFs = {
    realpath: (p) => realpath(p),
    stat: (p) => stat(p),
    readFile: (p) => {
      reads.push(p)
      return readFile(p, 'utf8')
    },
    readdir: (p) => readdir(p, { withFileTypes: true })
  }
  const events: SpecEvent[] = []
  const watchers: FakeWatcher[] = []
  const service = createSpecService({
    store,
    projects,
    ...(specStore ? { specStore } : {}),
    fs,
    log: quiet,
    windowMs: 30,
    emit: (event) => events.push(event),
    createWatcher: (paths, options) => {
      const w = new FakeWatcher(paths, options.depth)
      watchers.push(w)
      return w
    }
  })
  const live = (): FakeWatcher => {
    const open = watchers.filter((w) => !w.closed)
    expect(open).toHaveLength(1)
    return open[0] as FakeWatcher
  }
  const idle = async (): Promise<void> => {
    for (let i = 0; i < 5; i++) await service.whenIdle()
  }
  return {
    root,
    storeRoot,
    path,
    specs,
    store,
    projects,
    service,
    reads,
    events,
    watchers,
    live,
    idle
  }
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

async function rejection(promise: Promise<unknown>): Promise<SpecError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e
  )
  expect(error).toBeInstanceOf(SpecError)
  return error as SpecError
}

describe('spec-service: rutas', () => {
  it('resolveDir solo acepta specs reales dentro de la carpeta de specs', async () => {
    const { root, specs, projects, service } = setup()
    const project = projects.get(PROJECT_ID)
    expect(await service.resolveDir(project, 'docs/specs/07-exportar-notas')).toBe(
      await realpath(join(specs, '07-exportar-notas'))
    )
    for (const dir of [
      'docs/specs/../specs/07-exportar-notas',
      '../fuera',
      join(specs, '07-exportar-notas'),
      'docs/specs',
      'docs/specs/no-existe',
      'docs/specs/07-exportar-notas/tasks.md',
      'docs'
    ]) {
      expect(await service.resolveDir(project, dir)).toBeNull()
    }
    // Un enlace que sale de la carpeta de specs no vale aunque su nombre esté dentro.
    const outside = join(root, 'fuera')
    mkdirSync(outside)
    writeFileSync(join(outside, 'tasks.md'), '- [ ] **1. Fuera**\n')
    symlinkSync(outside, join(specs, '99-enlace'), 'junction')
    expect(await service.resolveDir(project, 'docs/specs/99-enlace')).toBeNull()
  })

  it('carpeta de specs: la de los ajustes del proyecto o `docs/specs`', async () => {
    const { path, store, projects, service } = setup()
    const project = projects.get(PROJECT_ID)
    expect(service.specsDir(PROJECT_ID)).toBe('docs/specs')
    mkdirSync(join(path, 'planes', '01-uno'), { recursive: true })
    store.set({ projectPrefs: { [PROJECT_ID]: { specsDir: 'planes' } } })
    expect(service.specsDir(PROJECT_ID)).toBe('planes')
    expect(await service.specsRoot(project)).toBe(await realpath(join(path, 'planes')))
    expect(await service.resolveDir(project, 'planes/01-uno')).not.toBeNull()
    expect(await service.resolveDir(project, 'docs/specs/07-exportar-notas')).toBeNull()
    store.set({ projectPrefs: { [PROJECT_ID]: { specsDir: 'no-existe' } } })
    expect(await service.specsRoot(project)).toBeNull()
  })
})

describe('spec-service: lectura', () => {
  it('lee la spec de la carpeta SDD y cachea por fecha de los documentos', async () => {
    const { specs, projects, service, reads } = setup()
    const folder = projects.createFolder({
      projectId: PROJECT_ID,
      name: 'Notas',
      spec: { dir: 'docs/specs/07-exportar-notas' }
    })
    const view = await service.read(folder.id)
    expect(view).toMatchObject({ dir: 'docs/specs/07-exportar-notas', missing: false })
    expect(view.tasks.length).toBeGreaterThan(0)
    expect(reads).toHaveLength(3)
    expect(await service.read(folder.id)).toBe(view)
    expect(reads).toHaveLength(3)
    // Un cambio en tasks.md se vuelve a leer.
    writeFileSync(join(specs, '07-exportar-notas', 'tasks.md'), '- [x] **1. Única**\n')
    const changed = await service.read(folder.id)
    expect(changed.tasks).toEqual([expect.objectContaining({ n: '1', title: 'Única', done: true })])
    expect(reads).toHaveLength(6)
  })

  it('spec borrada → missing; documento de más de 1 MB → ausente', async () => {
    const { specs, projects, service } = setup()
    const folder = projects.createFolder({
      projectId: PROJECT_ID,
      name: 'Menú',
      spec: { dir: 'docs/specs/08-menu-contextual' }
    })
    writeFileSync(
      join(specs, '08-menu-contextual', 'tasks.md'),
      '- [ ] **1. Grande**\n' + 'x'.repeat(SPEC_FILE_MAX)
    )
    const view = await service.read(folder.id)
    expect(view.stages.find((s) => s.key === 'tasks')?.state).toBe('pending')
    expect(view.tasks).toEqual([])
    rmSync(join(specs, '08-menu-contextual'), { recursive: true })
    const gone = await service.read(folder.id)
    expect(gone).toMatchObject({ missing: true, tasks: [] })
    const normal = projects.createFolder({ projectId: PROJECT_ID, name: 'Normal' })
    expect((await rejection(service.read(normal.id))).code).toBe('NOT_FOUND')
  })
})

describe('spec-service: carpetas SDD', () => {
  it('candidates: subcarpetas en orden natural con título y si ya tienen carpeta', async () => {
    const { specs, projects, service } = setup()
    mkdirSync(join(specs, '100-ultima'))
    writeFileSync(join(specs, 'suelto.md'), '# No es una spec\n')
    projects.createFolder({
      projectId: PROJECT_ID,
      name: 'X',
      spec: { dir: 'docs/specs/08-menu-contextual' }
    })
    const list = await service.candidates(PROJECT_ID)
    expect(list.map((c) => c.dir)).toEqual([
      'docs/specs/07-exportar-notas',
      'docs/specs/08-menu-contextual',
      'docs/specs/09-offline-mode',
      'docs/specs/10-sin-tareas',
      'docs/specs/11-raros',
      'docs/specs/100-ultima'
    ])
    expect(list.filter((c) => c.hasFolder).map((c) => c.dir)).toEqual([
      'docs/specs/08-menu-contextual'
    ])
    // Sin requirements.md, el título sale del nombre de la carpeta.
    expect(list.find((c) => c.dir.endsWith('100-ultima'))?.title).toBe('Ultima')
    expect(await service.nextNumber(PROJECT_ID)).toEqual({
      next: '101',
      specsDir: 'docs/specs',
      place: 'project'
    })
    rmSync(specs, { recursive: true })
    expect(await service.candidates(PROJECT_ID)).toEqual([])
    expect(await service.nextNumber(PROJECT_ID)).toEqual({
      next: '01',
      specsDir: 'docs/specs',
      place: 'project'
    })
  })

  it('createFolder: nombre del título, idempotente y solo para specs que existen', async () => {
    const { store, service } = setup()
    const folder = await service.createFolder(PROJECT_ID, 'docs/specs/11-raros')
    expect(folder).toMatchObject({ name: 'Raros', spec: { dir: 'docs/specs/11-raros' } })
    expect(await service.createFolder(PROJECT_ID, 'docs/specs/11-raros')).toEqual(folder)
    expect(store.get().sessionFolders).toHaveLength(1)
    expect((await rejection(service.createFolder(PROJECT_ID, 'docs/specs/99-no'))).code).toBe(
      'NOT_FOUND'
    )
    await rejection(service.createFolder(PROJECT_ID, '../fuera'))
    expect(store.get().sessionFolders).toHaveLength(1)
  })

  it('relink: a otra spec, nunca a una ya enlazada; `null` la vuelve normal', async () => {
    const { service } = setup()
    const a = await service.createFolder(PROJECT_ID, 'docs/specs/07-exportar-notas')
    const b = await service.createFolder(PROJECT_ID, 'docs/specs/08-menu-contextual')
    const moved = await service.relink(a.id, 'docs/specs/09-offline-mode')
    expect(moved.spec).toEqual({ dir: 'docs/specs/09-offline-mode' })
    expect((await service.read(a.id)).dir).toBe('docs/specs/09-offline-mode')
    expect((await rejection(service.relink(a.id, 'docs/specs/08-menu-contextual'))).code).toBe(
      'INVALID_ARGS'
    )
    await rejection(service.relink(a.id, 'docs/specs/99-no'))
    const plain = await service.relink(b.id, null)
    expect(plain.spec).toBeUndefined()
    expect((await rejection(service.relink('no-existe', null))).code).toBe('NOT_FOUND')
  })
})

describe('spec-service: vigilancia', () => {
  it('sin carpetas SDD ni planificación no vigila nada', async () => {
    const { service, watchers } = setup()
    await service.refresh()
    expect(watchers).toEqual([])
  })

  it('una ráfaga de cambios en la spec → un solo `spec:changed`', async () => {
    const { specs, service, events, live } = setup()
    const folder = await service.createFolder(PROJECT_ID, 'docs/specs/07-exportar-notas')
    const dir = await realpath(join(specs, '07-exportar-notas'))
    expect(live().paths).toEqual([dir])
    expect(live().depth).toBe(0)
    for (let i = 0; i < 5; i++) live().fire('change', join(dir, 'tasks.md'))
    live().fire('add', join(dir, 'notas.txt'))
    live().fire('change', join(specs, '08-menu-contextual', 'tasks.md'))
    await wait(80)
    expect(events).toEqual([{ channel: 'spec:changed', payload: { folderId: folder.id } }])
    // Borrar la carpeta de la spec también avisa.
    live().fire('unlinkDir', dir)
    await wait(80)
    expect(events).toHaveLength(2)
  })

  it('solo pasan los `.md` y las carpetas', () => {
    const file = { isFile: () => true }
    expect(isIgnoredSpecPath('x/tasks.md', file)).toBe(false)
    expect(isIgnoredSpecPath('x/TASKS.MD', file)).toBe(false)
    expect(isIgnoredSpecPath('x/foto.png', file)).toBe(true)
    expect(isIgnoredSpecPath('x/v1.2', { isFile: () => false })).toBe(false)
    expect(isIgnoredSpecPath('x/v1.2')).toBe(false)
  })

  it('el proyecto activo manda: al cambiar, deja de vigilar sus specs', async () => {
    const { store, service, watchers } = setup()
    await service.createFolder(PROJECT_ID, 'docs/specs/07-exportar-notas')
    expect(watchers.filter((w) => !w.closed)).toHaveLength(1)
    store.set({ activeProjectId: null })
    await service.refresh()
    expect(watchers.filter((w) => !w.closed)).toEqual([])
  })

  it('con planificación viva, una spec nueva crea su carpeta SDD y mueve la sesión', async () => {
    const { specs, store, service, events, live, idle } = setup()
    await service.planStarted(PROJECT_ID, 'plan-1')
    const root = await realpath(specs)
    expect(live().paths).toEqual([root])
    // Las specs que ya estaban no cuentan.
    live().fire('addDir', join(root, '07-exportar-notas'))
    await idle()
    expect(store.get().sessionFolders).toEqual([])

    mkdirSync(join(specs, '12-nueva'))
    writeFileSync(
      join(specs, '12-nueva', 'requirements.md'),
      '# Fase 12 — Cosa nueva · Requisitos\n'
    )
    live().fire('addDir', join(root, '12-nueva'))
    await idle()
    const [folder] = store.get().sessionFolders
    expect(folder).toMatchObject({ name: 'Cosa nueva', spec: { dir: 'docs/specs/12-nueva' } })
    expect(store.get().sessionMeta['plan-1']?.folderId).toBe(folder?.id)
    expect(events).toEqual([
      {
        channel: 'spec:created',
        payload: { folder, sessionId: 'plan-1', undo: true, moved: true }
      }
    ])
    // Ahora vigila también la spec nueva.
    expect(live().paths).toContain(await realpath(join(specs, '12-nueva')))

    // Segunda spec de la misma sesión: otra carpeta, la sesión se queda en la primera.
    mkdirSync(join(specs, '13-otra'))
    live().fire('addDir', join(root, '13-otra'))
    await idle()
    expect(store.get().sessionFolders).toHaveLength(2)
    expect(store.get().sessionMeta['plan-1']?.folderId).toBe(folder?.id)
    expect(events[1]).toMatchObject({
      channel: 'spec:created',
      payload: { sessionId: 'plan-1', moved: false, folder: { name: 'Otra' } }
    })

    // Al terminar la planificación ya no se vigila la carpeta de specs.
    await service.planEnded('plan-1')
    expect(live().paths).not.toContain(root)
    mkdirSync(join(specs, '14-tarde'))
    await service.refresh()
    expect(store.get().sessionFolders).toHaveLength(2)
  })

  it('sin planificación viva una carpeta nueva no crea nada', async () => {
    const { specs, store, service, live, idle } = setup()
    await service.createFolder(PROJECT_ID, 'docs/specs/07-exportar-notas')
    mkdirSync(join(specs, '12-nueva'))
    live().fire('addDir', join(await realpath(specs), '12-nueva'))
    await idle()
    expect(store.get().sessionFolders).toHaveLength(1)
  })

  it('una spec que aparece justo antes de cerrar la planificación también cuenta', async () => {
    const { specs, store, service } = setup()
    await service.planStarted(PROJECT_ID, 'plan-1')
    mkdirSync(join(specs, '12-sin-evento'))
    await service.planEnded('plan-1')
    expect(store.get().sessionFolders.map((f) => f.spec?.dir)).toEqual(['docs/specs/12-sin-evento'])
  })

  it('sin carpeta de specs vigila la superior hasta que aparece', async () => {
    const { path, specs, store, service, live, idle } = setup()
    rmSync(specs, { recursive: true })
    await service.planStarted(PROJECT_ID, 'plan-1')
    const docs = await realpath(join(path, 'docs'))
    expect(live().paths).toEqual([docs])
    // Claude crea `docs/specs/01-primera` de una vez: solo llega el `addDir` de `specs`.
    mkdirSync(join(specs, '01-primera'), { recursive: true })
    live().fire('addDir', join(docs, 'specs'))
    await idle()
    expect([...live().paths].sort()).toEqual(
      [await realpath(specs), await realpath(join(specs, '01-primera'))].sort()
    )
    expect(store.get().sessionFolders.map((f) => f.spec?.dir)).toEqual(['docs/specs/01-primera'])
    expect(store.get().sessionMeta['plan-1']?.folderId).toBe(store.get().sessionFolders[0]?.id)
  })

  it('sin almacén las specs nuevas siguen yendo al proyecto aunque el ajuste diga OpenClod', async () => {
    const { service } = setup()
    expect(service.location(PROJECT_ID)).toBe('project')
  })

  it('dispose cierra la vigilancia y no avisa de cambios pendientes', async () => {
    const { specs, service, events, live, watchers } = setup()
    await service.createFolder(PROJECT_ID, 'docs/specs/07-exportar-notas')
    live().fire('change', join(await realpath(join(specs, '07-exportar-notas')), 'tasks.md'))
    service.dispose()
    await wait(60)
    expect(events).toEqual([])
    expect(watchers.every((w) => w.closed)).toBe(true)
  })
})

describe('spec-service: almacén de OpenClod', () => {
  it('la planificación crea la subcarpeta del almacén y adopta ahí la spec nueva', async () => {
    const { store, service, live, idle, events } = setup({ store: true })
    expect(service.location(PROJECT_ID)).toBe('app')
    await service.planStarted(PROJECT_ID, 'plan-1')
    const { specsDir, place, next } = await service.nextNumber(PROJECT_ID)
    expect(place).toBe('app')
    expect(next).toBe('01')
    const root = await realpath(specsDir)
    expect(live().paths).toEqual([root])
    mkdirSync(join(root, '01-nueva'))
    writeFileSync(join(root, '01-nueva', 'requirements.md'), '# Fase 1 — Cosa nueva · Requisitos\n')
    live().fire('addDir', join(root, '01-nueva'))
    await idle()
    const [folder] = store.get().sessionFolders
    expect(folder?.spec).toEqual({ dir: '01-nueva', store: 'app' })
    expect(events[0]).toMatchObject({ channel: 'spec:created', payload: { moved: true } })
    const view = await service.read(folder?.id as string)
    expect(view.missing).toBe(false)
    expect(view.absolute).toBe(join(root, '01-nueva'))
    expect(await service.fileRoot(folder?.id as string)).toBe(root)
    // Las candidatas incluyen las del almacén y las del proyecto.
    const list = await service.candidates(PROJECT_ID)
    expect(list[0]).toMatchObject({ dir: '01-nueva', store: 'app', hasFolder: true })
    expect(list.some((c) => c.dir.startsWith('docs/specs/') && c.store === undefined)).toBe(true)
  })

  it('con «En el proyecto» en el proyecto, planifica en su carpeta de specs', async () => {
    const { store, service } = setup({ store: true })
    store.set({ projectPrefs: { [PROJECT_ID]: { specsLocation: 'project' } } })
    expect(service.location(PROJECT_ID)).toBe('project')
    expect((await service.nextNumber(PROJECT_ID)).specsDir).toBe('docs/specs')
  })

  it('rechaza nombres de spec del almacén con varios segmentos o «..»', async () => {
    const { service } = setup({ store: true })
    await service.planStarted(PROJECT_ID, 'plan-1')
    await rejection(service.createFolder(PROJECT_ID, 'docs/specs/07-exportar-notas', 'app'))
    await rejection(service.createFolder(PROJECT_ID, '..', 'app'))
  })

  it('«Llevar a OpenClod» copia la spec, reenlaza la carpeta y deja el original', async () => {
    const { specs, service } = setup({ store: true })
    const folder = await service.createFolder(PROJECT_ID, 'docs/specs/07-exportar-notas')
    const before = await service.read(folder.id)
    const moved = await service.copyToStore(folder.id)
    expect(moved.spec).toEqual({ dir: '07-exportar-notas', store: 'app' })
    const after = await service.read(folder.id)
    expect(after.tasks).toEqual(before.tasks)
    expect(after.absolute).toBeDefined()
    expect(statSyncSafe(join(specs, '07-exportar-notas', 'tasks.md'))).toBe(true)
    // Otra carpeta de la misma spec del proyecto no puede pisar la copia.
    const again = await service.createFolder(PROJECT_ID, 'docs/specs/07-exportar-notas')
    expect((await rejection(service.copyToStore(again.id))).code).toBe('INVALID_ARGS')
  })
})

function statSyncSafe(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

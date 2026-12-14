import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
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
  type SpecFs
} from '../../src/main/services/spec-service'

const SPECS = join(__dirname, '../fixtures/specs')
const PROJECT_ID = '6f1c2b4e-8d3a-4f5b-9c7e-1a2b3c4d5e6f'
const quiet = { info: (): void => {}, warn: (): void => {}, error: (): void => {} }
const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** Proyecto temporal con las specs de los fixtures en `docs/specs`. */
function setup(): {
  root: string
  path: string
  specs: string
  store: ReturnType<typeof createAppStore>
  projects: ReturnType<typeof createProjectsService>
  service: ReturnType<typeof createSpecService>
  reads: string[]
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
  const service = createSpecService({ store, projects, fs, log: quiet })
  return { root, path, specs, store, projects, service, reads }
}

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
    expect(await service.nextNumber(PROJECT_ID)).toEqual({ next: '101', specsDir: 'docs/specs' })
    rmSync(specs, { recursive: true })
    expect(await service.candidates(PROJECT_ID)).toEqual([])
    expect(await service.nextNumber(PROJECT_ID)).toEqual({ next: '01', specsDir: 'docs/specs' })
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

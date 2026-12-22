import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Project } from '../../src/shared/types'
import { createAppStore } from '../../src/main/services/app-store'
import { MANIFEST, SpecStoreError, createSpecStore, slug } from '../../src/main/services/spec-store'

const quiet = { info: (): void => {}, warn: (): void => {}, error: (): void => {} }
const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function project(id: string, path: string, name = 'Mi Proyecto'): Project {
  return {
    id,
    path,
    name,
    addedAt: '2026-12-21T10:00:00.000Z',
    lastOpenedAt: '2026-12-21T10:00:00.000Z'
  }
}

const A = 'a1b2c3d4-0000-4000-8000-000000000001'
const B = 'b1b2c3d4-0000-4000-8000-000000000002'

function setup(): {
  base: string
  defaultRoot: string
  store: ReturnType<typeof createAppStore>
  specStore: ReturnType<typeof createSpecStore>
  trashed: string[]
  proj: Project
} {
  const base = mkdtempSync(join(tmpdir(), 'openclod-store-'))
  dirs.push(base)
  const defaultRoot = join(base, 'userdata', 'specs')
  const projPath = join(base, 'repo')
  mkdirSync(projPath, { recursive: true })
  const store = createAppStore(join(base, 'state.json'), quiet)
  const proj = project(A, projPath)
  store.set({ projects: [proj] })
  const trashed: string[] = []
  const specStore = createSpecStore({
    store,
    defaultRoot,
    claudeDir: () => join(base, 'claude'),
    trash: async (path) => {
      trashed.push(path)
      rmSync(path, { recursive: true, force: true })
    },
    log: quiet
  })
  return { base, defaultRoot, store, specStore, trashed, proj }
}

async function rejection(promise: Promise<unknown>): Promise<SpecStoreError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e
  )
  expect(error).toBeInstanceOf(SpecStoreError)
  return error as SpecStoreError
}

describe('spec-store: subcarpeta del proyecto', () => {
  it('slug: minúsculas, sin acentos y con guiones', () => {
    expect(slug('Mi Proyecto Ñandú!')).toBe('mi-proyecto-nandu')
    expect(slug('***')).toBe('proyecto')
  })

  it('sin crear no hay subcarpeta; al crearla lleva manifiesto y nombre fijo', async () => {
    const { specStore, store, proj, defaultRoot } = setup()
    expect(await specStore.projectDir(proj, false)).toBeNull()
    const dir = await specStore.projectDir(proj, true)
    expect(dir).toBe(join(defaultRoot, 'mi-proyecto-a1b2'))
    const manifest = JSON.parse(readFileSync(join(dir as string, MANIFEST), 'utf8'))
    expect(manifest).toMatchObject({ projectId: A, path: proj.path })
    expect(store.get().projectPrefs[A]?.specsStore).toBe('mi-proyecto-a1b2')
    // Renombrar el proyecto no cambia la subcarpeta.
    const renamed = { ...proj, name: 'Otro nombre' }
    expect(await specStore.projectDir(renamed, true)).toBe(dir)
  })

  it('al reimportar la misma carpeta (id nuevo) recupera su subcarpeta', async () => {
    const { specStore, store, proj } = setup()
    const dir = await specStore.projectDir(proj, true)
    mkdirSync(join(dir as string, '01-algo'))
    // Se quita y se vuelve a importar: id nuevo, misma ruta.
    const again = project(B, proj.path)
    store.set({ projects: [again], projectPrefs: {} })
    expect(await specStore.orphans()).toEqual([])
    expect(await specStore.projectDir(again, false)).toBe(dir)
    expect(store.get().projectPrefs[B]?.specsStore).toBe('mi-proyecto-a1b2')
  })
})

describe('spec-store: proyectos quitados', () => {
  it('lista y limpia solo las subcarpetas de proyectos quitados', async () => {
    const { specStore, store, proj, defaultRoot, trashed } = setup()
    const dir = await specStore.projectDir(proj, true)
    mkdirSync(join(dir as string, '01-algo'))
    writeFileSync(join(dir as string, '01-algo', 'requirements.md'), 'hola')
    // Una carpeta sin manifiesto no es de OpenClod: nunca se toca.
    mkdirSync(join(defaultRoot, 'ajena'))
    store.set({ projects: [], projectPrefs: {} })
    const orphans = await specStore.orphans()
    expect(orphans).toHaveLength(1)
    expect(orphans[0]).toMatchObject({
      name: 'mi-proyecto-a1b2',
      projectName: 'Mi Proyecto',
      specs: 1
    })
    expect(orphans[0]?.bytes).toBeGreaterThan(4)
    expect((await rejection(specStore.trash(['ajena']))).code).toBe('NOT_FOUND')
    await specStore.trash(['mi-proyecto-a1b2'])
    expect(trashed).toEqual([dir])
    expect(existsSync(join(defaultRoot, 'ajena'))).toBe(true)
  })

  it('una subcarpeta de un proyecto que sigue en OpenClod no es huérfana', async () => {
    const { specStore, proj } = setup()
    await specStore.projectDir(proj, true)
    expect(await specStore.orphans()).toEqual([])
    expect((await rejection(specStore.trash(['mi-proyecto-a1b2']))).code).toBe('NOT_FOUND')
  })
})

describe('spec-store: raíz', () => {
  it('rechaza raíces que no existen, dentro de un proyecto o de Claude Code', async () => {
    const { specStore, base, proj } = setup()
    expect((await rejection(specStore.setRoot(join(base, 'no-existe'), false))).code).toBe(
      'INVALID_ARGS'
    )
    mkdirSync(join(proj.path, 'specs'))
    await rejection(specStore.setRoot(join(proj.path, 'specs'), false))
    mkdirSync(join(base, 'claude', 'x'), { recursive: true })
    await rejection(specStore.setRoot(join(base, 'claude', 'x'), false))
  })

  it('cambia la raíz moviendo las specs y salta las que ya existen en el destino', async () => {
    const { specStore, store, proj, base, defaultRoot } = setup()
    const other = project(B, join(base, 'otro'), 'Otro')
    store.set({ projects: [proj, other] })
    await specStore.projectDir(proj, true)
    await specStore.projectDir(other, true)
    const next = join(base, 'nueva')
    mkdirSync(join(next, 'otro-b1b2'), { recursive: true })
    expect(await specStore.hasSpecs()).toBe(true)
    const { skipped } = await specStore.setRoot(next, true)
    expect(skipped).toEqual(['otro-b1b2'])
    expect(specStore.root()).toBe(next)
    expect(existsSync(join(next, 'mi-proyecto-a1b2', MANIFEST))).toBe(true)
    expect(existsSync(join(defaultRoot, 'mi-proyecto-a1b2'))).toBe(false)
    expect(existsSync(join(defaultRoot, 'otro-b1b2'))).toBe(true)
    expect(await specStore.projectDir(proj, false)).toBe(join(next, 'mi-proyecto-a1b2'))
  })

  it('sin mover, la raíz nueva empieza vacía y la anterior se conserva', async () => {
    const { specStore, proj, base, defaultRoot } = setup()
    await specStore.projectDir(proj, true)
    const next = join(base, 'vacia')
    mkdirSync(next)
    await specStore.setRoot(next, false)
    expect(await specStore.projectDir(proj, false)).toBeNull()
    expect(existsSync(join(defaultRoot, 'mi-proyecto-a1b2'))).toBe(true)
    // Volver a la de por defecto.
    await specStore.setRoot(null, false)
    expect((await specStore.info()).isDefault).toBe(true)
    expect(await specStore.projectDir(proj, false)).toBe(join(defaultRoot, 'mi-proyecto-a1b2'))
  })
})

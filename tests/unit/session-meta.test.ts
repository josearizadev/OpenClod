import type Database from 'better-sqlite3'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createAppStore } from '../../src/main/services/app-store'
import { clearIndex, openIndex } from '../../src/main/services/index-schema'
import { runPass } from '../../src/main/services/indexer'
import { createProjectsService } from '../../src/main/services/projects'
import { invokeContract } from '../../src/shared/ipc-contract'

const FIXTURES = join(__dirname, '../fixtures/claude')
const ORIGIN = 'a55accdd-171f-4711-936e-b51294a4b423'
const CONTINUATION = '9c81d504-7ee7-4a60-a274-500078e29ce3'
const NUBE_RECENT = '07319c10-f4d8-43f5-b876-ec4c89ae65d4'

const quiet = { info: (): void => {}, warn: (): void => {}, error: (): void => {} }
const dirs: string[] = []
const connections: Database.Database[] = []

afterEach(() => {
  for (const db of connections.splice(0)) db.close()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

async function setup(): Promise<{
  root: string
  claudeDir: string
  db: Database.Database
  store: ReturnType<typeof createAppStore>
  service: ReturnType<typeof createProjectsService>
  nube: string
}> {
  const root = mkdtempSync(join(tmpdir(), 'bitacora-meta-'))
  dirs.push(root)
  const claudeDir = join(root, 'claude')
  cpSync(FIXTURES, claudeDir, { recursive: true })
  const opened = openIndex(join(root, 'bitacora.db'), quiet)
  if (!opened.ok) throw new Error(opened.error)
  connections.push(opened.db)
  await runPass(opened.db, claudeDir, quiet)
  const store = createAppStore(join(root, 'state.json'), quiet)
  const project = {
    id: '6f1c2b4e-8d3a-4f5b-9c7e-1a2b3c4d5e6f',
    path: 'Z:\\web\\Nube',
    name: 'Nube',
    addedAt: '2026-10-14T10:00:00.000Z',
    lastOpenedAt: '2026-10-14T10:00:00.000Z'
  }
  store.set({ projects: [project], activeProjectId: project.id })
  const service = createProjectsService({
    store,
    reader: opened.db,
    claudeDir: () => claudeDir,
    now: () => new Date('2026-10-14T12:00:00.000Z')
  })
  return { root, claudeDir, db: opened.db, store, service, nube: project.id }
}

describe('datos propios de las sesiones', () => {
  it('renombrar guarda por conversación y se ve en lista y ficha con `titleSource: app`', async () => {
    const { store, service, nube } = await setup()
    const item = service.update({ sessionId: CONTINUATION, title: '  Mi conversación  ' })
    expect(item).toMatchObject({ sessionId: CONTINUATION, title: 'Mi conversación' })
    // La clave es el `conversationId`: el de la sesión de origen.
    expect(store.get().sessionMeta).toEqual({
      [ORIGIN]: { title: 'Mi conversación', updatedAt: '2026-10-14T12:00:00.000Z' }
    })
    expect(service.sessions(nube).find((s) => s.sessionId === CONTINUATION)?.title).toBe(
      'Mi conversación'
    )
    expect(service.session(CONTINUATION)).toMatchObject({
      title: 'Mi conversación',
      titleSource: 'app'
    })
    // Renombrar desde la sesión de origen toca la misma entrada.
    service.update({ sessionId: ORIGIN, title: 'Otro' })
    expect(Object.keys(store.get().sessionMeta)).toEqual([ORIGIN])
    expect(service.session(CONTINUATION)?.title).toBe('Otro')
  })

  it('cambiar otros datos no quita el papel SDD de la sesión', async () => {
    const { store, service } = await setup()
    const sdd = { role: 'task' as const, n: '2', title: 'Lector' }
    store.set({ sessionMeta: { [ORIGIN]: { sdd, updatedAt: '2026-10-14T11:00:00.000Z' } } })
    service.update({ sessionId: CONTINUATION, title: 'Tarea 2' })
    service.update({ sessionId: CONTINUATION, title: null, favorite: true })
    expect(store.get().sessionMeta[ORIGIN]).toEqual({
      favorite: true,
      sdd,
      updatedAt: '2026-10-14T12:00:00.000Z'
    })
  })

  it('título vacío, solo espacios o null vuelve al calculado', async () => {
    const { store, service } = await setup()
    const original = service.session(NUBE_RECENT)
    for (const title of ['', '   ', null]) {
      service.update({ sessionId: NUBE_RECENT, title: 'Provisional' })
      service.update({ sessionId: NUBE_RECENT, title })
      expect(service.session(NUBE_RECENT)).toMatchObject({
        title: original?.title,
        titleSource: original?.titleSource
      })
      expect(store.get().sessionMeta).toEqual({})
    }
  })

  it('favorita y oculta en lista y ficha; la entrada vacía se borra', async () => {
    const { store, service, nube } = await setup()
    expect(service.sessions(nube).every((s) => !s.favorite && !s.hidden)).toBe(true)
    service.update({ sessionId: NUBE_RECENT, favorite: true })
    service.update({ sessionId: CONTINUATION, hidden: true })
    const list = service.sessions(nube)
    expect(list.find((s) => s.sessionId === NUBE_RECENT)).toMatchObject({
      favorite: true,
      hidden: false
    })
    // Las ocultas siguen en `sessions:list`: el renderer decide si las enseña.
    expect(list.find((s) => s.sessionId === CONTINUATION)).toMatchObject({ hidden: true })
    expect(service.session(NUBE_RECENT)).toMatchObject({ favorite: true })

    service.update({ sessionId: NUBE_RECENT, title: 'X' })
    service.update({ sessionId: NUBE_RECENT, favorite: false })
    expect(store.get().sessionMeta[NUBE_RECENT]).toMatchObject({ title: 'X' })
    expect(store.get().sessionMeta[NUBE_RECENT]?.favorite).toBeUndefined()
    service.update({ sessionId: NUBE_RECENT, title: null })
    service.update({ sessionId: CONTINUATION, hidden: false })
    expect(store.get().sessionMeta).toEqual({})
  })

  it('etiquetas: normalizadas, en lista y ficha; `[]` las borra y sin cambio se conservan', async () => {
    const { store, service, nube } = await setup()
    const item = service.update({
      sessionId: NUBE_RECENT,
      tags: ['  Backend ', 'backend', 'Autenticación']
    })
    expect(item?.tags).toEqual(['Backend', 'Autenticación'])
    expect(store.get().sessionMeta[NUBE_RECENT]).toEqual({
      tags: ['Backend', 'Autenticación'],
      updatedAt: '2026-10-14T12:00:00.000Z'
    })
    expect(service.sessions(nube).find((s) => s.sessionId === NUBE_RECENT)?.tags).toEqual([
      'Backend',
      'Autenticación'
    ])
    expect(service.session(NUBE_RECENT)?.tags).toEqual(['Backend', 'Autenticación'])
    // Otro cambio no las toca.
    service.update({ sessionId: NUBE_RECENT, favorite: true })
    expect(store.get().sessionMeta[NUBE_RECENT]?.tags).toEqual(['Backend', 'Autenticación'])
    service.update({ sessionId: NUBE_RECENT, favorite: false })
    service.update({ sessionId: NUBE_RECENT, tags: [] })
    expect(store.get().sessionMeta).toEqual({})
    expect(service.sessions(nube).find((s) => s.sessionId === NUBE_RECENT)?.tags).toBeUndefined()
  })

  it('`sessions:update` valida las etiquetas', () => {
    const input = invokeContract['sessions:update'].input
    expect(input.safeParse({ sessionId: 'x', tags: ['a'] }).success).toBe(true)
    expect(input.safeParse({ sessionId: 'x', tags: ['a'.repeat(31)] }).success).toBe(false)
    expect(input.safeParse({ sessionId: 'x', tags: Array(11).fill('a') }).success).toBe(false)
    expect(input.safeParse({ sessionId: 'x', tags: [' '] }).success).toBe(false)
  })

  it('sesión desconocida → null sin tocar `state.json`', async () => {
    const { root, service } = await setup()
    const before = readFileSync(join(root, 'state.json'), 'utf8')
    expect(service.update({ sessionId: 'no-existe', favorite: true })).toBeNull()
    expect(readFileSync(join(root, 'state.json'), 'utf8')).toBe(before)
  })

  it('sobrevive a «Reconstruir índice» y cuenta las huérfanas en Diagnóstico', async () => {
    const { claudeDir, db, store, service } = await setup()
    service.update({ sessionId: NUBE_RECENT, title: 'Guardada', favorite: true })
    service.update({ sessionId: CONTINUATION, hidden: true })
    store.set({
      sessionMeta: {
        ...store.get().sessionMeta,
        'de-otra-carpeta': { title: 'Vieja', updatedAt: '2026-01-01T00:00:00.000Z' }
      }
    })
    expect(service.metaStats()).toEqual({ entries: 3, orphaned: 1, favorites: 1, hidden: 1 })

    clearIndex(db)
    await runPass(db, claudeDir, quiet)
    expect(service.session(NUBE_RECENT)).toMatchObject({ title: 'Guardada', favorite: true })
    expect(service.session(CONTINUATION)).toMatchObject({ hidden: true })
    expect(store.get().sessionMeta['de-otra-carpeta']).toBeDefined()
  })

  it('sin índice: update → null y metaStats cuenta todo como huérfano', async () => {
    const root = mkdtempSync(join(tmpdir(), 'bitacora-meta-'))
    dirs.push(root)
    const store = createAppStore(join(root, 'state.json'), quiet)
    store.set({ sessionMeta: { a: { hidden: true, updatedAt: 'x' } } })
    const service = createProjectsService({ store, reader: null, claudeDir: () => root })
    expect(service.update({ sessionId: 'a', title: 'x' })).toBeNull()
    expect(service.metaStats()).toEqual({ entries: 1, orphaned: 1, favorites: 0, hidden: 1 })
  })
})

describe('sessions:update (zod)', () => {
  const input = invokeContract['sessions:update'].input

  it.each([
    ['solo el id', { sessionId: 'x' }],
    ['un campo desconocido', { sessionId: 'x', notes: 'a' }],
    ['un título de más de 200', { sessionId: 'x', title: 'a'.repeat(201) }],
    ['una favorita no booleana', { sessionId: 'x', favorite: 'sí' }]
  ])('rechaza %s', (_, patch) => {
    expect(input.safeParse(patch).success).toBe(false)
  })

  it('acepta título null (volver al calculado) y cada campo suelto', () => {
    expect(input.safeParse({ sessionId: 'x', title: null }).success).toBe(true)
    expect(input.safeParse({ sessionId: 'x', hidden: false }).success).toBe(true)
  })

  it('`forget` borra los datos propios de conversaciones eliminadas y deja el resto', async () => {
    const { store, service } = await setup()
    service.update({ sessionId: CONTINUATION, favorite: true })
    service.update({ sessionId: NUBE_RECENT, hidden: true })
    service.forget([ORIGIN, 'otra'])
    expect(Object.keys(store.get().sessionMeta)).toEqual([NUBE_RECENT])
  })
})

describe('aspecto y carpetas de las sesiones', () => {
  it('icono y color se guardan por conversación y se ven en lista y ficha; null los quita', async () => {
    const { store, service, nube } = await setup()
    const item = service.update({ sessionId: CONTINUATION, icon: 'rocket', color: 'teal' })
    expect(item).toMatchObject({ icon: 'rocket', color: 'teal' })
    expect(store.get().sessionMeta[ORIGIN]).toMatchObject({ icon: 'rocket', color: 'teal' })
    expect(service.sessions(nube).find((s) => s.sessionId === CONTINUATION)).toMatchObject({
      icon: 'rocket',
      color: 'teal'
    })
    expect(service.session(CONTINUATION)).toMatchObject({ icon: 'rocket' })
    service.update({ sessionId: CONTINUATION, icon: null })
    expect(service.session(CONTINUATION)?.icon).toBeUndefined()
    service.update({ sessionId: CONTINUATION, color: null })
    // Sin datos, la entrada no se guarda.
    expect(store.get().sessionMeta).toEqual({})
  })

  it('crear, editar y listar carpetas por proyecto', async () => {
    const { store, service, nube } = await setup()
    const folder = service.createFolder({ projectId: nube, name: '  Migración auth  ' })
    expect(folder).toMatchObject({ projectId: nube, name: 'Migración auth', context: '' })
    expect(service.folders(nube)).toEqual([folder])
    expect(service.folders('00000000-0000-4000-8000-000000000000')).toEqual([])
    const edited = service.updateFolder({
      id: folder.id,
      icon: 'shield',
      color: 'red',
      context: '# Tarea',
      collapsed: true
    })
    expect(edited).toMatchObject({
      icon: 'shield',
      color: 'red',
      context: '# Tarea',
      collapsed: true
    })
    const cleared = service.updateFolder({ id: folder.id, icon: null, collapsed: false })
    expect(cleared.icon).toBeUndefined()
    expect(cleared.collapsed).toBeUndefined()
    expect(store.get().sessionFolders).toHaveLength(1)
    expect(() => service.updateFolder({ id: folder.id, name: '   ' })).toThrow()
    expect(() =>
      service.createFolder({ projectId: '00000000-0000-4000-8000-000000000000', name: 'X' })
    ).toThrow()
  })

  it('meter y sacar sesiones; la carpeta solo vale en su proyecto', async () => {
    const { store, service, nube } = await setup()
    const folder = service.createFolder({ projectId: nube, name: 'Tarea' })
    service.update({ sessionId: CONTINUATION, folderId: folder.id })
    expect(service.sessions(nube).find((s) => s.sessionId === CONTINUATION)?.folderId).toBe(
      folder.id
    )
    expect(() =>
      service.update({ sessionId: NUBE_RECENT, folderId: '00000000-0000-4000-8000-000000000000' })
    ).toThrow()
    // Una carpeta de otro proyecto no se aplica en la lista.
    store.set({
      sessionFolders: store
        .get()
        .sessionFolders.map((f) => ({ ...f, projectId: '00000000-0000-4000-8000-000000000000' }))
    })
    expect(service.sessions(nube).find((s) => s.sessionId === CONTINUATION)?.folderId).toBe(
      undefined
    )
    service.update({ sessionId: CONTINUATION, folderId: null })
    expect(store.get().sessionMeta).toEqual({})
  })

  it('eliminar la carpeta deja sus sesiones sin carpeta y conserva lo demás', async () => {
    const { store, service, nube } = await setup()
    const folder = service.createFolder({ projectId: nube, name: 'Tarea' })
    service.update({ sessionId: CONTINUATION, folderId: folder.id, favorite: true })
    service.update({ sessionId: NUBE_RECENT, folderId: folder.id })
    service.removeFolder(folder.id)
    expect(store.get().sessionFolders).toEqual([])
    expect(store.get().sessionMeta[ORIGIN]).toMatchObject({ favorite: true })
    expect(store.get().sessionMeta[ORIGIN]?.folderId).toBeUndefined()
    expect(store.get().sessionMeta[NUBE_RECENT]).toBeUndefined()
  })

  it('assignFolder (sesión nueva) y clearFolders (mover a otro proyecto)', async () => {
    const { store, service, nube } = await setup()
    const folder = service.createFolder({ projectId: nube, name: 'Tarea' })
    service.assignFolder('sesion-nueva', folder.id)
    service.assignFolder('otra', '00000000-0000-4000-8000-000000000000')
    expect(store.get().sessionMeta['sesion-nueva']?.folderId).toBe(folder.id)
    expect(store.get().sessionMeta['otra']).toBeUndefined()
    expect(service.conversationsOf([CONTINUATION, 'no-existe'])).toEqual([ORIGIN])
    service.update({ sessionId: CONTINUATION, folderId: folder.id, icon: 'bot' })
    service.clearFolders([ORIGIN, 'sesion-nueva'])
    expect(store.get().sessionMeta[ORIGIN]).toMatchObject({ icon: 'bot' })
    expect(store.get().sessionMeta[ORIGIN]?.folderId).toBeUndefined()
    expect(store.get().sessionMeta['sesion-nueva']).toBeUndefined()
  })

  it('el estado llega a la lista y a la ficha y se conserva al entrar y salir de una carpeta', async () => {
    const { store, service, nube } = await setup()
    const statusId = '3c0f6a1e-2b4d-4e8f-9a1b-2c3d4e5f6a7b'
    store.set({ sessionMeta: { [ORIGIN]: { statusId, updatedAt: '2026-10-14T11:00:00.000Z' } } })
    expect(service.sessions(nube).find((s) => s.sessionId === CONTINUATION)?.statusId).toBe(
      statusId
    )
    expect(service.session(CONTINUATION)?.statusId).toBe(statusId)
    const folder = service.createFolder({ projectId: nube, name: 'Tarea' })
    expect(service.update({ sessionId: CONTINUATION, folderId: folder.id })?.statusId).toBe(
      statusId
    )
    service.update({ sessionId: CONTINUATION, folderId: null })
    // Solo con el estado, la entrada no se borra.
    expect(store.get().sessionMeta[ORIGIN]).toEqual({
      statusId,
      updatedAt: '2026-10-14T12:00:00.000Z'
    })
    expect(service.sessions(nube).find((s) => s.sessionId === NUBE_RECENT)?.statusId).toBe(
      undefined
    )
  })

  it('validación zod de sessions:update y folders:*', () => {
    const update = invokeContract['sessions:update'].input
    expect(update.safeParse({ sessionId: 'x', icon: 'rocket' }).success).toBe(true)
    expect(update.safeParse({ sessionId: 'x', icon: 'nope' }).success).toBe(false)
    expect(update.safeParse({ sessionId: 'x', folderId: 'no-uuid' }).success).toBe(false)
    expect(update.safeParse({ sessionId: 'x', folderId: null }).success).toBe(true)
    const create = invokeContract['folders:create'].input
    expect(
      create.safeParse({ projectId: '6f1c2b4e-8d3a-4f5b-9c7e-1a2b3c4d5e6f', name: ' ' }).success
    ).toBe(false)
    expect(
      create.safeParse({
        projectId: '6f1c2b4e-8d3a-4f5b-9c7e-1a2b3c4d5e6f',
        name: 'A',
        context: 'x'.repeat(20_001)
      }).success
    ).toBe(false)
    const folderUpdate = invokeContract['folders:update'].input
    const id = '6f1c2b4e-8d3a-4f5b-9c7e-1a2b3c4d5e6f'
    expect(folderUpdate.safeParse({ id, tags: ['a', 'b'], archived: true }).success).toBe(true)
    expect(folderUpdate.safeParse({ id, archived: 'sí' }).success).toBe(false)
    expect(folderUpdate.safeParse({ id, favorite: true }).success).toBe(true)
    expect(folderUpdate.safeParse({ id, favorite: 1 }).success).toBe(false)
    expect(folderUpdate.safeParse({ id, tags: ['x'.repeat(31)] }).success).toBe(false)
    expect(folderUpdate.safeParse({ id, tags: ['  '] }).success).toBe(false)
    expect(
      folderUpdate.safeParse({ id, tags: Array.from({ length: 11 }, (_, i) => `t${i}`) }).success
    ).toBe(false)
    expect(create.safeParse({ projectId: id, name: 'A', tags: ['ok'] }).success).toBe(true)
    expect(create.safeParse({ projectId: id, name: 'A', archived: true }).success).toBe(false)
  })
})

describe('carpetas archivadas y etiquetas', () => {
  it('crear y editar con etiquetas normalizadas; vacías borran la clave', async () => {
    const { service, nube } = await setup()
    const folder = service.createFolder({
      projectId: nube,
      name: 'Tarea',
      tags: [' Backend ', 'backend', 'Migración  urgente', 'migracion urgente']
    })
    expect(folder.tags).toEqual(['Backend', 'Migración urgente'])
    const plain = service.createFolder({ projectId: nube, name: 'Otra', tags: ['  '] })
    expect('tags' in plain).toBe(false)
    expect(service.updateFolder({ id: folder.id, tags: ['UI', 'ui'] }).tags).toEqual(['UI'])
    // Sin `tags` no se tocan.
    expect(service.updateFolder({ id: folder.id, name: 'Tarea 2' }).tags).toEqual(['UI'])
    expect('tags' in service.updateFolder({ id: folder.id, tags: [] })).toBe(false)
  })

  it('archivar marca solo la carpeta y no toca los datos de sus sesiones', async () => {
    const { store, service, nube } = await setup()
    const folder = service.createFolder({ projectId: nube, name: 'Tarea' })
    service.update({ sessionId: CONTINUATION, folderId: folder.id, hidden: true })
    service.update({ sessionId: NUBE_RECENT, folderId: folder.id })
    const meta = store.get().sessionMeta
    expect(service.updateFolder({ id: folder.id, archived: true }).archived).toBe(true)
    expect(store.get().sessionMeta).toEqual(meta)
    // Las sesiones siguen en la carpeta (la lista la coloca en «Archivadas»).
    expect(service.sessions(nube).find((s) => s.sessionId === NUBE_RECENT)?.folderId).toBe(
      folder.id
    )
    expect(service.session(NUBE_RECENT)?.folderId).toBe(folder.id)
    const back = service.updateFolder({ id: folder.id, archived: false })
    expect('archived' in back).toBe(false)
    expect(store.get().sessionMeta).toEqual(meta)
  })

  it('favorita se pone y se quita sin tocar sus sesiones', async () => {
    const { store, service, nube } = await setup()
    const folder = service.createFolder({ projectId: nube, name: 'Tarea' })
    service.update({ sessionId: NUBE_RECENT, folderId: folder.id })
    const meta = store.get().sessionMeta
    expect(service.updateFolder({ id: folder.id, favorite: true }).favorite).toBe(true)
    expect(store.get().sessionFolders.find((f) => f.id === folder.id)?.favorite).toBe(true)
    expect(store.get().sessionMeta).toEqual(meta)
    const back = service.updateFolder({ id: folder.id, favorite: false })
    expect('favorite' in back).toBe(false)
  })

  it('una carpeta archivada no admite sesiones nuevas ni movidas', async () => {
    const { store, service, nube } = await setup()
    const folder = service.createFolder({ projectId: nube, name: 'Tarea' })
    service.updateFolder({ id: folder.id, archived: true })
    expect(() => service.update({ sessionId: CONTINUATION, folderId: folder.id })).toThrow(
      expect.objectContaining({ code: 'PROTECTED' })
    )
    expect(() =>
      service.update({ sessionId: CONTINUATION, folderId: '00000000-0000-4000-8000-000000000000' })
    ).toThrow(expect.objectContaining({ code: 'NOT_FOUND' }))
    // Sacarla de la carpeta sí se puede.
    expect(service.update({ sessionId: CONTINUATION, folderId: null })).not.toBeNull()
    service.assignFolder('sesion-nueva', folder.id)
    expect(store.get().sessionMeta['sesion-nueva']).toBeUndefined()
  })

  it('un state.json sin los campos nuevos carga igual', async () => {
    const { root } = await setup()
    const path = join(root, 'v19.json')
    const folder = {
      id: '11111111-1111-4111-8111-111111111111',
      projectId: '6f1c2b4e-8d3a-4f5b-9c7e-1a2b3c4d5e6f',
      name: 'Antigua',
      context: '',
      createdAt: '2026-10-14T10:00:00.000Z',
      collapsed: true
    }
    writeFileSync(path, JSON.stringify({ sessionFolders: [folder] }))
    const store = createAppStore(path, quiet)
    expect(store.get().sessionFolders).toEqual([folder])
  })
})

describe('carpetas SDD y papel SDD de las sesiones', () => {
  it('crear con spec, enlazar a otra y convertir en carpeta normal', async () => {
    const { store, service, nube } = await setup()
    const folder = service.createFolder({
      projectId: nube,
      name: 'Modo SDD',
      spec: { dir: 'docs/specs/33-modo-sdd' }
    })
    expect(folder.spec).toEqual({ dir: 'docs/specs/33-modo-sdd' })
    expect(service.folders(nube)[0]?.spec).toEqual({ dir: 'docs/specs/33-modo-sdd' })
    const relinked = service.updateFolder({ id: folder.id, spec: { dir: 'docs/specs/34-otra' } })
    expect(relinked.spec).toEqual({ dir: 'docs/specs/34-otra' })
    const plain = service.updateFolder({ id: folder.id, spec: null })
    expect(plain.spec).toBeUndefined()
    expect('spec' in (store.get().sessionFolders[0] ?? {})).toBe(false)
    // Lo demás de la carpeta no cambia.
    expect(plain).toMatchObject({ name: 'Modo SDD', context: '' })
  })

  it('rechaza rutas de spec con «..», absolutas o con barra invertida', async () => {
    const { store, service, nube } = await setup()
    for (const dir of ['../fuera', 'docs/../..', 'C:/x', '/abs', 'docs\\specs', '']) {
      expect(() => service.createFolder({ projectId: nube, name: 'X', spec: { dir } })).toThrow()
    }
    expect(store.get().sessionFolders).toEqual([])
    const folder = service.createFolder({ projectId: nube, name: 'X' })
    expect(() => service.updateFolder({ id: folder.id, spec: { dir: 'a/../b' } })).toThrow()
    expect(store.get().sessionFolders[0]?.spec).toBeUndefined()
  })

  it('setSdd guarda el papel, se ve en lista y ficha y `null` lo quita', async () => {
    const { store, service, nube } = await setup()
    service.setSdd(ORIGIN, { role: 'plan' })
    expect(store.get().sessionMeta[ORIGIN]).toEqual({
      sdd: { role: 'plan' },
      updatedAt: '2026-10-14T12:00:00.000Z'
    })
    expect(service.sessions(nube).find((s) => s.sessionId === CONTINUATION)?.sdd).toEqual({
      role: 'plan'
    })
    expect(service.session(CONTINUATION)?.sdd).toEqual({ role: 'plan' })
    const task = { role: 'task' as const, n: '2.3', title: 'Lector' }
    service.setSdd(ORIGIN, task)
    expect(service.session(ORIGIN)?.sdd).toEqual(task)
    service.setSdd(ORIGIN, null)
    expect(store.get().sessionMeta).toEqual({})
    // Quitar un papel que no hay no escribe nada.
    service.setSdd('sin-datos', null)
    expect(store.get().sessionMeta).toEqual({})
  })

  it('sessions:update puede quitar `sdd` (deshacer) sin tocar lo demás', async () => {
    const { store, service } = await setup()
    const folder = service.createFolder({
      projectId: '6f1c2b4e-8d3a-4f5b-9c7e-1a2b3c4d5e6f',
      name: 'Spec',
      spec: { dir: 'docs/specs/01-x' }
    })
    service.setSdd(ORIGIN, { role: 'plan' })
    service.update({ sessionId: CONTINUATION, folderId: folder.id, favorite: true })
    const item = service.update({ sessionId: CONTINUATION, folderId: null, sdd: null })
    expect(item?.sdd).toBeUndefined()
    expect(store.get().sessionMeta[ORIGIN]).toEqual({
      favorite: true,
      updatedAt: '2026-10-14T12:00:00.000Z'
    })
    const update = invokeContract['sessions:update'].input
    expect(update.safeParse({ sessionId: 'x', sdd: null }).success).toBe(true)
    // Desde la interfaz solo se quita: el papel lo pone el chat.
    expect(update.safeParse({ sessionId: 'x', sdd: { role: 'plan' } }).success).toBe(false)
  })
})

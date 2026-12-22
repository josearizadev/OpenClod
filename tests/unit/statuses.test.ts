import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createAppStore, type AppStore } from '../../src/main/services/app-store'
import { ProjectError } from '../../src/main/services/projects'
import { createStatusesService, type StatusesService } from '../../src/main/services/statuses'
import { invokeContract } from '../../src/shared/ipc-contract'
import {
  ProjectStatusesSchema,
  STATUS_MAX,
  StatusSchema,
  exampleStatuses,
  type Status
} from '../../src/shared/statuses'
import { StateSchema, DEFAULT_STATE, type SessionFolder } from '../../src/shared/types'
import { translate } from '../../src/shared/i18n'

const quiet = { info: (): void => {}, warn: (): void => {}, error: (): void => {} }

function status(name: string): Status {
  return { id: randomUUID(), name, color: 'blue', icon: 'wrench' }
}

describe('ProjectStatusesSchema', () => {
  it('admite hasta 10 estados y rechaza 11', () => {
    const items = Array.from({ length: STATUS_MAX + 1 }, (_, i) => status(`Estado ${i}`))
    expect(
      ProjectStatusesSchema.safeParse({ enabled: true, items: items.slice(0, 10) }).success
    ).toBe(true)
    expect(ProjectStatusesSchema.safeParse({ enabled: true, items }).success).toBe(false)
  })

  it('rechaza nombres repetidos sin distinguir mayúsculas', () => {
    const result = ProjectStatusesSchema.safeParse({
      enabled: true,
      items: [status('Pruebas'), status('pruebas')]
    })
    expect(result.success).toBe(false)
    expect(result.error?.issues[0]?.path).toEqual(['items', 1, 'name'])
    expect(
      ProjectStatusesSchema.safeParse({
        enabled: true,
        items: [status('Pruebas'), status(' Pruebas ')]
      }).success
    ).toBe(false)
  })

  it('admite una lista vacía y desactivada', () => {
    expect(ProjectStatusesSchema.safeParse({ enabled: false, items: [] }).success).toBe(true)
  })
})

describe('StatusSchema', () => {
  it('rechaza el nombre vacío o de más de 40 caracteres', () => {
    expect(StatusSchema.safeParse(status('')).success).toBe(false)
    expect(StatusSchema.safeParse(status('   ')).success).toBe(false)
    expect(StatusSchema.safeParse(status('a'.repeat(41))).success).toBe(false)
    expect(StatusSchema.safeParse(status('a'.repeat(40))).success).toBe(true)
  })

  it('rechaza un color o un icono fuera del catálogo y un id que no es uuid', () => {
    expect(StatusSchema.safeParse({ ...status('A'), color: 'black' }).success).toBe(false)
    expect(StatusSchema.safeParse({ ...status('A'), icon: 'nope' }).success).toBe(false)
    expect(StatusSchema.safeParse({ ...status('A'), id: 'x' }).success).toBe(false)
  })
})

describe('exampleStatuses', () => {
  it('crea los cuatro de ejemplo, traducidos y con ids nuevos', () => {
    const es = exampleStatuses(randomUUID, (key) => translate('es', key))
    expect(es.map((s) => [s.name, s.color, s.icon])).toEqual([
      ['Desarrollo', 'blue', 'wrench'],
      ['Pruebas', 'amber', 'flask'],
      ['Staging', 'violet', 'rocket'],
      ['Producción', 'green', 'shield']
    ])
    expect(ProjectStatusesSchema.safeParse({ enabled: true, items: es }).success).toBe(true)
    const en = exampleStatuses(randomUUID, (key) => translate('en', key))
    expect(en.map((s) => s.name)).toEqual(['Development', 'Testing', 'Staging', 'Production'])
    expect(new Set([...es, ...en].map((s) => s.id)).size).toBe(8)
  })
})

describe('state.json con estados', () => {
  it('carga uno antiguo sin estados ni statusId', () => {
    const projectId = randomUUID()
    const parsed = StateSchema.safeParse({
      ...DEFAULT_STATE,
      projectPrefs: { [projectId]: { chrome: true } }
    })
    expect(parsed.success).toBe(true)
  })

  it('guarda estados del proyecto y statusId en carpetas y sesiones', () => {
    const projectId = randomUUID()
    const statusId = randomUUID()
    const parsed = StateSchema.safeParse({
      ...DEFAULT_STATE,
      projectPrefs: {
        [projectId]: { statuses: { enabled: true, items: [{ ...status('Dev'), id: statusId }] } }
      },
      sessionFolders: [
        {
          id: randomUUID(),
          projectId,
          name: 'Carpeta',
          context: '',
          createdAt: '2026-12-22T00:00:00.000Z',
          statusId
        }
      ],
      sessionMeta: { abc: { statusId, updatedAt: '2026-12-22T00:00:00.000Z' } }
    })
    expect(parsed.success).toBe(true)
  })
})

describe('StatusesService', () => {
  const dirs: string[] = []
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  const P1 = '11111111-1111-4111-8111-111111111111'
  const P2 = '22222222-2222-4222-8222-222222222222'
  const AT = '2026-12-22T00:00:00.000Z'

  function folder(projectId: string, extra: Partial<SessionFolder> = {}): SessionFolder {
    return { id: randomUUID(), projectId, name: 'Carpeta', context: '', createdAt: AT, ...extra }
  }

  /** Store temporal con dos proyectos; la sesión `s-x` es de la conversación `c-x`. */
  function setup(): { store: AppStore; service: StatusesService } {
    const root = mkdtempSync(join(tmpdir(), 'openclod-statuses-'))
    dirs.push(root)
    const store = createAppStore(join(root, 'state.json'), quiet)
    store.set({
      projects: [P1, P2].map((id) => ({
        id,
        path: `C:\\${id}`,
        name: id,
        addedAt: AT,
        lastOpenedAt: AT
      }))
    })
    const service = createStatusesService({
      store,
      projects: {
        get: (id) => {
          const project = store.get().projects.find((p) => p.id === id)
          if (!project) throw new ProjectError('NOT_FOUND', 'El proyecto no existe.')
          return project
        },
        conversationsOf: (ids) =>
          ids.filter((id) => id.startsWith('s-')).map((id) => `c-${id.slice(2)}`)
      },
      t: (key) => translate('es', key),
      now: () => new Date(AT)
    })
    return { store, service }
  }

  it('sin campo devuelve null; la primera activación sin estados crea los de ejemplo', () => {
    const { store, service } = setup()
    expect(service.get(P1)).toBeNull()
    const saved = service.set(P1, { enabled: true, items: [] })
    expect(saved.items.map((s) => s.name)).toEqual([
      'Desarrollo',
      'Pruebas',
      'Staging',
      'Producción'
    ])
    expect(service.get(P1)).toEqual(saved)
    expect(store.get().projectPrefs[P1]?.statuses).toEqual(saved)
    // Con campo previo, una lista vacía se respeta.
    expect(service.set(P1, { enabled: true, items: [] }).items).toEqual([])
  })

  it('activar sin campo previo pero con estados guarda los que llegan', () => {
    const { service } = setup()
    expect(service.set(P1, { enabled: true, items: [status('Uno')] }).items).toHaveLength(1)
    const { service: other } = setup()
    expect(other.set(P1, { enabled: false, items: [] }).items).toEqual([])
  })

  it('conserva las demás preferencias del proyecto y rechaza un proyecto inexistente', () => {
    const { store, service } = setup()
    store.set({ projectPrefs: { [P1]: { chrome: true } } })
    service.set(P1, { enabled: true, items: [] })
    expect(store.get().projectPrefs[P1]?.chrome).toBe(true)
    expect(() => service.get(randomUUID())).toThrow(ProjectError)
    expect(() => service.set(randomUUID(), { enabled: true, items: [] })).toThrow(ProjectError)
  })

  it('normaliza los nombres y rechaza repetidos o más de 10', () => {
    const { service } = setup()
    expect(service.set(P1, { enabled: true, items: [status('  Dev  ')] }).items[0]?.name).toBe(
      'Dev'
    )
    expect(() => service.set(P1, { enabled: true, items: [status('Dev'), status('dev')] })).toThrow(
      ProjectError
    )
    const eleven = Array.from({ length: STATUS_MAX + 1 }, (_, i) => status(`E${i}`))
    expect(() => service.set(P1, { enabled: true, items: eleven })).toThrow(ProjectError)
  })

  it('desactivar conserva los estados y la clasificación', () => {
    const { store, service } = setup()
    const dev = service.set(P1, { enabled: true, items: [] }).items[0]!
    store.set({
      sessionFolders: [folder(P1, { statusId: dev.id })],
      sessionMeta: { 'c-a': { statusId: dev.id, updatedAt: AT } }
    })
    const off = service.set(P1, { enabled: false, items: service.get(P1)!.items })
    expect(off.enabled).toBe(false)
    expect(off.items).toHaveLength(4)
    expect(store.get().sessionFolders[0]?.statusId).toBe(dev.id)
    expect(store.get().sessionMeta['c-a']?.statusId).toBe(dev.id)
  })

  it('eliminar un estado quita su statusId de carpetas y sesiones, solo de ese proyecto', () => {
    const { store, service } = setup()
    const [dev, test] = service.set(P1, { enabled: true, items: [] }).items
    const other = service.set(P2, { enabled: true, items: [] }).items[0]!
    const mine = folder(P1, { statusId: dev!.id })
    const kept = folder(P1, { statusId: test!.id })
    const theirs = folder(P2, { statusId: other.id })
    store.set({
      sessionFolders: [mine, kept, theirs],
      sessionMeta: {
        'c-a': { statusId: dev!.id, updatedAt: AT },
        'c-b': { statusId: dev!.id, favorite: true, updatedAt: AT },
        'c-c': { statusId: other.id, updatedAt: AT }
      }
    })
    service.set(P1, {
      enabled: true,
      items: service.get(P1)!.items.filter((s) => s.id !== dev!.id)
    })
    const folders = store.get().sessionFolders
    expect(folders.find((f) => f.id === mine.id)?.statusId).toBeUndefined()
    expect(folders.find((f) => f.id === kept.id)?.statusId).toBe(test!.id)
    expect(folders.find((f) => f.id === theirs.id)?.statusId).toBe(other.id)
    const meta = store.get().sessionMeta
    // Sin más datos, la entrada se borra.
    expect(meta['c-a']).toBeUndefined()
    expect(meta['c-b']).toEqual({ favorite: true, updatedAt: AT })
    expect(meta['c-c']?.statusId).toBe(other.id)
  })

  it('assign pone y quita el estado en lote sin tocar lo demás', () => {
    const { store, service } = setup()
    const dev = service.set(P1, { enabled: true, items: [] }).items[0]!
    const parent = folder(P1, { favorite: true })
    const archived = folder(P1, { archived: true })
    const theirs = folder(P2)
    store.set({
      sessionFolders: [parent, archived, theirs],
      sessionMeta: { 'c-a': { folderId: parent.id, favorite: true, updatedAt: AT } }
    })
    service.assign({
      projectId: P1,
      statusId: dev.id,
      folderIds: [parent.id, archived.id, theirs.id],
      sessionIds: ['s-a', 's-b', 'otra']
    })
    const folders = store.get().sessionFolders
    expect(folders.find((f) => f.id === parent.id)).toMatchObject({
      statusId: dev.id,
      favorite: true
    })
    expect(folders.find((f) => f.id === archived.id)?.statusId).toBeUndefined()
    expect(folders.find((f) => f.id === theirs.id)?.statusId).toBeUndefined()
    expect(store.get().sessionMeta['c-a']).toMatchObject({
      statusId: dev.id,
      folderId: parent.id,
      favorite: true
    })
    expect(store.get().sessionMeta['c-b']).toEqual({ statusId: dev.id, updatedAt: AT })

    service.assign({ projectId: P1, statusId: null, folderIds: [parent.id], sessionIds: ['s-b'] })
    expect(store.get().sessionFolders.find((f) => f.id === parent.id)?.statusId).toBeUndefined()
    expect(store.get().sessionMeta['c-b']).toBeUndefined()
  })

  it('assign con detach saca de la carpeta y quita las favoritas', () => {
    const { store, service } = setup()
    const test = service.set(P1, { enabled: true, items: [] }).items[1]!
    const parent = folder(P1, { favorite: true })
    store.set({
      sessionFolders: [parent],
      sessionMeta: { 'c-a': { folderId: parent.id, favorite: true, tags: ['x'], updatedAt: AT } }
    })
    service.assign({
      projectId: P1,
      statusId: test.id,
      folderIds: [parent.id],
      sessionIds: ['s-a'],
      detach: true
    })
    expect(store.get().sessionFolders[0]).toMatchObject({ statusId: test.id })
    expect(store.get().sessionFolders[0]?.favorite).toBeUndefined()
    expect(store.get().sessionMeta['c-a']).toEqual({
      tags: ['x'],
      statusId: test.id,
      updatedAt: AT
    })
  })

  it('assign rechaza un estado que no existe en el proyecto', () => {
    const { store, service } = setup()
    const other = service.set(P2, { enabled: true, items: [] }).items[0]!
    const before = store.get()
    expect(() =>
      service.assign({ projectId: P1, statusId: other.id, folderIds: [], sessionIds: ['s-a'] })
    ).toThrow('Ese estado ya no existe.')
    expect(() =>
      service.assign({ projectId: P1, statusId: randomUUID(), folderIds: [], sessionIds: ['s-a'] })
    ).toThrow(ProjectError)
    expect(store.get()).toEqual(before)
  })

  it('valida con zod los canales nuevos', () => {
    const assign = invokeContract['statuses:assign'].input
    const base = { projectId: P1, statusId: null, folderIds: [], sessionIds: ['s-a'] }
    expect(assign.safeParse(base).success).toBe(true)
    expect(assign.safeParse({ ...base, detach: true }).success).toBe(true)
    expect(assign.safeParse({ ...base, sessionIds: [] }).success).toBe(false)
    expect(assign.safeParse({ ...base, statusId: 'x' }).success).toBe(false)
    expect(assign.safeParse({ ...base, folderIds: ['x'] }).success).toBe(false)
    expect(assign.safeParse({ ...base, extra: 1 }).success).toBe(false)
    expect(
      assign.safeParse({ ...base, sessionIds: Array.from({ length: 501 }, (_, i) => `s-${i}`) })
        .success
    ).toBe(false)
    const set = invokeContract['statuses:set'].input
    expect(set.safeParse({ projectId: P1, statuses: { enabled: true, items: [] } }).success).toBe(
      true
    )
    expect(
      set.safeParse({
        projectId: P1,
        statuses: { enabled: true, items: [status('A'), status('a')] }
      }).success
    ).toBe(false)
    expect(invokeContract['statuses:get'].input.safeParse({ projectId: 'x' }).success).toBe(false)
  })
})

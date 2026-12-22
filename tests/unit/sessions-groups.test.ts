import { describe, expect, it } from 'vitest'
import {
  activeContent,
  archivedContent,
  archivedCount,
  filterList,
  NO_STATUS,
  statusContent,
  statusCounts,
  statusResolver,
  tagUsage,
  type ListContent
} from '../../src/renderer/src/lib/sessions-groups'
import type { SessionListItem } from '../../src/shared/projects'
import type { SessionFolder } from '../../src/shared/types'

const now = new Date(2026, 9, 14, 12, 0)
const usage = { input: 0, output: 0, cacheCreation: 0, cacheRead: 0 }

function item(
  sessionId: string,
  daysAgo: number,
  extra: Partial<SessionListItem> = {}
): SessionListItem {
  const date = new Date(now)
  date.setDate(date.getDate() - daysAgo)
  return {
    sessionId,
    title: sessionId,
    updatedAt: date.toISOString(),
    usage,
    chainLength: 1,
    favorite: false,
    hidden: false,
    ...extra
  }
}

const list = [
  item('hoy', 0),
  item('fav-hoy', 0, { favorite: true }),
  item('oculta', 0, { hidden: true }),
  item('ayer', 1),
  item('fav-vieja', 40, { favorite: true }),
  item('fav-oculta', 2, { favorite: true, hidden: true }),
  item('vieja', 40)
]

const sid = (list: { sessionId: string }[]): string[] => list.map((i) => i.sessionId)
const fids = (groups: ListContent['folders']): [string, string[]][] =>
  groups.map((g) => [g.folder.id, sid(g.items)])

describe('sesiones sueltas', () => {
  it('favoritas en «Favoritas» y el resto, la más reciente primero, sin grupos por fecha', () => {
    const c = activeContent(list, [])
    expect(sid(c.favorites.sessions)).toEqual(['fav-hoy', 'fav-vieja'])
    expect(sid(c.sessions)).toEqual(['hoy', 'ayer', 'vieja'])
  })

  it('las archivadas, también las favoritas, solo salen en «Archivadas»', () => {
    const c = archivedContent(list, [])
    expect(sid(c.favorites.sessions)).toEqual(['fav-oculta'])
    expect(sid(c.sessions)).toEqual(['oculta'])
  })

  it('sin sesiones, listas vacías', () => {
    expect(activeContent([], [])).toEqual({
      favorites: { folders: [], sessions: [] },
      folders: [],
      sessions: []
    })
  })

  it('archivedCount', () => {
    expect(archivedCount(list)).toBe(2)
  })
})

describe('carpetas', () => {
  const folder = (id: string, createdAt: string): SessionFolder => ({
    id,
    projectId: '6f1c2b4e-8d3a-4f5b-9c7e-1a2b3c4d5e6f',
    name: id,
    context: '',
    createdAt
  })
  const a = folder('a', '2026-01-01T00:00:00.000Z')
  const b = folder('b', '2026-10-14T11:00:00.000Z')
  const c = folder('c', '2026-10-01T00:00:00.000Z')
  const withFolders = [
    item('hoy', 0),
    item('en-a-vieja', 40, { folderId: 'a' }),
    item('en-a-ayer', 1, { folderId: 'a', favorite: true }),
    item('en-a-archivada', 0, { folderId: 'a', hidden: true }),
    item('carpeta-borrada', 0, { folderId: 'zzz' })
  ]

  it('una sesión favorita sale en «Favoritas» y no en su carpeta', () => {
    const content = activeContent(withFolders, [a, b, c])
    expect(sid(content.favorites.sessions)).toEqual(['en-a-ayer'])
    expect(sid(content.sessions)).toEqual(['hoy', 'carpeta-borrada'])
  })

  it('carpetas por actividad (vacías por creación), sin archivadas ni favoritas dentro', () => {
    expect(fids(activeContent(withFolders, [a, b, c]).folders)).toEqual([
      ['b', []],
      ['a', ['en-a-vieja']],
      ['c', []]
    ])
  })

  it('una carpeta favorita va a «Favoritas» con sus sesiones', () => {
    const content = activeContent(withFolders, [{ ...a, favorite: true }, b, c])
    expect(fids(content.favorites.folders)).toEqual([['a', ['en-a-vieja']]])
    expect(fids(content.folders)).toEqual([
      ['b', []],
      ['c', []]
    ])
  })

  const archivedA = { ...a, archived: true as const }

  it('una carpeta archivada sale de «Activas» con todas sus sesiones, también las favoritas', () => {
    const active = activeContent(withFolders, [archivedA, b, c])
    expect(active.folders.map((g) => g.folder.id)).toEqual(['b', 'c'])
    expect(sid(active.favorites.sessions)).toEqual([])
    expect(sid(active.sessions)).toEqual(['hoy', 'carpeta-borrada'])
  })

  it('«Archivadas»: la carpeta con sus sesiones y las archivadas sueltas aparte', () => {
    const archived = archivedContent(withFolders, [archivedA, b, c])
    expect(fids(archived.folders)).toEqual([['a', ['en-a-ayer', 'en-a-vieja']]])
    expect(sid(archived.sessions)).toEqual(['en-a-archivada'])
    expect(archivedContent(withFolders, [a, b, c]).folders).toEqual([])
    const fav = archivedContent(withFolders, [{ ...archivedA, favorite: true }, b, c])
    expect(fids(fav.favorites.folders)).toEqual([['a', ['en-a-ayer', 'en-a-vieja']]])
  })

  it('archivedCount cuenta carpetas archivadas (también vacías) y sesiones sueltas', () => {
    expect(archivedCount(withFolders, [a, b, c])).toBe(1)
    expect(archivedCount(withFolders, [archivedA, b, c])).toBe(2)
    expect(archivedCount([], [{ ...c, archived: true }])).toBe(1)
  })
})

describe('etiquetas en la lista', () => {
  const tagFolder = (
    id: string,
    tags?: string[],
    extra: Partial<SessionFolder> = {}
  ): SessionFolder => ({
    id,
    projectId: 'p',
    name: id,
    context: '',
    createdAt: now.toISOString(),
    ...(tags ? { tags } : {}),
    ...extra
  })
  const folders = [
    tagFolder('etiquetada', ['Backend']),
    tagFolder('mixta', ['otra']),
    tagFolder('vacia'),
    tagFolder('archivada', ['backend'], { archived: true })
  ]
  const items = [
    item('suelta-si', 0, { tags: ['backend', 'x'] }),
    item('suelta-no', 0, { tags: ['frontend'] }),
    item('sin', 0),
    item('fav-si', 0, { favorite: true, tags: ['Backend'] }),
    item('en-etiquetada', 1, { folderId: 'etiquetada' }),
    item('en-mixta-si', 1, { folderId: 'mixta', tags: ['backend'] }),
    item('en-mixta-no', 1, { folderId: 'mixta' }),
    item('en-vacia', 1, { folderId: 'vacia', tags: ['frontend'] }),
    item('en-archivada', 1, { folderId: 'archivada' }),
    item('oculta-si', 2, { hidden: true, tags: ['backend'] })
  ]
  const ids = (c: ListContent): unknown => ({
    favorites: [
      ...c.favorites.folders.map((g) => [g.folder.id, g.items.map((i) => i.sessionId)]),
      ...c.favorites.sessions.map((i) => i.sessionId)
    ],
    folders: c.folders.map((g) => [g.folder.id, g.items.map((i) => i.sessionId)]),
    sessions: c.sessions.map((i) => i.sessionId)
  })

  it('sin claves devuelve el mismo contenido', () => {
    const content = activeContent(items, folders)
    expect(filterList(content, { tags: new Set(), statuses: new Set() })).toBe(content)
  })

  it('sesiones con alguna; carpeta etiquetada entera; carpeta por sesiones solo con esas', () => {
    const filtered = filterList(activeContent(items, folders), {
      tags: new Set(['backend']),
      statuses: new Set()
    })
    expect(ids(filtered)).toEqual({
      favorites: ['fav-si'],
      folders: [
        ['etiquetada', ['en-etiquetada']],
        ['mixta', ['en-mixta-si']]
      ],
      sessions: ['suelta-si']
    })
  })

  it('«alguna» de varias, y también en la vista de archivadas', () => {
    const active = filterList(activeContent(items, folders), {
      tags: new Set(['frontend', 'otra']),
      statuses: new Set()
    })
    expect(ids(active)).toMatchObject({
      folders: expect.arrayContaining([
        ['mixta', ['en-mixta-si', 'en-mixta-no']],
        ['vacia', ['en-vacia']]
      ]),
      sessions: ['suelta-no']
    })
    const archived = filterList(archivedContent(items, folders), {
      tags: new Set(['backend']),
      statuses: new Set()
    })
    expect(ids(archived)).toEqual({
      favorites: [],
      folders: [['archivada', ['en-archivada']]],
      sessions: ['oculta-si']
    })
  })

  it('tagUsage junta mayúsculas, cuenta sesiones y carpetas y ordena por uso', () => {
    expect(tagUsage(items, folders).slice(0, 2)).toEqual([
      { key: 'backend', tag: 'Backend', count: 6 },
      { key: 'frontend', tag: 'frontend', count: 2 }
    ])
  })
})

describe('estados en la lista', () => {
  const statuses = [{ id: 'dev' }, { id: 'test' }, { id: 'prod' }]
  const stFolder = (id: string, extra: Partial<SessionFolder> = {}): SessionFolder => ({
    id,
    projectId: 'p',
    name: id,
    context: '',
    createdAt: now.toISOString(),
    ...extra
  })
  const folders = [
    stFolder('f-dev', { statusId: 'dev', tags: ['prod'] }),
    stFolder('f-test', { statusId: 'test' }),
    stFolder('f-borrado', { statusId: 'borrado' }),
    stFolder('f-fav', { statusId: 'test', favorite: true }),
    stFolder('f-arch', { statusId: 'dev', archived: true })
  ]
  const items = [
    item('s-dev', 0, { statusId: 'dev' }),
    item('s-test', 1, { statusId: 'test', tags: ['prod'] }),
    item('s-test-2', 2, { statusId: 'test' }),
    item('s-borrado', 0, { statusId: 'borrado' }),
    item('s-nada', 0),
    // En carpeta: su estado propio no cuenta, va con el de la carpeta.
    item('en-dev', 0, { folderId: 'f-dev', statusId: 'prod' }),
    item('en-test', 0, { folderId: 'f-test', tags: ['prod'] }),
    item('fav-suelta', 0, { favorite: true, statusId: 'prod' }),
    item('fav-en-dev', 0, { favorite: true, folderId: 'f-dev' }),
    item('en-fav', 0, { folderId: 'f-fav' }),
    // Carpeta inexistente: es suelta y usa su estado.
    item('huerfana', 0, { folderId: 'no-existe', statusId: 'prod' })
  ]
  type Groups = ReturnType<typeof statusContent>['groups']
  const shape = (groups: Groups): unknown =>
    groups.map((g) => [g.statusId, g.folders.map((f) => f.folder.id), sid(g.sessions)])

  it('un grupo por estado en su orden y «Sin estado» al final, aunque estén vacíos', () => {
    const c = statusContent(items, folders, statuses)
    expect(shape(c.groups)).toEqual([
      ['dev', ['f-dev'], ['s-dev']],
      ['test', ['f-test'], ['s-test', 's-test-2']],
      ['prod', [], ['huerfana']],
      [null, ['f-borrado'], ['s-borrado', 's-nada']]
    ])
    expect(shape(statusContent([], [], statuses).groups)).toEqual([
      ['dev', [], []],
      ['test', [], []],
      ['prod', [], []],
      [null, [], []]
    ])
  })

  it('favoritas fuera de los estados, como en activeContent; sesiones en carpeta con la carpeta', () => {
    const c = statusContent(items, folders, statuses)
    expect(c.favorites).toEqual(activeContent(items, folders).favorites)
    expect(sid(c.groups[0]?.folders[0]?.items ?? [])).toEqual(['en-dev'])
    expect(c.groups.flatMap((g) => g.folders).map((f) => f.folder.id)).not.toContain('f-arch')
  })

  it('estado efectivo: el de la carpeta existente; desconocido, «Sin estado»', () => {
    const status = statusResolver(folders, statuses)
    expect(status.session({ folderId: 'f-dev', statusId: 'prod' })).toBe('dev')
    expect(status.session({ folderId: 'f-borrado', statusId: 'prod' })).toBe(NO_STATUS)
    expect(status.session({ folderId: 'no-existe', statusId: 'prod' })).toBe('prod')
    expect(status.session({ statusId: 'borrado' })).toBe(NO_STATUS)
    expect(status.folder({})).toBe(NO_STATUS)
  })

  const filter = (tags: string[], marked: string[]): Parameters<typeof filterList>[1] => ({
    tags: new Set(tags),
    statuses: new Set(marked),
    resolve: statusResolver(folders, statuses)
  })

  it('«o» entre estados: solo las secciones marcadas, y favoritas por su estado efectivo', () => {
    const c = filterList(statusContent(items, folders, statuses), filter([], ['test', NO_STATUS]))
    expect(shape(c.groups)).toEqual([
      ['test', ['f-test'], ['s-test', 's-test-2']],
      [null, ['f-borrado'], ['s-borrado', 's-nada']]
    ])
    expect(c.favorites.folders.map((f) => f.folder.id)).toEqual(['f-fav'])
    expect(sid(c.favorites.sessions)).toEqual([])
    const dev = filterList(statusContent(items, folders, statuses), filter([], ['dev']))
    expect(sid(dev.favorites.sessions)).toEqual(['fav-en-dev'])
  })

  it('«y» entre estados y etiquetas; dentro de una carpeta, solo por etiqueta', () => {
    const c = filterList(statusContent(items, folders, statuses), filter(['prod'], ['dev', 'test']))
    expect(shape(c.groups)).toEqual([
      ['dev', ['f-dev'], []],
      ['test', ['f-test'], ['s-test']]
    ])
    expect(sid(c.groups[1]?.folders[0]?.items ?? [])).toEqual(['en-test'])
  })

  it('también sobre la vista sin grupos (archivadas o sin estados)', () => {
    const c = filterList(activeContent(items, folders), filter([], ['prod']))
    expect(c.folders).toEqual([])
    expect(sid(c.sessions)).toEqual(['huerfana'])
    expect(sid(c.favorites.sessions)).toEqual(['fav-suelta'])
  })

  it('statusCounts: sueltas y carpetas de cada sección más las favoritas por su estado', () => {
    const c = statusContent(items, folders, statuses)
    const counts = statusCounts(c, statusResolver(folders, statuses))
    // test: f-test, s-test, s-test-2 y la favorita f-fav; dev: f-dev, s-dev y fav-en-dev (por su
    // carpeta); prod: huerfana y fav-suelta.
    expect(Object.fromEntries(counts)).toEqual({ dev: 3, test: 4, prod: 2, [NO_STATUS]: 3 })
  })

  it('sin nada marcado, el mismo contenido', () => {
    const c = statusContent(items, folders, statuses)
    expect(filterList(c, filter([], []))).toBe(c)
  })

  it('agrupa y filtra 2.000 sesiones en menos de 16 ms', () => {
    const many = Array.from({ length: 200 }, (_, i) =>
      stFolder(`f${i}`, { statusId: statuses[i % 3]?.id, tags: i % 2 ? ['prod'] : [] })
    )
    const list2000 = Array.from({ length: 2000 }, (_, i) =>
      item(`s${i}`, i % 30, {
        statusId: statuses[i % 4]?.id,
        tags: i % 5 ? [] : ['prod'],
        favorite: i % 50 === 0,
        ...(i % 3 ? {} : { folderId: `f${i % 200}` })
      })
    )
    const run = (): void => {
      filterList(statusContent(list2000, many, statuses), {
        tags: new Set(['prod']),
        statuses: new Set(['dev', NO_STATUS]),
        resolve: statusResolver(many, statuses)
      })
    }
    run() // en frío la primera vez (JIT)
    const start = performance.now()
    run()
    expect(performance.now() - start).toBeLessThan(16)
  })
})

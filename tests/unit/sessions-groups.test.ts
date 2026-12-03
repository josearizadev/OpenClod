import { describe, expect, it } from 'vitest'
import {
  activeContent,
  archivedContent,
  archivedCount,
  filterByTags,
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
    expect(filterByTags(content, new Set())).toBe(content)
  })

  it('sesiones con alguna; carpeta etiquetada entera; carpeta por sesiones solo con esas', () => {
    const filtered = filterByTags(activeContent(items, folders), new Set(['backend']))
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
    const active = filterByTags(activeContent(items, folders), new Set(['frontend', 'otra']))
    expect(ids(active)).toMatchObject({
      folders: expect.arrayContaining([
        ['mixta', ['en-mixta-si', 'en-mixta-no']],
        ['vacia', ['en-vacia']]
      ]),
      sessions: ['suelta-no']
    })
    const archived = filterByTags(archivedContent(items, folders), new Set(['backend']))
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

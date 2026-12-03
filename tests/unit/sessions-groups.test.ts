import { describe, expect, it } from 'vitest'
import {
  activeContent,
  archivedContent,
  archivedCount,
  type SessionSplit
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

const ids = (s: SessionSplit): [string[], string[]] => [
  s.favorites.map((i) => i.sessionId),
  s.rest.map((i) => i.sessionId)
]

describe('sesiones sueltas', () => {
  it('«Favoritas» primero y el resto, la más reciente primero, sin grupos por fecha', () => {
    expect(ids(activeContent(list, []).sessions)).toEqual([
      ['fav-hoy', 'fav-vieja'],
      ['hoy', 'ayer', 'vieja']
    ])
  })

  it('las archivadas, también las favoritas, solo salen en «Archivadas»', () => {
    expect(ids(archivedContent(list, []).sessions)).toEqual([['fav-oculta'], ['oculta']])
  })

  it('sin sesiones, listas vacías', () => {
    expect(activeContent([], [])).toEqual({ folders: [], sessions: { favorites: [], rest: [] } })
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
  const shape = (groups: ReturnType<typeof activeContent>['folders']): [string, string[]][] =>
    groups.map((g) => [g.folder.id, g.items.map((i) => i.sessionId)])

  it('las sesiones de una carpeta solo salen en ella, también si son favoritas', () => {
    expect(ids(activeContent(withFolders, [a, b, c]).sessions)).toEqual([
      [],
      ['hoy', 'carpeta-borrada']
    ])
  })

  it('carpetas por actividad (vacías por creación) y sesiones por fecha, sin archivadas', () => {
    expect(shape(activeContent(withFolders, [a, b, c]).folders)).toEqual([
      ['b', []],
      ['a', ['en-a-ayer', 'en-a-vieja']],
      ['c', []]
    ])
  })

  const archivedA = { ...a, archived: true as const }

  it('una carpeta archivada sale de «Activas» con sus sesiones', () => {
    const active = activeContent(withFolders, [archivedA, b, c])
    expect(active.folders.map((g) => g.folder.id)).toEqual(['b', 'c'])
    expect(ids(active.sessions)).toEqual([[], ['hoy', 'carpeta-borrada']])
  })

  it('«Archivadas»: la carpeta con sus sesiones y las archivadas sueltas aparte', () => {
    const archived = archivedContent(withFolders, [archivedA, b, c])
    expect(shape(archived.folders)).toEqual([['a', ['en-a-ayer', 'en-a-vieja']]])
    expect(ids(archived.sessions)).toEqual([[], ['en-a-archivada']])
    expect(archivedContent(withFolders, [a, b, c]).folders).toEqual([])
  })

  it('archivedCount cuenta carpetas archivadas (también vacías) y sesiones sueltas', () => {
    expect(archivedCount(withFolders, [a, b, c])).toBe(1)
    expect(archivedCount(withFolders, [archivedA, b, c])).toBe(2)
    expect(archivedCount([], [{ ...c, archived: true }])).toBe(1)
  })
})

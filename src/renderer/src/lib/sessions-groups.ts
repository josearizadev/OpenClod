import type { SessionListItem } from '../../../shared/projects'
import type { SessionFolder } from '../../../shared/types'

export interface FolderGroup {
  folder: SessionFolder
  /** Sus sesiones no archivadas, la más reciente primero. */
  items: SessionListItem[]
  /** ISO: la última actividad de sus sesiones o, vacía, su fecha de creación. */
  activity: string
}

/** Sesiones sueltas de una vista: «Favoritas» y el resto, cada una la más reciente primero. */
export interface SessionSplit {
  favorites: SessionListItem[]
  rest: SessionListItem[]
}

/** Lo que pinta la lista en una vista: la sección «Carpetas» y la sección «Sesiones». */
export interface ListContent {
  folders: FolderGroup[]
  sessions: SessionSplit
}

const byRecent = (a: SessionListItem, b: SessionListItem): number =>
  (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '')

/** Las carpetas dadas con sus sesiones no archivadas, la de actividad más reciente primero. */
function withSessions(
  items: readonly SessionListItem[],
  folders: readonly SessionFolder[]
): FolderGroup[] {
  const byFolder = new Map<string, SessionListItem[]>(folders.map((f) => [f.id, []]))
  for (const item of items) {
    if (item.hidden || !item.folderId) continue
    byFolder.get(item.folderId)?.push(item)
  }
  return folders
    .map((folder) => {
      const list = [...(byFolder.get(folder.id) ?? [])].sort(byRecent)
      const activity = list[0]?.updatedAt ?? folder.createdAt
      return { folder, items: list, activity }
    })
    .sort((a, b) => b.activity.localeCompare(a.activity))
}

function split(items: readonly SessionListItem[]): SessionSplit {
  const sorted = [...items].sort(byRecent)
  return {
    favorites: sorted.filter((i) => i.favorite),
    rest: sorted.filter((i) => !i.favorite)
  }
}

/**
 * Vista «Activas»: carpetas no archivadas con sus sesiones y, sueltas, las sesiones no archivadas
 * que no están en una carpeta existente (archivada o no: las de una carpeta archivada no salen).
 */
export function activeContent(
  items: readonly SessionListItem[],
  folders: readonly SessionFolder[]
): ListContent {
  const known = new Set(folders.map((f) => f.id))
  return {
    folders: withSessions(
      items,
      folders.filter((f) => !f.archived)
    ),
    sessions: split(
      items.filter((item) => !item.hidden && !(item.folderId && known.has(item.folderId)))
    )
  }
}

/**
 * Vista «Archivadas»: las carpetas archivadas con sus sesiones y las sesiones archivadas sueltas
 * (estén o no en una carpeta).
 */
export function archivedContent(
  items: readonly SessionListItem[],
  folders: readonly SessionFolder[]
): ListContent {
  return {
    folders: withSessions(
      items,
      folders.filter((f) => f.archived)
    ),
    sessions: split(items.filter((item) => item.hidden))
  }
}

/** Elementos de «Archivadas (N)»: carpetas archivadas y sesiones archivadas sueltas. */
export function archivedCount(
  items: readonly SessionListItem[],
  folders: readonly Pick<SessionFolder, 'archived'>[] = []
): number {
  return folders.filter((f) => f.archived).length + items.filter((item) => item.hidden).length
}

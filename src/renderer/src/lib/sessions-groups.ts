import type { SessionListItem } from '../../../shared/projects'
import type { SessionFolder } from '../../../shared/types'

export interface FolderGroup {
  folder: SessionFolder
  /** Sus sesiones que se pintan dentro, la más reciente primero. */
  items: SessionListItem[]
  /** ISO: la última actividad de sus sesiones o, vacía, su fecha de creación. */
  activity: string
}

/** Un grupo de la lista: carpetas (con sus sesiones) y sesiones sueltas. */
export interface ListGroup {
  folders: FolderGroup[]
  sessions: SessionListItem[]
}

/**
 * Lo que pinta la lista en una vista: «Favoritas» (carpetas y sesiones favoritas), «Carpetas» y
 * «Sesiones» (sueltas, la más reciente primero).
 */
export interface ListContent {
  favorites: ListGroup
  folders: FolderGroup[]
  sessions: SessionListItem[]
}

const byRecent = (a: SessionListItem, b: SessionListItem): number =>
  (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '')

/**
 * Las carpetas dadas con sus sesiones no archivadas que cumplan `keep`, la de actividad más
 * reciente primero (la actividad cuenta todas sus sesiones no archivadas).
 */
function withSessions(
  items: readonly SessionListItem[],
  folders: readonly SessionFolder[],
  keep: (item: SessionListItem) => boolean = () => true
): FolderGroup[] {
  const byFolder = new Map<string, SessionListItem[]>(folders.map((f) => [f.id, []]))
  for (const item of items) {
    if (item.hidden || !item.folderId) continue
    byFolder.get(item.folderId)?.push(item)
  }
  return folders
    .map((folder) => {
      const all = [...(byFolder.get(folder.id) ?? [])].sort(byRecent)
      const activity = all[0]?.updatedAt ?? folder.createdAt
      return { folder, items: all.filter(keep), activity }
    })
    .sort((a, b) => b.activity.localeCompare(a.activity))
}

/**
 * Vista «Activas».
 * - «Favoritas»: carpetas favoritas no archivadas y sesiones favoritas no archivadas, aunque estén
 *   en una carpeta (salvo si la carpeta está archivada: entonces van con ella).
 * - «Carpetas»: las no archivadas ni favoritas, sin sus sesiones favoritas.
 * - «Sesiones»: no archivadas, no favoritas y fuera de toda carpeta existente.
 */
export function activeContent(
  items: readonly SessionListItem[],
  folders: readonly SessionFolder[]
): ListContent {
  const known = new Set(folders.map((f) => f.id))
  const archivedFolders = new Set(folders.filter((f) => f.archived).map((f) => f.id))
  const active = folders.filter((f) => !f.archived)
  const notFavorite = (item: SessionListItem): boolean => !item.favorite
  const visible = items.filter((item) => !item.hidden)
  return {
    favorites: {
      folders: withSessions(
        items,
        active.filter((f) => f.favorite),
        notFavorite
      ),
      sessions: visible
        .filter((item) => item.favorite && !(item.folderId && archivedFolders.has(item.folderId)))
        .sort(byRecent)
    },
    folders: withSessions(
      items,
      active.filter((f) => !f.favorite),
      notFavorite
    ),
    sessions: visible
      .filter((item) => !item.favorite && !(item.folderId && known.has(item.folderId)))
      .sort(byRecent)
  }
}

/**
 * Vista «Archivadas»: las carpetas archivadas con todas sus sesiones no archivadas y las sesiones
 * archivadas sueltas (estén o no en una carpeta); las favoritas de ambas, en «Favoritas».
 */
export function archivedContent(
  items: readonly SessionListItem[],
  folders: readonly SessionFolder[]
): ListContent {
  const archived = folders.filter((f) => f.archived)
  const hidden = items.filter((item) => item.hidden).sort(byRecent)
  return {
    favorites: {
      folders: withSessions(
        items,
        archived.filter((f) => f.favorite)
      ),
      sessions: hidden.filter((item) => item.favorite)
    },
    folders: withSessions(
      items,
      archived.filter((f) => !f.favorite)
    ),
    sessions: hidden.filter((item) => !item.favorite)
  }
}

/** Elementos de «Archivadas (N)»: carpetas archivadas y sesiones archivadas sueltas. */
export function archivedCount(
  items: readonly SessionListItem[],
  folders: readonly Pick<SessionFolder, 'archived'>[] = []
): number {
  return folders.filter((f) => f.archived).length + items.filter((item) => item.hidden).length
}

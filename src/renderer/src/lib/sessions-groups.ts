import type { SessionListItem } from '../../../shared/projects'
import type { Status } from '../../../shared/statuses'
import { tagKey } from '../../../shared/tags'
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

export interface TagUse {
  /** Clave de comparación (`tagKey`). */
  key: string
  /** Cómo se escribe (la primera vez que aparece). */
  tag: string
  count: number
}

/**
 * Etiquetas usadas en las sesiones y carpetas dadas (archivadas incluidas), sin duplicados
 * aunque cambien las mayúsculas; las más usadas primero.
 */
export function tagUsage(
  items: readonly Pick<SessionListItem, 'tags'>[],
  folders: readonly Pick<SessionFolder, 'tags'>[]
): TagUse[] {
  const seen = new Map<string, TagUse>()
  for (const tags of [...folders.map((f) => f.tags), ...items.map((i) => i.tags)]) {
    for (const tag of tags ?? []) {
      const key = tagKey(tag)
      const entry = seen.get(key)
      if (entry) entry.count += 1
      else seen.set(key, { key, tag, count: 1 })
    }
  }
  return [...seen.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
}

/** Una sección de estado: sus carpetas y sesiones sueltas no favoritas. `null` = «Sin estado». */
export interface StatusGroup {
  statusId: string | null
  folders: FolderGroup[]
  sessions: SessionListItem[]
}

/** Vista «Activas» con estados: «Favoritas» y una sección por estado, «Sin estado» al final. */
export interface StatusContent {
  favorites: ListGroup
  groups: StatusGroup[]
}

/** Clave de «Sin estado» en el filtro. */
export const NO_STATUS = 'none'

/** Estado efectivo (id o `NO_STATUS`) de carpetas y sesiones. */
export interface StatusResolver {
  folder: (folder: Pick<SessionFolder, 'statusId'>) => string
  /** El de una sesión en una carpeta existente es el de la carpeta; si no, el suyo. */
  session: (item: Pick<SessionListItem, 'statusId' | 'folderId'>) => string
}

/** Un estado que no está en `statuses` (p. ej. borrado a mano) cuenta como «Sin estado». */
export function statusResolver(
  folders: readonly Pick<SessionFolder, 'id' | 'statusId'>[],
  statuses: readonly Pick<Status, 'id'>[]
): StatusResolver {
  const known = new Set(statuses.map((s) => s.id))
  const own = (id: string | undefined): string => (id && known.has(id) ? id : NO_STATUS)
  const byFolder = new Map(folders.map((f) => [f.id, own(f.statusId)]))
  return {
    folder: (folder) => own(folder.statusId),
    session: (item) => (item.folderId && byFolder.get(item.folderId)) || own(item.statusId)
  }
}

/**
 * Vista «Activas» agrupada por estado: «Favoritas» como en `activeContent`, y las carpetas y
 * sesiones sueltas de «Carpetas» y «Sesiones» repartidas por su estado. Un grupo por estado en el
 * orden de `statuses` y el de «Sin estado» al final, aunque estén vacíos; dentro, el orden de
 * `activeContent`.
 */
export function statusContent(
  items: readonly SessionListItem[],
  folders: readonly SessionFolder[],
  statuses: readonly Pick<Status, 'id'>[]
): StatusContent {
  const base = activeContent(items, folders)
  const status = statusResolver(folders, statuses)
  const groups = new Map<string, StatusGroup>(
    statuses.map((s) => [s.id, { statusId: s.id, folders: [], sessions: [] }])
  )
  groups.set(NO_STATUS, { statusId: null, folders: [], sessions: [] })
  for (const group of base.folders) groups.get(status.folder(group.folder))?.folders.push(group)
  for (const item of base.sessions) groups.get(status.session(item))?.sessions.push(item)
  return { favorites: base.favorites, groups: [...groups.values()] }
}

/**
 * Elementos de cada estado (id o `NO_STATUS`) en una vista agrupada: carpetas y sesiones sueltas
 * de su sección más las favoritas con ese estado efectivo. Para el menú del filtro.
 */
export function statusCounts(content: StatusContent, resolve: StatusResolver): Map<string, number> {
  const counts = new Map<string, number>()
  const add = (key: string, n = 1): void => void counts.set(key, (counts.get(key) ?? 0) + n)
  for (const group of content.groups)
    add(group.statusId ?? NO_STATUS, group.folders.length + group.sessions.length)
  for (const group of content.favorites.folders) add(resolve.folder(group.folder))
  for (const item of content.favorites.sessions) add(resolve.session(item))
  return counts
}

/** Filtro de la lista: claves `tagKey` y estados (`NO_STATUS` = «Sin estado») marcados. */
export interface ListFilter {
  tags: ReadonlySet<string>
  statuses: ReadonlySet<string>
  /** Necesario con `statuses`; sin él, todo cuenta como «Sin estado». */
  resolve?: StatusResolver
}

const allNoStatus: StatusResolver = { folder: () => NO_STATUS, session: () => NO_STATUS }

/**
 * La lista con solo lo que cumple el filtro: «o» entre las etiquetas, «o» entre los estados e «y»
 * entre los dos tipos.
 * - Sesiones: su estado efectivo (el de su carpeta, si está en una) y alguna de las etiquetas.
 * - Carpetas: su estado y, de etiquetas, alguna suya (con todas sus sesiones) o alguna de sus
 *   sesiones (solo con esas); las sesiones de dentro se filtran solo por etiqueta.
 * - Con filtro de estado, las secciones de estado no marcadas desaparecen.
 * Sin nada marcado, `content` tal cual.
 */
export function filterList<C extends ListContent | StatusContent>(content: C, filter: ListFilter): C
export function filterList(
  content: ListContent | StatusContent,
  { tags, statuses, resolve = allNoStatus }: ListFilter
): ListContent | StatusContent {
  if (tags.size === 0 && statuses.size === 0) return content
  const tagHit = (list: readonly string[] | undefined): boolean =>
    tags.size === 0 || (list ?? []).some((tag) => tags.has(tagKey(tag)))
  const statusHit = (key: string): boolean => statuses.size === 0 || statuses.has(key)
  const sessions = (items: SessionListItem[]): SessionListItem[] =>
    items.filter((item) => statusHit(resolve.session(item)) && tagHit(item.tags))
  const folders = (groups: FolderGroup[]): FolderGroup[] =>
    groups.flatMap((group) => {
      if (!statusHit(resolve.folder(group.folder))) return []
      if (tagHit(group.folder.tags)) return [group]
      const items = group.items.filter((item) => tagHit(item.tags))
      return items.length > 0 ? [{ ...group, items }] : []
    })
  const favorites: ListGroup = {
    folders: folders(content.favorites.folders),
    sessions: sessions(content.favorites.sessions)
  }
  if ('groups' in content) {
    return {
      favorites,
      groups: content.groups
        .filter((group) => statusHit(group.statusId ?? NO_STATUS))
        .map((group) => ({
          statusId: group.statusId,
          folders: folders(group.folders),
          sessions: sessions(group.sessions)
        }))
    }
  }
  return { favorites, folders: folders(content.folders), sessions: sessions(content.sessions) }
}

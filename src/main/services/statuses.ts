import { randomUUID } from 'node:crypto'
import type { MessageKey } from '../../shared/i18n'
import { ProjectStatusesSchema, exampleStatuses, type ProjectStatuses } from '../../shared/statuses'
import type { SessionFolder, SessionMeta } from '../../shared/types'
import type { AppStore } from './app-store'
import { ProjectError, metaWith, type ProjectsService } from './projects'
import { t as mainT } from '../i18n'

/**
 * Estados de carpetas y sesiones de un proyecto. La configuración vive en
 * `projectPrefs[id].statuses` y la clasificación en `statusId` de `sessionFolders` y
 * `sessionMeta`, todo en `state.json`.
 */

export interface StatusesServiceOptions {
  store: AppStore
  projects: Pick<ProjectsService, 'get' | 'conversationsOf'>
  newId?: () => string
  t?: (key: MessageKey) => string
  now?: () => Date
}

export interface StatusAssign {
  projectId: string
  /** `null` quita el estado. */
  statusId: string | null
  folderIds: readonly string[]
  sessionIds: readonly string[]
  /** Además saca las sesiones de su carpeta y quita la favorita a todo. */
  detach?: boolean | undefined
}

export interface StatusesService {
  /** `null` = nunca activados en ese proyecto. */
  get(projectId: string): ProjectStatuses | null
  /** Guarda la configuración entera y devuelve la guardada. */
  set(projectId: string, input: ProjectStatuses): ProjectStatuses
  /** Asigna (o quita) el estado a carpetas y sesiones sueltas en una sola escritura. */
  assign(input: StatusAssign): void
}

export function createStatusesService(options: StatusesServiceOptions): StatusesService {
  const { store, projects } = options
  const newId = options.newId ?? randomUUID
  const t = options.t ?? ((key: MessageKey) => mainT(key))
  const now = (): string => (options.now?.() ?? new Date()).toISOString()

  function current(projectId: string): ProjectStatuses | null {
    return store.get().projectPrefs[projectId]?.statuses ?? null
  }

  return {
    get(projectId) {
      projects.get(projectId)
      return current(projectId)
    },

    set(projectId, input) {
      projects.get(projectId)
      const parsed = ProjectStatusesSchema.safeParse(input)
      if (!parsed.success) {
        throw new ProjectError('INVALID_ARGS', t('Los estados no son válidos.'))
      }
      const previous = current(projectId)
      const next: ProjectStatuses =
        parsed.data.enabled && !previous && parsed.data.items.length === 0
          ? { enabled: true, items: exampleStatuses(newId, t) }
          : parsed.data
      const kept = new Set(next.items.map((s) => s.id))
      const removed = new Set(
        (previous?.items ?? []).map((s) => s.id).filter((id) => !kept.has(id))
      )

      const state = store.get()
      const patch: {
        projectPrefs: typeof state.projectPrefs
        sessionFolders?: SessionFolder[]
        sessionMeta?: Record<string, SessionMeta>
      } = {
        projectPrefs: {
          ...state.projectPrefs,
          [projectId]: { ...state.projectPrefs[projectId], statuses: next }
        }
      }
      if (removed.size > 0) {
        patch.sessionFolders = state.sessionFolders.map((f) => {
          if (f.projectId !== projectId || !f.statusId || !removed.has(f.statusId)) return f
          const rest: SessionFolder = { ...f }
          delete rest.statusId
          return rest
        })
        // Los ids son uuid: un estado borrado solo puede estar en sesiones de este proyecto.
        let meta = state.sessionMeta
        const at = now()
        for (const [key, m] of Object.entries(meta)) {
          if (m.statusId && removed.has(m.statusId)) {
            meta = metaWith(meta, key, { statusId: null }, at)
          }
        }
        patch.sessionMeta = meta
      }
      store.set(patch)
      return next
    },

    assign({ projectId, statusId, folderIds, sessionIds, detach }) {
      projects.get(projectId)
      if (statusId !== null && !current(projectId)?.items.some((s) => s.id === statusId)) {
        throw new ProjectError('NOT_FOUND', t('Ese estado ya no existe.'))
      }
      const state = store.get()
      const folders = new Set(folderIds)
      const sessionFolders = state.sessionFolders.map((f) => {
        // Las archivadas no se clasifican: solo se arrastran desde «Activas».
        if (!folders.has(f.id) || f.projectId !== projectId || f.archived) return f
        const next: SessionFolder = { ...f }
        if (statusId) next.statusId = statusId
        else delete next.statusId
        if (detach) delete next.favorite
        return next
      })
      let sessionMeta = state.sessionMeta
      const at = now()
      for (const conversationId of projects.conversationsOf(sessionIds)) {
        sessionMeta = metaWith(
          sessionMeta,
          conversationId,
          { statusId, ...(detach ? { folderId: null, favorite: false } : {}) },
          at
        )
      }
      store.set({ sessionFolders, sessionMeta })
    }
  }
}

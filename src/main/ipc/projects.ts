import { ProjectError, type ProjectsService } from '../services/projects'
import { TranscriptReadError, type TranscriptService } from '../services/transcript'
import type { TranscriptFollower } from '../services/transcript-follower'
import type {
  ProjectRelocateCheck,
  ProjectRelocateResult,
  SessionMoveResult,
  SessionTrashResult
} from '../../shared/projects'
import { handle, IpcError } from './handle'
import { t } from '../i18n'

/** Traduce los rechazos previstos del servicio a errores IPC con su mensaje. */
async function guarded<T>(fn: () => T | Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (error) {
    if (error instanceof ProjectError) {
      throw new IpcError(
        error.code === 'INVALID_CWD' ? 'INVALID_CWD' : 'INVALID_ARGS',
        error.message
      )
    }
    if (error instanceof TranscriptReadError) throw new IpcError('INTERNAL', error.message)
    throw error
  }
}

/** Canales de proyectos y sesiones. */
export function registerProjectsIpc(
  service: ProjectsService,
  transcripts: TranscriptService,
  follower?: TranscriptFollower,
  trash?: (sessionIds: string[]) => Promise<SessionTrashResult>,
  move?: (sessionIds: string[], projectId: string) => Promise<SessionMoveResult>,
  relocate?: {
    check(id: string, path: string): Promise<ProjectRelocateCheck>
    run(id: string, path: string): Promise<ProjectRelocateResult>
  },
  /** Cambió el proyecto activo, su carpeta o sus carpetas de sesiones (vigilancia de specs). */
  onChanged?: () => void
): void {
  /** Tras un cambio que lo necesita, avisa; un fallo del aviso no afecta a la respuesta. */
  const changed = async <T>(fn: () => T | Promise<T>): Promise<T> => {
    const out = await fn()
    try {
      onChanged?.()
    } catch {
      // El aviso es secundario.
    }
    return out
  }
  handle('projects:list', () => service.list())
  handle('projects:import', ({ path }) => guarded(() => service.import(path)))
  handle('projects:importMany', ({ paths }) => guarded(() => service.importMany(paths)))
  handle('projects:remove', ({ id }) => changed(() => guarded(() => service.remove(id))))
  handle('projects:customize', (input) => guarded(() => service.customize(input)))
  handle('projects:relocateCheck', ({ id, path }) => {
    if (!relocate) throw new IpcError('INTERNAL', t('El índice no está disponible.'))
    return guarded(() => relocate.check(id, path))
  })
  handle('projects:relocate', ({ id, path }) => {
    if (!relocate) throw new IpcError('INTERNAL', t('El índice no está disponible.'))
    return changed(() => guarded(() => relocate.run(id, path)))
  })
  handle('projects:select', ({ id }) => changed(() => guarded(() => service.select(id))))
  handle('projects:active', () => service.active())
  handle('projects:discover', () => service.discover())
  handle('sessions:list', ({ projectId }) => service.sessions(projectId))
  handle('sessions:get', ({ sessionId }) => service.session(sessionId))
  handle('sessions:update', (patch) => guarded(() => service.update(patch)))
  handle('folders:list', ({ projectId }) => service.folders(projectId))
  handle('folders:create', (input) => guarded(() => service.createFolder(input)))
  handle('folders:update', (input) => guarded(() => service.updateFolder(input)))
  handle('folders:remove', ({ id }) => changed(() => service.removeFolder(id)))
  handle('sessions:trash', ({ sessionIds }) => {
    if (!trash) throw new IpcError('INTERNAL', t('El índice no está disponible.'))
    return trash(sessionIds)
  })
  handle('sessions:move', ({ sessionIds, projectId }) => {
    if (!move) throw new IpcError('INTERNAL', t('El índice no está disponible.'))
    return guarded(() => move(sessionIds, projectId))
  })
  handle('sessions:metaStats', () => service.metaStats())
  // Leer una sesión para el visor la deja seguida por esa ventana.
  handle('sessions:transcript', ({ sessionId }, event) =>
    guarded(() => transcripts.transcript(sessionId, event.sender.id))
  )
  handle('sessions:follow', ({ sessionId }, event) => {
    if (sessionId === null) follower?.untrack(event.sender.id)
  })
  handle('sessions:subagent', ({ sessionId, agentId }) =>
    guarded(() => transcripts.subagent(sessionId, agentId))
  )
}

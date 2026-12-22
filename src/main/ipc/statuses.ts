import { ProjectError } from '../services/projects'
import type { StatusesService } from '../services/statuses'
import { handle, IpcError } from './handle'

/** Traduce los rechazos previstos del servicio a errores IPC con su mensaje. */
function guarded<T>(fn: () => T): T {
  try {
    return fn()
  } catch (error) {
    if (error instanceof ProjectError) {
      throw new IpcError(error.code === 'NOT_FOUND' ? 'NOT_FOUND' : 'INVALID_ARGS', error.message)
    }
    throw error
  }
}

/** Canales de los estados de carpetas y sesiones. */
export function registerStatusesIpc(service: StatusesService): void {
  handle('statuses:get', ({ projectId }) => guarded(() => service.get(projectId)))
  handle('statuses:set', ({ projectId, statuses }) =>
    guarded(() => service.set(projectId, statuses))
  )
  handle('statuses:assign', (input) => guarded(() => service.assign(input)))
}

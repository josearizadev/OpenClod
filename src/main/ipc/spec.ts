import { BrowserWindow } from 'electron'
import { ProjectError } from '../services/projects'
import { SpecError, type SpecEvent, type SpecService } from '../services/spec-service'
import { handle, IpcError } from './handle'

/** Traduce los rechazos previstos de los servicios a errores IPC con su mensaje. */
async function guarded<T>(fn: () => T | Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (error) {
    if (error instanceof SpecError) throw new IpcError(error.code, error.message)
    if (error instanceof ProjectError) {
      throw new IpcError(error.code === 'NOT_FOUND' ? 'NOT_FOUND' : 'INVALID_ARGS', error.message)
    }
    throw error
  }
}

/** Avisa a todas las ventanas de la app de un cambio en las specs. */
export function emitSpecEvent(event: SpecEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.webContents.isDestroyed()) win.webContents.send(event.channel, event.payload)
  }
}

/** Canales del modo SDD. zod valida cada entrada en `handle`; las rutas las comprueba el servicio. */
export function registerSpecIpc(service: SpecService): void {
  handle('spec:read', ({ folderId }) => guarded(() => service.read(folderId)))
  handle('spec:candidates', ({ projectId }) => guarded(() => service.candidates(projectId)))
  handle('spec:createFolder', ({ projectId, dir }) =>
    guarded(() => service.createFolder(projectId, dir))
  )
  handle('spec:relink', ({ folderId, dir }) => guarded(() => service.relink(folderId, dir)))
  handle('spec:nextNumber', ({ projectId }) => guarded(() => service.nextNumber(projectId)))
}

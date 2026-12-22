import { BrowserWindow, shell } from 'electron'
import { ProjectError } from '../services/projects'
import { SpecError, type SpecEvent, type SpecService } from '../services/spec-service'
import { SpecStoreError, type SpecStore } from '../services/spec-store'
import type { Project } from '../../shared/types'
import { t } from '../i18n'
import { handle, IpcError } from './handle'

/** Traduce los rechazos previstos de los servicios a errores IPC con su mensaje. */
async function guarded<T>(fn: () => T | Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (error) {
    if (error instanceof SpecError || error instanceof SpecStoreError) {
      throw new IpcError(error.code, error.message)
    }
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
export function registerSpecIpc(
  service: SpecService,
  store: SpecStore,
  deps: {
    project: (projectId: string) => Project
    /** Tras cambiar la raíz del almacén: hay que vigilar otras carpetas. */
    onRootChanged: () => void
  }
): void {
  const place = (flag: 'app' | undefined): 'app' | 'project' => (flag === 'app' ? 'app' : 'project')
  handle('spec:read', ({ folderId }) => guarded(() => service.read(folderId)))
  handle('spec:candidates', ({ projectId }) => guarded(() => service.candidates(projectId)))
  handle('spec:createFolder', ({ projectId, dir, store: flag }) =>
    guarded(() => service.createFolder(projectId, dir, place(flag)))
  )
  handle('spec:relink', ({ folderId, dir, store: flag }) =>
    guarded(() => service.relink(folderId, dir, place(flag)))
  )
  handle('spec:nextNumber', ({ projectId }) => guarded(() => service.nextNumber(projectId)))
  handle('spec:copyToStore', ({ folderId }) => guarded(() => service.copyToStore(folderId)))

  handle('specStore:info', () => store.info())
  handle('specStore:hasSpecs', () => store.hasSpecs())
  handle('specStore:orphans', () => store.orphans())
  handle('specStore:setRoot', ({ root, move }) =>
    guarded(async () => {
      const result = await store.setRoot(root, move)
      deps.onRootChanged()
      return result
    })
  )
  handle('specStore:trash', ({ names }) => guarded(() => store.trash(names)))
  handle('specStore:open', ({ projectId }) =>
    guarded(async () => {
      const dir = projectId
        ? await service.specsRoot(deps.project(projectId), 'app', true)
        : (await store.info()).available
          ? store.root()
          : null
      if (!dir) throw new IpcError('NOT_FOUND', t('No se encontró la carpeta'))
      const error = await shell.openPath(dir)
      if (error) throw new IpcError('INTERNAL', t('No se pudo abrir: {error}', { error }))
    })
  )
}

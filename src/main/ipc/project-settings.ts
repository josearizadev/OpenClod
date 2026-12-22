import type { AppProjectPrefs } from '../../shared/project-settings'
import { DEFAULT_SPECS_DIR, isSafeRelativeDir, type SpecPlace } from '../../shared/spec'
import type { AppStore } from '../services/app-store'
import { FileAccessError, resolveRoot, type RootDeps } from '../services/file-access'
import { logger } from '../services/logger'
import {
  ProjectSettingsError,
  withChromePref,
  withSpecsDirPref,
  withSpecsLocationPref,
  readProjectSettings,
  writeProjectSettings
} from '../services/project-settings'
import { handle, IpcError } from './handle'
import { t } from '../i18n'

/** Traduce los rechazos previstos a errores IPC con su mensaje. */
async function guarded<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (error) {
    if (error instanceof FileAccessError) throw new IpcError(error.code, error.message)
    if (error instanceof ProjectSettingsError) throw new IpcError('INVALID_ARGS', error.message)
    throw error
  }
}

export interface ProjectSettingsIpcDeps extends RootDeps {
  store: AppStore
  /** Sitio efectivo de las specs nuevas del proyecto. */
  specsLocation: (projectId: string) => SpecPlace
  /** Subcarpeta del proyecto en el almacén, si existe. */
  specsStorePath: (projectId: string) => Promise<string | null>
  /** Cambió la carpeta de specs de un proyecto: hay que vigilar otra. */
  onSpecsDirChanged?: (projectId: string) => void
}

/** Canales de los ajustes del proyecto. */
export function registerProjectSettingsIpc(deps: ProjectSettingsIpcDeps): void {
  const prefsOf = async (projectId: string): Promise<AppProjectPrefs> => {
    const prefs = deps.store.get().projectPrefs[projectId]
    const specsDir = prefs?.specsDir
    return {
      chrome: prefs?.chrome ?? false,
      specsDir: specsDir && isSafeRelativeDir(specsDir) ? specsDir : DEFAULT_SPECS_DIR,
      specsLocation: prefs?.specsLocation ?? null,
      specsEffective: deps.specsLocation(projectId),
      specsStorePath: await deps.specsStorePath(projectId).catch(() => null)
    }
  }
  const checkProject = (projectId: string): void => {
    if (!deps.store.get().projects.some((p) => p.id === projectId))
      throw new IpcError('NOT_FOUND', t('El proyecto ya no existe'))
  }

  handle('projectSettings:read', ({ projectId }) =>
    guarded(async () =>
      readProjectSettings(
        await resolveRoot({ projectId }, deps),
        deps.claudeDir(),
        await prefsOf(projectId)
      )
    )
  )

  handle('projectSettings:write', ({ projectId, expectedHash, ...patch }) =>
    guarded(async () => {
      const result = await writeProjectSettings(
        await resolveRoot({ projectId }, deps),
        deps.claudeDir(),
        patch,
        expectedHash,
        await prefsOf(projectId)
      )
      if (result.ok) logger.info('project-settings', 'Ajustes del proyecto guardados')
      return result
    })
  )

  handle('projectSettings:setChrome', ({ projectId, enabled }) => {
    checkProject(projectId)
    const state = deps.store.get()
    deps.store.set({ projectPrefs: withChromePref(state.projectPrefs, projectId, enabled) })
  })

  // zod ya rechaza rutas absolutas, con unidad o con `..`; los enlaces que salgan del proyecto
  // se descartan al usarla (la carpeta de specs se resuelve con su ruta real).
  handle('projectSettings:setSpecsDir', ({ projectId, specsDir }) => {
    checkProject(projectId)
    const state = deps.store.get()
    deps.store.set({ projectPrefs: withSpecsDirPref(state.projectPrefs, projectId, specsDir) })
    logger.info('project-settings', 'Carpeta de specs cambiada')
    deps.onSpecsDirChanged?.(projectId)
  })

  handle('projectSettings:setSpecsLocation', ({ projectId, location }) => {
    checkProject(projectId)
    const state = deps.store.get()
    deps.store.set({
      projectPrefs: withSpecsLocationPref(state.projectPrefs, projectId, location)
    })
    logger.info('project-settings', 'Sitio de las specs cambiado')
    deps.onSpecsDirChanged?.(projectId)
  })
}

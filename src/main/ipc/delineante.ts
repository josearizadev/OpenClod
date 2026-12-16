import { BrowserWindow } from 'electron'
import type { Locale } from '../../shared/i18n'
import type { DelineanteProjectConfig } from '../../shared/local-ai'
import type { AppStore } from '../services/app-store'
import { logger } from '../services/logger'
import { resolveAttachments } from '../services/local-ai/attachments'
import { suggest } from '../services/local-ai/checks'
import {
  checksConfirmed,
  DelineanteError,
  projectDelineante,
  restoreTemplate,
  saveChecks,
  seededTemplates,
  withProjectDelineante
} from '../services/local-ai/config'
import type { DelineanteEvents, DelineanteService } from '../services/local-ai/delineante-service'
import { SecretsError } from '../services/local-ai/secrets'
import { handle, IpcError } from './handle'
import { t } from '../i18n'

/** Traduce los rechazos previstos a errores IPC con su código y su mensaje. */
export async function guarded<T>(fn: () => T | Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (error) {
    if (error instanceof DelineanteError) throw new IpcError(error.code, error.message)
    if (error instanceof SecretsError) throw new IpcError('NO_SAFE_STORAGE', error.message)
    throw error
  }
}

/** Avisa a todas las ventanas de la app de un cambio del Delineante. */
export function emitDelineanteEvent<C extends keyof DelineanteEvents>(
  channel: C,
  payload: DelineanteEvents[C]
): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.webContents.isDestroyed()) win.webContents.send(channel, payload)
  }
}

export interface DelineanteIpcDeps {
  store: AppStore
  service: DelineanteService
  locale: () => Locale
  /** Carpeta de Claude Code: de ahí no se adjunta nada. */
  claudeDir: () => string
  /** Carpeta real del proyecto; lanza si ya no existe. */
  projectRoot: (projectId: string) => Promise<string>
}

/** Canales `delineante:*`: configuración del proyecto y encargos de Paula. */
export function registerDelineanteIpc(deps: DelineanteIpcDeps): void {
  const { store, service } = deps

  const checkProject = (projectId: string): void => {
    if (!store.get().projects.some((p) => p.id === projectId))
      throw new IpcError('NOT_FOUND', t('El proyecto ya no existe'))
  }

  /* ── Configuración del proyecto ── */

  handle('delineante:projectConfig', async ({ projectId }): Promise<DelineanteProjectConfig> => {
    checkProject(projectId)
    const state = store.get()
    let delineante = projectDelineante(state, projectId)
    const seeded = seededTemplates(delineante, deps.locale())
    if (seeded.seeded) {
      delineante = { ...delineante, templates: seeded.templates }
      store.set({
        projectPrefs: withProjectDelineante(state.projectPrefs, projectId, delineante)
      })
      logger.info('delineante', 'Plantillas de serie sembradas')
    }
    const checks = delineante.checks ?? []
    let suggested: DelineanteProjectConfig['suggested'] = []
    if (checks.length === 0) {
      suggested = await deps
        .projectRoot(projectId)
        .then(suggest)
        .catch(() => [])
    }
    return {
      templates: seeded.templates,
      checks,
      checksConfirmed: checksConfirmed(delineante),
      suggested
    }
  })

  handle('delineante:saveTemplates', ({ projectId, templates }) => {
    checkProject(projectId)
    const state = store.get()
    const delineante = { ...projectDelineante(state, projectId), templates }
    store.set({ projectPrefs: withProjectDelineante(state.projectPrefs, projectId, delineante) })
    return templates
  })

  handle('delineante:restoreTemplate', ({ projectId, builtin }) =>
    guarded(() => {
      checkProject(projectId)
      const state = store.get()
      const current = projectDelineante(state, projectId)
      const templates = restoreTemplate(
        seededTemplates(current, deps.locale()).templates,
        builtin,
        deps.locale()
      )
      store.set({
        projectPrefs: withProjectDelineante(state.projectPrefs, projectId, {
          ...current,
          templates
        })
      })
      return templates
    })
  )

  handle('delineante:saveChecks', ({ projectId, checks, confirm }) => {
    checkProject(projectId)
    const state = store.get()
    const delineante = saveChecks(projectDelineante(state, projectId), checks, confirm)
    store.set({ projectPrefs: withProjectDelineante(state.projectPrefs, projectId, delineante) })
    if (confirm) logger.info('delineante', 'Comandos de comprobación confirmados')
    return { checks, checksConfirmed: checksConfirmed(delineante) }
  })

  /* ── Encargos ── */

  handle('delineante:create', (input) =>
    guarded(async () =>
      service.create(await resolveAttachments(input, { claudeDir: deps.claudeDir() }))
    )
  )
  handle('delineante:list', ({ projectId, ...filter }) => service.list(projectId, filter))
  handle('delineante:get', ({ projectId, jobId }) => guarded(() => service.get(projectId, jobId)))
  handle('delineante:diff', ({ projectId, jobId, path }) =>
    guarded(() => service.diff(projectId, jobId, path))
  )
  handle('delineante:stop', ({ jobId }) => guarded(() => service.stop(jobId)))
  handle('delineante:dequeue', ({ jobId }) => guarded(() => service.dequeue(jobId)))
  handle('delineante:reorder', ({ projectId, jobIds }) => service.reorder(projectId, jobIds))
  handle('delineante:accept', ({ projectId, jobId, paths }) =>
    guarded(() => service.accept(projectId, jobId, paths))
  )
  handle('delineante:reject', ({ projectId, jobId, paths, force }) =>
    guarded(() => service.reject(projectId, jobId, paths, force))
  )
  handle('delineante:correct', ({ projectId, jobId, feedback }) =>
    guarded(() => service.correct(projectId, jobId, feedback))
  )
  handle('delineante:freeMemory', ({ jobId, free }) => service.freeMemory(jobId, free))
  handle('delineante:status', () => service.status())
}

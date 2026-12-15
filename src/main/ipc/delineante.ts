import { randomUUID } from 'node:crypto'
import { BrowserWindow } from 'electron'
import type { Locale } from '../../shared/i18n'
import type { ConnectionProfile, DelineanteProjectConfig } from '../../shared/local-ai'
import type { AppStore } from '../services/app-store'
import { logger } from '../services/logger'
import { resolveAttachments } from '../services/local-ai/attachments'
import { suggest } from '../services/local-ai/checks'
import {
  checksConfirmed,
  DelineanteError,
  deleteConnection,
  projectDelineante,
  restoreTemplate,
  saveAgent,
  saveChecks,
  saveConnection,
  seededTemplates,
  setHasKey,
  withAgent,
  withProjectDelineante
} from '../services/local-ai/config'
import type { DelineanteEvents, DelineanteService } from '../services/local-ai/delineante-service'
import { discover } from '../services/local-ai/discovery'
import { listModels } from '../services/local-ai/openai-client'
import { testProfile } from '../services/local-ai/profile-test'
import { SecretsError, type Secrets } from '../services/local-ai/secrets'
import { serverPresets } from '../services/local-ai/server-presets'
import { normalizeBaseUrl } from '../../shared/local-ai'
import { handle, IpcError } from './handle'
import { t } from '../i18n'

/** Traduce los rechazos previstos a errores IPC con su código y su mensaje. */
async function guarded<T>(fn: () => T | Promise<T>): Promise<T> {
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
  secrets: Secrets
  locale: () => Locale
  /** Carpeta de Claude Code: de ahí no se adjunta nada. */
  claudeDir: () => string
  /** Carpeta real del proyecto; lanza si ya no existe. */
  projectRoot: (projectId: string) => Promise<string>
  /** Cambió un perfil o el Delineante: vuelve a sondear el servidor. */
  onProfileChanged: () => void
}

/** Canales `localAi:*` (perfiles) y `delineante:*` (configuración del proyecto y encargos). */
export function registerDelineanteIpc(deps: DelineanteIpcDeps): void {
  const { store, service, secrets } = deps

  const checkProject = (projectId: string): void => {
    if (!store.get().projects.some((p) => p.id === projectId))
      throw new IpcError('NOT_FOUND', t('El proyecto ya no existe'))
  }
  const findConnection = (id: string): ConnectionProfile => {
    const connection = store.get().localAi.connections.find((c) => c.id === id)
    if (!connection) throw new IpcError('NOT_FOUND', t('El perfil de conexión ya no existe.'))
    return connection
  }

  /* ── IA local ── */

  handle('localAi:get', () => {
    const state = store.get()
    const ensured = withAgent(state.localAi, randomUUID)
    if (ensured.created) store.set({ localAi: ensured.localAi })
    // `hasKey` según lo que hay de verdad en `keys.json`.
    const connections = ensured.localAi.connections.map((c) => ({
      ...c,
      hasKey: secrets.has(c.id)
    }))
    return {
      connections,
      agent: ensured.agent,
      presets: serverPresets(),
      safeStorage: secrets.available()
    }
  })

  handle('localAi:saveConnection', (input) =>
    guarded(() => {
      const state = store.get()
      const result = saveConnection(state.localAi, input, secrets.has(input.id))
      store.set({ localAi: result.localAi })
      logger.info('local-ai', 'Perfil de conexión guardado')
      deps.onProfileChanged()
      return result.connection
    })
  )

  handle('localAi:deleteConnection', ({ id }) =>
    guarded(() => {
      store.set({ localAi: deleteConnection(store.get().localAi, id) })
      secrets.delete(id)
      logger.info('local-ai', 'Perfil de conexión eliminado')
      deps.onProfileChanged()
    })
  )

  handle('localAi:setKey', ({ id, key }) =>
    guarded(() => {
      findConnection(id)
      if (key === null) secrets.delete(id)
      else secrets.set(id, key)
      const hasKey = secrets.has(id)
      store.set({ localAi: setHasKey(store.get().localAi, id, hasKey) })
      // Solo el hecho, nunca la clave.
      logger.info('local-ai', hasKey ? 'Clave guardada' : 'Clave quitada')
      deps.onProfileChanged()
      return { hasKey }
    })
  )

  handle('localAi:discover', () => discover())

  handle('localAi:models', async ({ baseUrl, connectionId }) => {
    const apiKey = connectionId ? secrets.get(connectionId) : null
    const result = await listModels({ baseUrl: normalizeBaseUrl(baseUrl), apiKey })
    return result.ok ? result.models.map((m) => m.id) : []
  })

  handle('localAi:test', ({ connectionId }) => {
    const connection = findConnection(connectionId)
    return testProfile(connection, {
      apiKey: connection.hasKey ? secrets.get(connection.id) : null
    })
  })

  handle('localAi:saveAgent', (agent) =>
    guarded(() => {
      store.set({ localAi: saveAgent(store.get().localAi, agent) })
      logger.info('local-ai', 'Delineante guardado')
      deps.onProfileChanged()
      return agent
    })
  )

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
  handle('delineante:status', () => service.status())
}

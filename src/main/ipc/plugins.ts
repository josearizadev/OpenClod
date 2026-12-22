import { isAbsolute } from 'node:path'
import { marketplaceSourceKind } from '../../shared/plugins'
import { checkCwd } from '../services/chat/claude-runtime'
import { FileAccessError, resolveRoot, type RootDeps } from '../services/file-access'
import { PluginError } from '../services/plugins/plugin-cli'
import type { PluginService } from '../services/plugins/plugin-service'
import { handle, IpcError } from './handle'
import { t } from '../i18n'

/** Traduce los rechazos previstos a errores IPC con su mensaje. */
async function guarded<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (error) {
    if (error instanceof PluginError) throw new IpcError(error.code, error.message)
    if (error instanceof FileAccessError) throw new IpcError(error.code, error.message)
    throw error
  }
}

export type PluginsIpcDeps = Pick<RootDeps, 'projectPath' | 'claudeDir'>

/**
 * Origen de `marketplace add` ya validado por zod; una ruta local tiene que existir y no estar
 * dentro de la carpeta de Claude Code. Devuelve el texto que se pasa al CLI.
 */
export async function checkMarketplaceSource(source: string, claudeDir: string): Promise<string> {
  const kind = marketplaceSourceKind(source)
  if (!kind) throw new IpcError('INVALID_ARGS', t('Ese origen de marketplace no es válido'))
  if (kind !== 'path') return source
  if (!isAbsolute(source))
    throw new IpcError('INVALID_ARGS', t('Ese origen de marketplace no es válido'))
  const checked = await checkCwd(source, claudeDir)
  if (!checked.ok) {
    throw new IpcError(
      'INVALID_ARGS',
      checked.reason === 'claude-dir'
        ? t('No se puede usar la carpeta de Claude Code como marketplace')
        : t('Esa carpeta no existe')
    )
  }
  return checked.path
}

/** Canales de los plugins. El renderer solo envía ids; la carpeta del proyecto la pone el main. */
export function registerPluginsIpc(service: PluginService, deps: PluginsIpcDeps): void {
  const projectCwd = (projectId: string): Promise<string> =>
    resolveRoot({ projectId }, { ...deps, sessionCwd: () => null })

  handle('plugins:installed', () => guarded(() => service.installed()))
  handle('plugins:available-page', (input) => guarded(() => service.availablePage(input)))
  handle('plugins:inventory', ({ id }) => guarded(() => service.inventory(id)))
  handle('plugins:options', ({ id }) => guarded(() => service.options(id)))
  handle('plugins:install', ({ id, acceptSha }) => guarded(() => service.install(id, acceptSha)))
  handle('plugins:update', ({ id, acceptSha }) => guarded(() => service.update(id, acceptSha)))
  handle('plugins:uninstall', ({ id, keepData }) => guarded(() => service.uninstall(id, keepData)))
  handle('plugins:set-enabled', ({ id, enabled, projectId }) =>
    guarded(async () =>
      service.setEnabled(id, enabled, projectId ? await projectCwd(projectId) : undefined)
    )
  )
  handle('plugins:project', ({ projectId }) =>
    guarded(async () => service.forProject(await projectCwd(projectId)))
  )
  handle('plugins:marketplaces', () => guarded(() => service.marketplaces()))
  handle('plugins:marketplace-add', ({ source }) =>
    guarded(async () =>
      service.addMarketplace(await checkMarketplaceSource(source, deps.claudeDir()))
    )
  )
  handle('plugins:marketplace-remove', ({ name }) => guarded(() => service.removeMarketplace(name)))
  handle('plugins:marketplace-update', ({ name }) => guarded(() => service.updateMarketplace(name)))
}

import type { AppUpdater } from '../services/updater'
import { handle } from './handle'

/** Actualizaciones: estado, búsqueda a mano, omitir una versión y reinicio para instalar. */
export function registerUpdateIpc(updater: AppUpdater, opts: { restart: () => void }): void {
  handle('update:status', () => updater.status())
  handle('update:check', () => updater.check())
  handle('update:skip', ({ version }) => updater.skip(version))
  handle('update:install', () => opts.restart())
}

import type { DiscoveredServer, ServerKind } from '../../../shared/local-ai'
import { listModels } from './openai-client'
import { kindFromOwner, presetPorts } from './server-presets'

/**
 * «Buscar servidores»: prueba en paralelo los puertos de las plantillas en este equipo y devuelve
 * los que responden como un servidor compatible con OpenAI, con sus modelos.
 */

const DISCOVERY_TIMEOUT_MS = 800

export interface DiscoverOptions {
  /** Por defecto, los puertos de las plantillas en `127.0.0.1`. */
  candidates?: { kind: ServerKind; baseUrl: string }[]
  timeoutMs?: number
}

export async function discover(options: DiscoverOptions = {}): Promise<DiscoveredServer[]> {
  const candidates =
    options.candidates ??
    presetPorts().map(({ kind, port }) => ({ kind, baseUrl: `http://127.0.0.1:${port}` }))
  const timeoutMs = options.timeoutMs ?? DISCOVERY_TIMEOUT_MS
  const found = await Promise.all(
    candidates.map(async ({ kind, baseUrl }): Promise<DiscoveredServer | null> => {
      const result = await listModels({ baseUrl }, { timeoutMs })
      if (!result.ok) return null
      // El puerto puede estar ocupado por otro servidor conocido: manda `owned_by`.
      const owned = kindFromOwner(result.models.map((m) => m.ownedBy))
      return { kind: owned ?? kind, baseUrl, models: result.models.map((m) => m.id) }
    })
  )
  return found.filter((server): server is DiscoveredServer => server !== null)
}

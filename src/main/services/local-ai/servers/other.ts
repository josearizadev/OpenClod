import type { OtherServer } from '../../../../shared/local-ai'
import { t } from '../../../i18n'
import { chatStream, listModels, type Endpoint } from '../openai-client'
import type {
  LoadedModel,
  LoadResult,
  ServerAdapter,
  ServerModel,
  ServerStatus,
  StartResult
} from './types'

/**
 * «Otro servidor compatible» (llama.cpp, vLLM…): solo `/v1/models` y `chatStream`. OpenClod no lo
 * enciende, ni carga ni libera modelos; la memoria de trabajo es la que el usuario escribió a mano
 * y «¿cabe?» no se sabe.
 */

const DETECT_TIMEOUT_MS = 800

export interface OtherDeps {
  /** Configuración actual del servidor; `undefined` si se ha borrado. */
  config: () => OtherServer | undefined
  /** Clave del servidor, descifrada justo antes de usarla. */
  apiKey?: () => string | null
}

export function createOtherAdapter(id: string, deps: OtherDeps): ServerAdapter {
  function endpoint(): Endpoint | null {
    const config = deps.config()
    return config ? { baseUrl: config.baseUrl, apiKey: deps.apiKey?.() ?? null } : null
  }

  async function models(timeoutMs?: number): Promise<string[] | null> {
    const target = endpoint()
    if (!target) return null
    const result = await listModels(target, timeoutMs ? { timeoutMs } : {})
    return result.ok ? result.models.map((model) => model.id) : null
  }

  return {
    id,
    kind: 'other',

    async detect(): Promise<ServerStatus> {
      return {
        installed: true,
        running: (await models(DETECT_TIMEOUT_MS)) !== null,
        outdated: false
      }
    },

    async start(): Promise<StartResult> {
      if ((await models(DETECT_TIMEOUT_MS)) !== null) return { ok: true }
      return {
        ok: false,
        reason: t('{name} no responde. Enciéndelo a mano y pulsa Reintentar.', {
          name: deps.config()?.name ?? id
        })
      }
    },

    async listModels(): Promise<ServerModel[]> {
      return ((await models()) ?? []).map((key) => ({
        key,
        name: key,
        bytes: null,
        maxContext: null,
        toolsHint: null
      }))
    },

    loaded: async (): Promise<LoadedModel[]> => [],
    estimate: async (): Promise<number | null> => null,
    load: async (): Promise<LoadResult> => ({ ok: true }),
    unload: async (): Promise<void> => undefined,

    chat(key) {
      return {
        endpoint: endpoint() ?? { baseUrl: '', apiKey: null },
        chat: chatStream,
        model: key
      }
    },

    fixedContext: () => deps.config()?.contextTokens ?? null
  }
}

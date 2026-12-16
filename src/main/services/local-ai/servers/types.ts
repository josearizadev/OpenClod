import type { ServerId, ServerKindV2 } from '../../../../shared/local-ai'
import type {
  ChatOptions,
  ChatRequest,
  ChatResponse,
  ClientResult,
  Endpoint
} from '../openai-client'

/**
 * Interfaz común de los servidores de modelos (LM Studio, Ollama y «otro»). Ninguna función
 * lanza: los fallos vuelven como resultado o se registran.
 */

/** La firma de `chatStream`: la cumplen el cliente compatible con OpenAI y el de Ollama. */
export type ChatFn = (
  endpoint: Endpoint,
  request: ChatRequest,
  options: ChatOptions
) => Promise<ClientResult<ChatResponse>>

/** Modelo instalado en el servidor que sirve para conversar (sin los de *embedding*). */
export interface ServerModel {
  key: string
  /** Nombre para mostrar; si el servidor no lo da, la clave. */
  name: string
  /** Tamaño del archivo; `null` si el servidor no lo da. */
  bytes: number | null
  /** Memoria de trabajo máxima del modelo; `null` si no se sabe. */
  maxContext: number | null
  /** `false` = el servidor dice que no está preparado para herramientas; `null` = no lo dice. */
  toolsHint: boolean | null
}

export interface LoadedModel {
  key: string
  /** Identificador de la instancia en el servidor (LM Studio); si no tiene, la clave. */
  instanceId: string
  /** Memoria de trabajo real con la que está cargado. */
  contextTokens: number
  /** Lo cargó OpenClod. */
  owned: boolean
  bytes: number | null
}

export interface ServerStatus {
  installed: boolean
  running: boolean
  /** Responde, pero sin lo que OpenClod necesita (LM Studio < 0.4.0). */
  outdated: boolean
}

/** `reason` ya traducido, en lenguaje claro. */
export type StartResult = { ok: true } | { ok: false; reason: string }
export type LoadResult = { ok: true } | { ok: false; reason: string }

export interface ServerAdapter {
  readonly id: ServerId
  readonly kind: ServerKindV2
  detect(): Promise<ServerStatus>
  /** Enciende y espera a que responda (≤ 30 s). */
  start(signal?: AbortSignal): Promise<StartResult>
  listModels(): Promise<ServerModel[]>
  loaded(): Promise<LoadedModel[]>
  /** Bytes que necesita el modelo con `contextTokens`; `null` si no se puede saber. */
  estimate(model: ServerModel, contextTokens: number): Promise<number | null>
  /** Carga como propio, con liberación a los `idleS` sin uso (0 = nunca). */
  load(key: string, contextTokens: number, idleS: number, signal?: AbortSignal): Promise<LoadResult>
  /** Libera las instancias propias o las ajenas de `key`. */
  unload(key: string, which: 'owned' | 'foreign'): Promise<void>
  /** Punto de chat ya listo: endpoint, función con la firma de `chatStream` y modelo que pedir. */
  chat(key: string, idleS: number): { endpoint: Endpoint; chat: ChatFn; model: string }
  /** `other`: memoria de trabajo escrita a mano; LM Studio y Ollama: `null`. */
  fixedContext(): number | null
}

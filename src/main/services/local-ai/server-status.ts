import { listModels, type Endpoint } from './openai-client'

/**
 * Si el servidor del Delineante está encendido, para la píldora de la cabecera. Se sondea cada
 * 30 s mientras la ventana tiene el foco; quien lo usa llama a `refresh()` al guardar el perfil,
 * al recuperar el foco o tras un error de conexión.
 */

export type ServerState = 'unconfigured' | 'offline' | 'online'

export interface ServerStatusOptions {
  /** Servidor del perfil del Delineante; `null` si no hay perfil válido. */
  target: () => Endpoint | null
  focused: () => boolean
  onChange: (state: ServerState) => void
  intervalMs?: number
  /** Repite `fn` cada `ms`; devuelve cómo cancelarlo. */
  schedule?: (fn: () => void, ms: number) => () => void
  /** Por defecto, `/v1/models` responde. */
  probe?: (endpoint: Endpoint) => Promise<boolean>
}

export interface ServerStatus {
  current(): ServerState
  refresh(): Promise<ServerState>
  start(): void
  stop(): void
}

const INTERVAL_MS = 30_000

function every(fn: () => void, ms: number): () => void {
  const handle = setInterval(fn, ms)
  handle.unref?.()
  return () => clearInterval(handle)
}

async function defaultProbe(endpoint: Endpoint): Promise<boolean> {
  return (await listModels(endpoint)).ok
}

export function createServerStatus(options: ServerStatusOptions): ServerStatus {
  const schedule = options.schedule ?? every
  const probe = options.probe ?? defaultProbe
  let state: ServerState = 'unconfigured'
  let generation = 0
  let cancel: (() => void) | null = null

  function set(next: ServerState): void {
    if (next === state) return
    state = next
    options.onChange(next)
  }

  async function refresh(): Promise<ServerState> {
    // Si se pide otra comprobación mientras tanto (perfil guardado), gana la última.
    const mine = ++generation
    const endpoint = options.target()
    let next: ServerState = 'unconfigured'
    if (endpoint) {
      try {
        next = (await probe(endpoint)) ? 'online' : 'offline'
      } catch {
        next = 'offline'
      }
    }
    if (mine === generation) set(next)
    return state
  }

  return {
    current: () => state,
    refresh,
    start() {
      if (cancel) return
      cancel = schedule(() => {
        if (options.focused()) void refresh()
      }, options.intervalMs ?? INTERVAL_MS)
      void refresh()
    },
    stop() {
      cancel?.()
      cancel = null
      generation++
    }
  }
}

import {
  isLocalUrl,
  normalizeBaseUrl,
  type Brain,
  type IdleUnloadMinutes,
  type LocalAiState,
  type OtherServer,
  type PaulaSettings,
  type SaveServerInput,
  type ServerId
} from '../../../shared/local-ai'
import { t } from '../../i18n'
import { DelineanteError } from './config'

/**
 * Paula, sus cerebros y sus servidores en `state.json`. Funciones puras sobre `localAi`: quien las
 * usa guarda el resultado. Las claves nunca pasan por aquí; solo `hasKey`.
 */

export const MAX_BRAINS = 20
export const MAX_OTHER_SERVERS = 10

/** «Apodo · Etiqueta», o solo el apodo sin etiqueta. */
export function brainLabel(brain: Pick<Brain, 'nickname' | 'tag'>): string {
  const tag = brain.tag.trim()
  return tag ? `${brain.nickname} · ${tag}` : brain.nickname
}

export function serverExists(localAi: LocalAiState, server: ServerId): boolean {
  return (
    server === 'lmstudio' ||
    server === 'ollama' ||
    localAi.servers.others.some((other) => other.id === server)
  )
}

/**
 * Cerebro para un encargo: el pedido o, sin pedirlo, el último usado y, si ya no existe, el
 * primero. `null` si no hay ninguno o el pedido ya no existe.
 */
export function resolveBrain(localAi: LocalAiState, brainId?: string): Brain | null {
  const { brains } = localAi
  if (brainId) return brains.find((brain) => brain.id === brainId) ?? null
  return brains.find((brain) => brain.id === localAi.lastBrainId) ?? brains[0] ?? null
}

/**
 * Crea o reemplaza un cerebro. Conserva el resultado de la prueba si no cambia el modelo. El
 * primero que se añade queda como último usado.
 */
export function saveBrain(
  localAi: LocalAiState,
  input: Omit<Brain, 'tools'>
): { localAi: LocalAiState; brain: Brain } {
  if (!serverExists(localAi, input.server)) {
    throw new DelineanteError('NOT_FOUND', t('El servidor de este cerebro ya no existe.'))
  }
  const previous = localAi.brains.find((brain) => brain.id === input.id)
  if (!previous && localAi.brains.length >= MAX_BRAINS) {
    throw new DelineanteError('INVALID_ARGS', t('Como mucho, {n} cerebros.', { n: MAX_BRAINS }))
  }
  const brain: Brain = { ...input }
  if (previous?.tools && previous.server === input.server && previous.model === input.model) {
    brain.tools = previous.tools
  }
  const brains = previous
    ? localAi.brains.map((item) => (item.id === brain.id ? brain : item))
    : [...localAi.brains, brain]
  const lastBrainId = brains.some((item) => item.id === localAi.lastBrainId)
    ? localAi.lastBrainId
    : brain.id
  return { localAi: { ...localAi, brains, lastBrainId }, brain }
}

/** Resultado de la prueba de herramientas. */
export function setBrainTools(
  localAi: LocalAiState,
  id: string,
  tools: 'ok' | 'failed'
): LocalAiState {
  return {
    ...localAi,
    brains: localAi.brains.map((brain) => (brain.id === id ? { ...brain, tools } : brain))
  }
}

/** Quita el cerebro; si era el último usado, pasa a serlo el primero que quede. */
export function deleteBrain(localAi: LocalAiState, id: string): LocalAiState {
  const brains = localAi.brains.filter((brain) => brain.id !== id)
  const lastBrainId =
    localAi.lastBrainId === id || !brains.some((brain) => brain.id === localAi.lastBrainId)
      ? (brains[0]?.id ?? null)
      : localAi.lastBrainId
  return { ...localAi, brains, lastBrainId }
}

export function setLastBrain(localAi: LocalAiState, id: string): LocalAiState {
  return localAi.lastBrainId === id ? localAi : { ...localAi, lastBrainId: id }
}

export function savePaula(localAi: LocalAiState, paula: PaulaSettings): LocalAiState {
  return { ...localAi, paula: { ...paula, allowedDirs: [...new Set(paula.allowedDirs)] } }
}

export function setIdle(localAi: LocalAiState, minutes: IdleUnloadMinutes): LocalAiState {
  return { ...localAi, idleUnloadMin: minutes }
}

/**
 * Dirección normalizada; rechaza una que no sea de este equipo si el usuario no ha aceptado el
 * aviso. Devuelve si hay que guardar la confirmación.
 */
function checkedUrl(
  url: string,
  remoteConfirmed: boolean | undefined
): { url: string; remote: boolean } {
  const normalized = normalizeBaseUrl(url)
  const remote = !isLocalUrl(normalized)
  if (remote && !remoteConfirmed) {
    throw new DelineanteError(
      'INVALID_ARGS',
      t('La dirección no es de este equipo: confirma que el código del proyecto puede salir de él.')
    )
  }
  return { url: normalized, remote }
}

/**
 * Guarda la dirección de LM Studio u Ollama (`baseUrl: null` o sin campo = la de serie) o crea o
 * reemplaza un «otro» servidor. `hasKey` no cambia.
 */
export function saveServer(localAi: LocalAiState, input: SaveServerInput): LocalAiState {
  const { servers } = localAi
  if (input.id === 'lmstudio' || input.id === 'ollama') {
    const current = servers[input.id]
    const next: LocalAiState['servers']['lmstudio'] = { hasKey: current.hasKey }
    if (input.baseUrl) {
      const checked = checkedUrl(input.baseUrl, input.remoteConfirmed)
      next.baseUrl = checked.url
      if (checked.remote) next.remoteConfirmed = true
    }
    return { ...localAi, servers: { ...servers, [input.id]: next } }
  }
  const other = input as Omit<OtherServer, 'hasKey'>
  const previous = servers.others.find((item) => item.id === other.id)
  if (!previous && servers.others.length >= MAX_OTHER_SERVERS) {
    throw new DelineanteError(
      'INVALID_ARGS',
      t('Como mucho, {n} servidores compatibles.', { n: MAX_OTHER_SERVERS })
    )
  }
  const checked = checkedUrl(other.baseUrl, other.remoteConfirmed)
  const saved: OtherServer = {
    id: other.id,
    name: other.name,
    baseUrl: checked.url,
    contextTokens: other.contextTokens,
    hasKey: previous?.hasKey ?? false
  }
  if (checked.remote) saved.remoteConfirmed = true
  const others = previous
    ? servers.others.map((item) => (item.id === saved.id ? saved : item))
    : [...servers.others, saved]
  return { ...localAi, servers: { ...servers, others } }
}

/** Quita un «otro» servidor y sus cerebros (el renderer ya lo ha confirmado). */
export function deleteServer(localAi: LocalAiState, id: string): LocalAiState {
  let next: LocalAiState = {
    ...localAi,
    servers: {
      ...localAi.servers,
      others: localAi.servers.others.filter((other) => other.id !== id)
    }
  }
  for (const brain of localAi.brains) {
    if (brain.server === id) next = deleteBrain(next, brain.id)
  }
  return next
}

export function setHasKey(localAi: LocalAiState, server: ServerId, hasKey: boolean): LocalAiState {
  const { servers } = localAi
  if (server === 'lmstudio' || server === 'ollama') {
    return { ...localAi, servers: { ...servers, [server]: { ...servers[server], hasKey } } }
  }
  return {
    ...localAi,
    servers: {
      ...servers,
      others: servers.others.map((other) => (other.id === server ? { ...other, hasKey } : other))
    }
  }
}

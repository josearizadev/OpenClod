import type { Locale } from '../../../shared/i18n'
import {
  isLocalUrl,
  normalizeBaseUrl,
  type AgentProfile,
  type BuiltinTemplate,
  type CheckCommand,
  type ConnectionProfile,
  type JobTemplate,
  type LocalAiState,
  type ProjectDelineante
} from '../../../shared/local-ai'
import type { ErrorCode } from '../../../shared/result'
import { defaultAgent, type State } from '../../../shared/types'
import { t } from '../../i18n'
import { confirmHash } from './checks'
import { builtinTemplate, defaultTemplates } from './default-templates'

/**
 * Perfiles de IA local y configuración del Delineante por proyecto en `state.json`. Funciones puras
 * sobre el estado: quien las usa guarda el resultado. Las claves nunca pasan por aquí.
 */

/** Rechazo previsto, con su código para el renderer. */
export class DelineanteError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string
  ) {
    super(message)
    this.name = 'DelineanteError'
  }
}

export const MAX_CONNECTIONS = 20

/** El Delineante: el primer perfil de agente, o `null` si aún no se ha creado. */
export function agentOf(state: State): AgentProfile | null {
  return state.localAi.agents[0] ?? null
}

/** El Delineante, creándolo con los valores por defecto si aún no hay ninguno. */
export function withAgent(
  localAi: LocalAiState,
  newId: () => string
): { localAi: LocalAiState; agent: AgentProfile; created: boolean } {
  const agent = localAi.agents[0]
  if (agent) return { localAi, agent, created: false }
  const created = defaultAgent(newId())
  return { localAi: { ...localAi, agents: [created] }, agent: created, created: true }
}

/** Perfil de conexión del Delineante, o `null` si no tiene o ya no existe. */
export function connectionOf(state: State): ConnectionProfile | null {
  const id = agentOf(state)?.connectionId
  return id ? (state.localAi.connections.find((c) => c.id === id) ?? null) : null
}

/**
 * Crea o reemplaza un perfil. Normaliza la dirección y rechaza una que no sea de este equipo si el
 * usuario no ha aceptado el aviso.
 */
export function saveConnection(
  localAi: LocalAiState,
  input: Omit<ConnectionProfile, 'hasKey'>,
  hasKey: boolean
): { localAi: LocalAiState; connection: ConnectionProfile } {
  const baseUrl = normalizeBaseUrl(input.baseUrl)
  const local = isLocalUrl(baseUrl)
  if (!local && !input.remoteConfirmed) {
    throw new DelineanteError(
      'INVALID_ARGS',
      t('La dirección no es de este equipo: confirma que el código del proyecto puede salir de él.')
    )
  }
  const connection: ConnectionProfile = { ...input, baseUrl, hasKey }
  if (local) delete connection.remoteConfirmed
  else connection.remoteConfirmed = true
  const exists = localAi.connections.some((c) => c.id === input.id)
  if (!exists && localAi.connections.length >= MAX_CONNECTIONS) {
    throw new DelineanteError(
      'INVALID_ARGS',
      t('Como mucho, {n} perfiles de conexión.', { n: MAX_CONNECTIONS })
    )
  }
  const connections = exists
    ? localAi.connections.map((c) => (c.id === input.id ? connection : c))
    : [...localAi.connections, connection]
  return { localAi: { ...localAi, connections }, connection }
}

/** Quita el perfil; los agentes que lo usaban se quedan sin conexión. */
export function deleteConnection(localAi: LocalAiState, id: string): LocalAiState {
  return {
    connections: localAi.connections.filter((c) => c.id !== id),
    agents: localAi.agents.map((a) => (a.connectionId === id ? { ...a, connectionId: null } : a))
  }
}

export function setHasKey(localAi: LocalAiState, id: string, hasKey: boolean): LocalAiState {
  return {
    ...localAi,
    connections: localAi.connections.map((c) => (c.id === id ? { ...c, hasKey } : c))
  }
}

/** Guarda el Delineante en el lugar del que ya había (o lo añade). */
export function saveAgent(localAi: LocalAiState, agent: AgentProfile): LocalAiState {
  if (agent.connectionId && !localAi.connections.some((c) => c.id === agent.connectionId)) {
    throw new DelineanteError('NOT_FOUND', t('El perfil de conexión ya no existe.'))
  }
  const exists = localAi.agents.some((a) => a.id === agent.id)
  const agents = exists
    ? localAi.agents.map((a) => (a.id === agent.id ? agent : a))
    : [agent, ...localAi.agents].slice(0, 10)
  return { ...localAi, agents }
}

/* ── Por proyecto ── */

export function projectDelineante(state: State, projectId: string): ProjectDelineante {
  return state.projectPrefs[projectId]?.delineante ?? {}
}

export function withProjectDelineante(
  prefs: State['projectPrefs'],
  projectId: string,
  delineante: ProjectDelineante
): State['projectPrefs'] {
  return { ...prefs, [projectId]: { ...prefs[projectId], delineante } }
}

/** Plantillas del proyecto; la primera vez, las de serie (`seeded`). */
export function seededTemplates(
  delineante: ProjectDelineante,
  locale: Locale
): { templates: JobTemplate[]; seeded: boolean } {
  if (delineante.templates) return { templates: delineante.templates, seeded: false }
  return { templates: defaultTemplates(locale), seeded: true }
}

/** Devuelve la plantilla de serie a su texto original (conserva su id) o la vuelve a añadir. */
export function restoreTemplate(
  templates: readonly JobTemplate[],
  builtin: BuiltinTemplate,
  locale: Locale
): JobTemplate[] {
  const index = templates.findIndex((tpl) => tpl.builtin === builtin)
  if (index >= 0) {
    const restored = builtinTemplate(builtin, locale, templates[index]!.id)
    // Si otra plantilla ha tomado su nombre, la de serie no puede recuperarlo.
    const clash = templates.some((tpl, i) => i !== index && tpl.name === restored.name)
    const next = [...templates]
    next[index] = clash ? { ...restored, name: templates[index]!.name } : restored
    return next
  }
  const fresh = builtinTemplate(builtin, locale)
  if (templates.some((tpl) => tpl.name === fresh.name)) {
    throw new DelineanteError(
      'INVALID_ARGS',
      t('Ya hay una plantilla llamada «{name}».', { name: fresh.name })
    )
  }
  return [...templates, fresh].slice(0, 30)
}

/**
 * Guarda los comandos. Con `confirm`, quedan confirmados tal cual; si no, la confirmación anterior
 * solo vale si no han cambiado.
 */
export function saveChecks(
  delineante: ProjectDelineante,
  checks: CheckCommand[],
  confirm: boolean
): ProjectDelineante {
  const next: ProjectDelineante = { ...delineante, checks }
  if (confirm) next.checksConfirmedHash = confirmHash(checks)
  return next
}

/** Los comandos habilitados coinciden con los confirmados. */
export function checksConfirmed(delineante: ProjectDelineante): boolean {
  return (
    !!delineante.checksConfirmedHash &&
    confirmHash(delineante.checks ?? []) === delineante.checksConfirmedHash
  )
}

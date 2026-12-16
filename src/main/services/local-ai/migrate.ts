import { z } from 'zod'
import {
  BaseUrlSchema,
  DEFAULT_BRAIN,
  DEFAULT_PAULA,
  DEFAULT_SERVER_URL,
  LocalAiStateV2Schema,
  RelDirSchema,
  defaultLocalAiV2,
  normalizeBaseUrl,
  type Brain,
  type LocalAiStateV2,
  type ManagedServer,
  type ManagedServerId,
  type OtherServer,
  type PaulaSettings,
  type ServerId
} from '../../../shared/local-ai'

/**
 * Conversión de la IA local de la v1.17 (perfiles de conexión y de agente) a la v2 (Paula, cerebros
 * y servidores). Es pura y tolerante: lo que no se entiende se descarta y se usan los valores por
 * defecto. Un estado que ya es v2 se devuelve tal cual, así que repetirla no cambia nada.
 */

export interface LocalAiMigration {
  localAi: LocalAiStateV2
  /**
   * Claves cifradas que pasan del id del perfil al del servidor, en orden de prioridad: la primera
   * de cada servidor gana y `secrets.rename` borra las demás.
   */
  keyMoves: [from: string, to: string][]
  /** Avisos para el registro, sin datos sensibles. */
  warnings: string[]
  /** Hubo datos de la v1.17 que convertir. */
  converted: boolean
}

/* Forma de la v1.17, leída sin `.strict()` y con valores por defecto donde se puede. */

const LegacyKindSchema = z.enum(['lmstudio', 'ollama', 'llamacpp', 'vllm', 'custom'])

const LegacyConnectionSchema = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(1),
  kind: LegacyKindSchema,
  baseUrl: z.string().catch(''),
  model: z.string().min(1).max(200),
  contextTokens: z.number().int().min(4096).max(1_048_576).catch(32_768),
  temperature: z.number().min(0).max(2).catch(DEFAULT_BRAIN.temperature),
  maxOutputTokens: z.number().int().min(256).max(65_536).catch(DEFAULT_BRAIN.maxOutputTokens),
  responseTimeoutS: z.number().int().min(10).max(1800).catch(DEFAULT_BRAIN.responseTimeoutS),
  hasKey: z.boolean().catch(false),
  remoteConfirmed: z.boolean().optional().catch(undefined)
})
type LegacyConnection = z.infer<typeof LegacyConnectionSchema>

const LegacyAgentSchema = z.object({
  connectionId: z.string().uuid().nullable().catch(null),
  instructions: z.string().catch(DEFAULT_PAULA.instructions),
  allowedDirs: z.array(z.unknown()).catch([...DEFAULT_PAULA.allowedDirs]),
  maxSteps: z.number().int().min(5).max(200).catch(DEFAULT_PAULA.maxSteps),
  maxFiles: z.number().int().min(1).max(200).catch(DEFAULT_PAULA.maxFiles),
  retries: z.number().int().min(0).max(3).catch(DEFAULT_PAULA.retries)
})
type LegacyAgent = z.infer<typeof LegacyAgentSchema>

const OTHER_NAMES: Record<string, string> = { llamacpp: 'llama.cpp', vllm: 'vLLM' }

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Dirección normalizada y válida, o `null`. */
function cleanUrl(url: string): string | null {
  const normalized = normalizeBaseUrl(url)
  return BaseUrlSchema.safeParse(normalized).success ? normalized : null
}

/** `localhost` o `127.0.0.1` con el puerto de serie, por http. */
function isDefaultUrl(server: ManagedServerId, url: string): boolean {
  try {
    const parsed = new URL(url)
    const fallback = new URL(DEFAULT_SERVER_URL[server])
    return (
      parsed.protocol === 'http:' &&
      ['localhost', '127.0.0.1'].includes(parsed.hostname.toLowerCase()) &&
      parsed.port === fallback.port
    )
  } catch {
    return false
  }
}

function paulaFrom(agent: LegacyAgent | null): PaulaSettings {
  if (!agent) return defaultLocalAiV2().paula
  const dirs = agent.allowedDirs.filter((dir): dir is string => RelDirSchema.safeParse(dir).success)
  return {
    instructions: agent.instructions.slice(0, 8000),
    allowedDirs: [...new Set(dirs)].slice(0, 50),
    maxSteps: agent.maxSteps,
    maxFiles: agent.maxFiles,
    retries: agent.retries
  }
}

function defaults(warnings: string[], converted = false): LocalAiMigration {
  return { localAi: defaultLocalAiV2(), keyMoves: [], warnings, converted }
}

export function migrateLocalAi(raw: unknown): LocalAiMigration {
  if (raw === undefined) return defaults([])
  if (!isObject(raw)) return defaults(['localAi no es un objeto; se usan los valores por defecto'])

  if (raw.version === 2) {
    const parsed = LocalAiStateV2Schema.safeParse(raw)
    return parsed.success
      ? { localAi: parsed.data, keyMoves: [], warnings: [], converted: false }
      : defaults(['localAi v2 con valores no válidos; se usan los valores por defecto'])
  }

  const warnings: string[] = []
  const rawConnections = Array.isArray(raw.connections) ? raw.connections : []
  const rawAgents = Array.isArray(raw.agents) ? raw.agents : []
  if (!Array.isArray(raw.connections) || !Array.isArray(raw.agents)) {
    warnings.push('localAi sin perfiles reconocibles; se usan los valores por defecto')
  }

  const seen = new Set<string>()
  const connections: LegacyConnection[] = []
  for (const item of rawConnections) {
    const parsed = LegacyConnectionSchema.safeParse(item)
    if (!parsed.success || seen.has(parsed.data.id)) {
      warnings.push('Se descarta un perfil de conexión no válido')
      continue
    }
    seen.add(parsed.data.id)
    connections.push(parsed.data)
  }

  const agentParsed = rawAgents.length > 0 ? LegacyAgentSchema.safeParse(rawAgents[0]) : null
  if (agentParsed && !agentParsed.success)
    warnings.push('Se descarta el perfil de agente no válido')
  const agent = agentParsed?.success ? agentParsed.data : null

  // El perfil del agente decide primero la dirección y la clave de su servidor.
  const ordered = [...connections].sort(
    (a, b) => Number(b.id === agent?.connectionId) - Number(a.id === agent?.connectionId)
  )

  const managed: Record<ManagedServerId, ManagedServer> = {
    lmstudio: { hasKey: false },
    ollama: { hasKey: false }
  }
  /** Dirección elegida por servidor gestionado; `''` = la de serie. */
  const chosenUrl = new Map<ManagedServerId, string>()
  const others: OtherServer[] = []
  const serverOf = new Map<string, ServerId>()
  const keyMoves: [string, string][] = []

  for (const conn of ordered) {
    if (conn.kind === 'lmstudio' || conn.kind === 'ollama') {
      const server = conn.kind
      const url = cleanUrl(conn.baseUrl)
      const custom = url !== null && !isDefaultUrl(server, url) ? url : ''
      const chosen = chosenUrl.get(server)
      if (chosen === undefined) {
        chosenUrl.set(server, custom)
        if (custom) {
          managed[server].baseUrl = custom
          if (conn.remoteConfirmed) managed[server].remoteConfirmed = true
        }
      } else if (chosen !== custom) {
        warnings.push(`Un perfil de ${server} tenía otra dirección; se usa la del primero`)
      }
      serverOf.set(conn.id, server)
      if (conn.hasKey) {
        managed[server].hasKey = true
        keyMoves.push([conn.id, server])
      }
      continue
    }

    const url = cleanUrl(conn.baseUrl)
    if (url === null) {
      warnings.push('Se descarta un perfil de servidor compatible sin dirección válida')
      continue
    }
    let other = others.find((o) => o.baseUrl === url)
    if (!other) {
      if (others.length >= 10) {
        warnings.push('Demasiados servidores compatibles; se descarta uno')
        continue
      }
      // El servidor hereda el id de su primer perfil: así la clave de ese perfil ya está en su sitio.
      other = {
        id: conn.id,
        name: (OTHER_NAMES[conn.kind] ?? conn.name).slice(0, 40),
        baseUrl: url,
        contextTokens: conn.contextTokens,
        hasKey: false,
        ...(conn.remoteConfirmed ? { remoteConfirmed: true } : {})
      }
      others.push(other)
    }
    serverOf.set(conn.id, other.id)
    if (conn.hasKey) {
      other.hasKey = true
      if (conn.id !== other.id) keyMoves.push([conn.id, other.id])
    }
  }

  const brains: Brain[] = []
  for (const conn of connections) {
    const server = serverOf.get(conn.id)
    if (server === undefined) continue
    if (brains.length >= 20) {
      warnings.push('Demasiados perfiles de conexión; se descarta uno')
      break
    }
    brains.push({
      id: conn.id,
      nickname: conn.name.slice(0, 30).trim(),
      tag: '',
      server,
      model: conn.model,
      temperature: conn.temperature,
      maxOutputTokens: conn.maxOutputTokens,
      responseTimeoutS: conn.responseTimeoutS
    })
  }
  const lastBrainId =
    agent?.connectionId && brains.some((b) => b.id === agent.connectionId)
      ? agent.connectionId
      : null

  const localAi: LocalAiStateV2 = {
    ...defaultLocalAiV2(),
    paula: paulaFrom(agent),
    brains,
    servers: { ...managed, others },
    lastBrainId
  }
  const checked = LocalAiStateV2Schema.safeParse(localAi)
  if (!checked.success) {
    return defaults(
      [...warnings, 'La conversión de localAi no es válida; se usan los valores por defecto'],
      true
    )
  }
  return {
    localAi: checked.data,
    keyMoves,
    warnings,
    converted: connections.length > 0 || agent !== null
  }
}

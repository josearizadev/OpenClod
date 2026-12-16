import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { DEFAULT_STATE, StateSchema, type State } from '../../shared/types'
import { migrateLocalAi, type LocalAiMigration } from './local-ai/migrate'
import { logger as defaultLogger, type Logger } from './logger'

/**
 * Estado de la app en `state.json`: ajustes y proyectos. Se lee una vez al crear el store, se
 * valida
 * con zod y, si el archivo falta o está corrupto, se usan los valores por defecto. Cada cambio
 * se escribe de forma atómica (archivo temporal + rename).
 */
export interface AppStore {
  readonly file: string
  get(): State
  /** Aplica `patch`, lo persiste y devuelve el estado resultante. Lanza si no puede escribir. */
  set(patch: Partial<State>): State
  /**
   * Conversión de la IA local de la v1.17 hecha al cargar, o `null` si no hizo falta. Quien abre
   * el store mueve las claves (`keyMoves`) y guarda el estado.
   */
  localAiMigration(): Omit<LocalAiMigration, 'localAi'> | null
}

function defaults(): State {
  return structuredClone(DEFAULT_STATE)
}

/** `chat.filesPanel` (hasta la v1.16) pasa a `chat.rightPanel`; zod quita el campo viejo. */
function legacyChat(raw: object): { chat?: object } {
  const chat = 'chat' in raw ? raw.chat : undefined
  if (typeof chat !== 'object' || chat === null || 'rightPanel' in chat) return {}
  return 'filesPanel' in chat && chat.filesPanel === true
    ? { chat: { ...chat, rightPanel: 'files' } }
    : {}
}

interface Loaded {
  state: State
  migration: Omit<LocalAiMigration, 'localAi'> | null
}

/** `localAi` de la v1.17 (perfiles de conexión y de agente) pasa a Paula, cerebros y servidores. */
function legacyLocalAi(raw: object): {
  patch: { localAi?: unknown }
  migration: Omit<LocalAiMigration, 'localAi'> | null
} {
  if (!('localAi' in raw)) return { patch: {}, migration: null }
  const { localAi, ...migration } = migrateLocalAi(raw.localAi)
  const changed = migration.converted || migration.warnings.length > 0
  return { patch: { localAi }, migration: changed ? migration : null }
}

function load(file: string, log: Pick<Logger, 'warn'>): Loaded {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    // Primer arranque: aún no hay archivo.
    return { state: defaults(), migration: null }
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    log.warn('app-store', 'state.json no es JSON válido; se usan los valores por defecto')
    return { state: defaults(), migration: null }
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    log.warn('app-store', 'state.json no es un objeto; se usan los valores por defecto')
    return { state: defaults(), migration: null }
  }
  // Las claves que falten (p. ej. `projects` en un state.json de una versión antigua) toman su
  // valor
  // por defecto.
  // `neon`: nombre que tuvo el tema Liquid Glass en su primera versión.
  const localAi = legacyLocalAi(raw)
  const legacy = {
    ...('skin' in raw && raw.skin === 'neon' ? { skin: 'glass' } : {}),
    ...legacyChat(raw),
    ...localAi.patch
  }
  const parsed = StateSchema.safeParse({ ...DEFAULT_STATE, ...raw, ...legacy })
  if (!parsed.success) {
    log.warn('app-store', 'state.json con valores no válidos; se usan los valores por defecto')
    return { state: defaults(), migration: null }
  }
  return { state: parsed.data, migration: localAi.migration }
}

function writeAtomic(file: string, data: State): void {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.tmp`
  try {
    writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
    renameSync(tmp, file)
  } catch (error) {
    rmSync(tmp, { force: true })
    throw error
  }
}

export function createAppStore(file: string, log: Pick<Logger, 'warn'> = defaultLogger): AppStore {
  const loaded = load(file, log)
  let current = loaded.state

  return {
    file,
    get: () => structuredClone(current),
    set(patch) {
      // Una clave presente pero `undefined` no borra el valor actual.
      const defined = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined))
      const next = StateSchema.parse({ ...current, ...defined })
      writeAtomic(file, next)
      current = next
      return structuredClone(current)
    },
    localAiMigration: () => loaded.migration
  }
}

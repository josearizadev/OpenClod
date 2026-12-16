import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { t } from '../../i18n'
import type { Logger } from '../logger'

/**
 * Claves de los perfiles de conexión, cifradas con `safeStorage` en
 * `userData/delineante/keys.json` (`{ [id]: base64 }`). Nunca van a `state.json` ni al registro, y
 * solo las pide el main justo antes de llamar al servidor.
 */

/** Lo que se usa de `electron.safeStorage`; inyectable en los tests. */
export interface SafeStorageLike {
  isEncryptionAvailable(): boolean
  encryptString(plain: string): Buffer
  decryptString(encrypted: Buffer): string
}

export class SecretsError extends Error {
  constructor(
    readonly code: 'NO_SAFE_STORAGE',
    message: string
  ) {
    super(message)
    this.name = 'SecretsError'
  }
}

export interface Secrets {
  /** Se pueden guardar claves en este sistema. */
  available(): boolean
  /** Lanza `SecretsError` si no hay cifrado disponible: la clave no se guarda en claro. */
  set(id: string, key: string): void
  /** La clave descifrada, o `null` si no hay o no se puede descifrar. */
  get(id: string): string | null
  has(id: string): boolean
  delete(id: string): void
  /** Pasa la clave de `from` a `to`; si `to` ya tiene una, no la pisa y borra la de `from`. */
  rename(from: string, to: string): void
}

export interface SecretsOptions {
  /** `userData/delineante`. */
  dir: string
  safeStorage: SafeStorageLike
  log: Pick<Logger, 'warn'>
}

type KeyFile = Record<string, string>

export function createSecrets({ dir, safeStorage, log }: SecretsOptions): Secrets {
  const file = join(dir, 'keys.json')

  function available(): boolean {
    try {
      return safeStorage.isEncryptionAvailable()
    } catch {
      return false
    }
  }

  function read(): KeyFile {
    let text: string
    try {
      text = readFileSync(file, 'utf8')
    } catch {
      return {}
    }
    try {
      const raw: unknown = JSON.parse(text)
      if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error()
      return Object.fromEntries(
        Object.entries(raw).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string'
        )
      )
    } catch {
      log.warn('local-ai', 'keys.json no es válido; se ignora')
      return {}
    }
  }

  function write(keys: KeyFile): void {
    mkdirSync(dir, { recursive: true })
    const tmp = `${file}.tmp`
    try {
      writeFileSync(tmp, `${JSON.stringify(keys, null, 2)}\n`, 'utf8')
      renameSync(tmp, file)
    } catch (error) {
      rmSync(tmp, { force: true })
      throw error
    }
  }

  return {
    available,
    set(id, key) {
      if (!available()) {
        throw new SecretsError(
          'NO_SAFE_STORAGE',
          t('Este sistema no permite guardar claves cifradas, así que la clave no se ha guardado.')
        )
      }
      const keys = read()
      keys[id] = safeStorage.encryptString(key).toString('base64')
      write(keys)
    },
    get(id) {
      const keys = read()
      const stored = Object.hasOwn(keys, id) ? keys[id] : undefined
      if (!stored || !available()) return null
      try {
        return safeStorage.decryptString(Buffer.from(stored, 'base64'))
      } catch {
        // Cifrada en otro equipo o con otro usuario: como si no hubiera.
        log.warn('local-ai', `No se pudo descifrar la clave del perfil ${id}`)
        return null
      }
    },
    has(id) {
      return Object.hasOwn(read(), id)
    },
    delete(id) {
      const keys = read()
      if (!Object.hasOwn(keys, id)) return
      delete keys[id]
      write(keys)
    },
    rename(from, to) {
      if (from === to) return
      const keys = read()
      const stored = Object.hasOwn(keys, from) ? keys[from] : undefined
      if (stored === undefined) return
      // Se mueve el texto cifrado tal cual: no hace falta descifrarlo.
      if (!Object.hasOwn(keys, to)) keys[to] = stored
      delete keys[from]
      write(keys)
    }
  }
}

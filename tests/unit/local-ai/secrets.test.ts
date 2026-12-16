import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ManagedServerSchema, OtherServerSchema } from '../../../src/shared/local-ai'
import {
  createSecrets,
  SecretsError,
  type SafeStorageLike
} from '../../../src/main/services/local-ai/secrets'

const KEY = 'sk-local-1234567890-secreta'
const ID = '7b0f6c1e-3c4a-4c1b-9a51-2f7c3f1d9e10'

/** Cifrado de juguete: invierte los bytes y añade una marca, para que la clave no se lea en claro. */
function fakeSafeStorage(available = true): SafeStorageLike {
  return {
    isEncryptionAvailable: () => available,
    encryptString: (plain) => Buffer.concat([Buffer.from('ENC:'), Buffer.from(plain).reverse()]),
    decryptString: (encrypted) => {
      if (!encrypted.subarray(0, 4).equals(Buffer.from('ENC:'))) throw new Error('bad blob')
      return Buffer.from(encrypted.subarray(4)).reverse().toString('utf8')
    }
  }
}

function fakeLogger(): { warn: (scope: string, message: string) => void; lines: string[] } {
  const lines: string[] = []
  return { warn: (scope, message) => lines.push(`${scope} ${message}`), lines }
}

let dir: string
beforeEach(() => {
  dir = join(mkdtempSync(join(tmpdir(), 'openclod-secrets-')), 'delineante')
})
afterEach(() => {
  rmSync(join(dir, '..'), { recursive: true, force: true })
})

describe('createSecrets', () => {
  it('guarda la clave cifrada en keys.json y la devuelve descifrada', () => {
    const log = fakeLogger()
    const secrets = createSecrets({ dir, safeStorage: fakeSafeStorage(), log })
    expect(secrets.has(ID)).toBe(false)
    expect(secrets.get(ID)).toBeNull()

    secrets.set(ID, KEY)
    expect(secrets.has(ID)).toBe(true)
    expect(secrets.get(ID)).toBe(KEY)

    const text = readFileSync(join(dir, 'keys.json'), 'utf8')
    expect(text).not.toContain(KEY)
    expect(Object.keys(JSON.parse(text))).toEqual([ID])
    expect(existsSync(join(dir, 'keys.json.tmp'))).toBe(false)

    secrets.delete(ID)
    expect(secrets.has(ID)).toBe(false)
    expect(secrets.get(ID)).toBeNull()
    expect(log.lines.join('\n')).not.toContain(KEY)
  })

  it('sin safeStorage no guarda nada y lo explica', () => {
    const secrets = createSecrets({ dir, safeStorage: fakeSafeStorage(false), log: fakeLogger() })
    expect(secrets.available()).toBe(false)
    let error: unknown
    try {
      secrets.set(ID, KEY)
    } catch (e) {
      error = e
    }
    expect(error).toBeInstanceOf(SecretsError)
    expect((error as SecretsError).code).toBe('NO_SAFE_STORAGE')
    expect((error as SecretsError).message).not.toContain(KEY)
    expect(existsSync(join(dir, 'keys.json'))).toBe(false)
  })

  it('keys.json corrupto o una clave que no se descifra: sin clave y aviso sin contenido', () => {
    const log = fakeLogger()
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'keys.json'), '{roto')
    const secrets = createSecrets({ dir, safeStorage: fakeSafeStorage(), log })
    expect(secrets.get(ID)).toBeNull()

    writeFileSync(
      join(dir, 'keys.json'),
      JSON.stringify({ [ID]: Buffer.from(KEY).toString('base64') })
    )
    expect(secrets.get(ID)).toBeNull()
    expect(secrets.has('constructor')).toBe(false)
    expect(log.lines).toHaveLength(2)
    expect(log.lines.join('\n')).not.toContain(KEY)
  })

  it('rename mueve la clave sin pisar la que ya haya en el destino', () => {
    const OTHER = '9c1d2e3f-4a5b-4c6d-8e7f-0a1b2c3d4e5f'
    const secrets = createSecrets({ dir, safeStorage: fakeSafeStorage(), log: fakeLogger() })
    secrets.set(ID, KEY)
    secrets.rename(ID, 'lmstudio')
    expect(secrets.has(ID)).toBe(false)
    expect(secrets.get('lmstudio')).toBe(KEY)

    secrets.set(OTHER, 'otra-clave')
    secrets.rename(OTHER, 'lmstudio')
    expect(secrets.has(OTHER)).toBe(false)
    expect(secrets.get('lmstudio')).toBe(KEY)

    // Sin clave de origen o al mismo id: no cambia nada.
    secrets.rename(OTHER, 'ollama')
    secrets.rename('lmstudio', 'lmstudio')
    expect(Object.keys(JSON.parse(readFileSync(join(dir, 'keys.json'), 'utf8')))).toEqual([
      'lmstudio'
    ])
  })

  it('la configuración del servidor no admite la clave: solo hasKey', () => {
    expect(ManagedServerSchema.safeParse({ hasKey: true }).success).toBe(true)
    expect(ManagedServerSchema.safeParse({ hasKey: true, key: KEY }).success).toBe(false)
    const other = {
      id: ID,
      name: 'llama.cpp',
      baseUrl: 'http://localhost:8080',
      contextTokens: 16384,
      hasKey: true
    }
    expect(OtherServerSchema.safeParse(other).success).toBe(true)
    expect(OtherServerSchema.safeParse({ ...other, key: KEY }).success).toBe(false)
  })
})

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  estimateArgs,
  isSafeModelKey,
  lmsPath,
  loadArgs,
  parseEstimate,
  stripAnsi
} from '../../../src/main/services/local-ai/lms-cli'

const GIB = 1024 ** 3
const FIXTURES = join(__dirname, '..', '..', 'fixtures', 'local-ai', 'lmstudio')
const fixture = (name: string): string => readFileSync(join(FIXTURES, name), 'utf8')

describe('parseEstimate', () => {
  it('lee la salida real de `lms load --estimate-only`', () => {
    expect(parseEstimate(fixture('estimate-30b-16384.txt'))).toBe(Math.round(18.71 * GIB))
    expect(parseEstimate(fixture('estimate-30b-32768.txt'))).toBe(Math.round(19.53 * GIB))
    expect(parseEstimate(fixture('estimate-30b-65536.txt'))).toBe(Math.round(21.18 * GIB))
    expect(parseEstimate(fixture('estimate-14b-16384.txt'))).toBe(Math.round(10.41 * GIB))
  })

  it('con colores ANSI', () => {
    const text = fixture('estimate-30b-32768-color.txt')
    expect(text).toContain('\x1b[32m')
    expect(parseEstimate(text)).toBe(Math.round(19.53 * GIB))
  })

  it('coma decimal y miles con punto', () => {
    expect(parseEstimate('Estimated Total Memory: 19,53 GiB')).toBe(Math.round(19.53 * GIB))
    expect(parseEstimate('Estimated Total Memory: 1.024 MiB')).toBe(1024 * 1024 ** 2)
    expect(parseEstimate('Estimated Total Memory: 1.024,5 MiB')).toBe(
      Math.round(1024.5 * 1024 ** 2)
    )
    expect(parseEstimate('Estimated Total Memory: 512 MB')).toBe(512e6)
  })

  it('sin estimación → null', () => {
    // Clave inexistente: `lms` pide elegir un modelo en vez de estimar.
    expect(parseEstimate(fixture('estimate-missing.txt'))).toBeNull()
    expect(parseEstimate('')).toBeNull()
    expect(parseEstimate('Estimated Total Memory: muchos GiB')).toBeNull()
    expect(parseEstimate('Estimated Total Memory: 0 GiB')).toBeNull()
  })
})

describe('stripAnsi', () => {
  it('quita colores y códigos del cursor de la barra de progreso', () => {
    expect(stripAnsi('\x1b[?25lLoading 68%\x1b[K\x1b[?25h\x1b[32mok\x1b[39m')).toBe('Loading 68%ok')
  })
})

describe('argumentos', () => {
  it('load: memoria elegida, una petición a la vez, identificador propio y liberación', () => {
    expect(loadArgs('qwen/qwen3-coder-30b', 32768, 600)).toEqual([
      'load',
      'qwen/qwen3-coder-30b',
      '--context-length',
      '32768',
      '--parallel',
      '1',
      '--identifier',
      'openclod/qwen/qwen3-coder-30b',
      '--ttl',
      '600',
      '-y'
    ])
  })

  it('load con «No liberar»: sin --ttl', () => {
    expect(loadArgs('qwen3:14b', 16384, 0)).not.toContain('--ttl')
  })

  it('estimate', () => {
    expect(estimateArgs('qwen/qwen3-coder-30b', 16384)).toEqual([
      'load',
      'qwen/qwen3-coder-30b',
      '--estimate-only',
      '--context-length',
      '16384'
    ])
  })

  it('claves de modelo válidas y no válidas', () => {
    for (const key of [
      'qwen/qwen3-coder-30b',
      'huihui-ai_qwen3-14b-abliterated',
      'qwen3:14b',
      'a/b@q4_k_m'
    ]) {
      expect(isSafeModelKey(key)).toBe(true)
    }
    for (const key of ['', 'a b', 'x;rm', '--help', 'a"b', 'a&b', 'a|b']) {
      expect(isSafeModelKey(key)).toBe(false)
    }
  })

  it('ruta de lms según el sistema', () => {
    expect(lmsPath('win32', 'C:\\Users\\ana')).toMatch(/\.lmstudio[\\/]bin[\\/]lms\.exe$/)
    expect(lmsPath('linux', '/home/ana')).toMatch(/\.lmstudio[\\/]bin[\\/]lms$/)
  })
})

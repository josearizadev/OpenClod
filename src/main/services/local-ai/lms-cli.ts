import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * El programa `lms` de LM Studio: se lanza desde su instalación, sin shell, sin ventana y con
 * argumentos fijos. Su salida trae colores ANSI y barras de progreso, que se quitan al leerla.
 */

/** `%USERPROFILE%\.lmstudio\bin\lms.exe`; en macOS y Linux, `~/.lmstudio/bin/lms`. */
export function lmsPath(platform: NodeJS.Platform = process.platform, home = homedir()): string {
  return join(home, '.lmstudio', 'bin', platform === 'win32' ? 'lms.exe' : 'lms')
}

const MODEL_KEY = /^[\w.\-/:@]+$/

/** Solo claves de modelo sin espacios ni caracteres raros llegan a la línea de órdenes. */
export function isSafeModelKey(key: string): boolean {
  return key.length > 0 && key.length <= 200 && MODEL_KEY.test(key) && !key.startsWith('-')
}

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]/g

export function stripAnsi(text: string): string {
  return text.replace(ANSI, '')
}

export type LmsResult =
  | { ok: true; output: string }
  /** `missing`: no está `lms`; `failed`: terminó con error. `output` sin colores. */
  | { ok: false; reason: 'missing' | 'timeout' | 'aborted' | 'failed'; output: string }

export interface LmsOptions {
  timeoutMs: number
  signal?: AbortSignal
}

/** Ejecuta `lms`; el resultado lo inyectan los tests. */
export type LmsRunner = (args: string[], options: LmsOptions) => Promise<LmsResult>

export function createLmsRunner(file: string = lmsPath()): LmsRunner {
  return (args, { timeoutMs, signal }) =>
    new Promise((resolve) => {
      const child = execFile(
        file,
        args,
        { windowsHide: true, timeout: timeoutMs, maxBuffer: 1024 * 1024, signal },
        (error, stdout, stderr) => {
          const output = stripAnsi(`${String(stdout ?? '')}${String(stderr ?? '')}`)
          if (!error) return resolve({ ok: true, output })
          const code = (error as NodeJS.ErrnoException).code
          if (code === 'ENOENT') return resolve({ ok: false, reason: 'missing', output })
          if (signal?.aborted) return resolve({ ok: false, reason: 'aborted', output })
          if ((error as { killed?: boolean }).killed) {
            return resolve({ ok: false, reason: 'timeout', output })
          }
          resolve({ ok: false, reason: 'failed', output })
        }
      )
      // Sin entrada: si `lms` pregunta algo (p. ej. una clave que no existe), termina en vez de esperar.
      child.stdin?.end()
    })
}

/** Argumentos de `lms load` para cargar como propio, con liberación a los `idleS` (0 = nunca). */
export function loadArgs(key: string, contextTokens: number, idleS: number): string[] {
  return [
    'load',
    key,
    '--context-length',
    String(contextTokens),
    '--parallel',
    '1',
    '--identifier',
    `openclod/${key}`,
    ...(idleS > 0 ? ['--ttl', String(idleS)] : []),
    '-y'
  ]
}

export function estimateArgs(key: string, contextTokens: number): string[] {
  return ['load', key, '--estimate-only', '--context-length', String(contextTokens)]
}

const UNITS: Record<string, number> = {
  B: 1,
  KB: 1e3,
  MB: 1e6,
  GB: 1e9,
  TB: 1e12,
  KIB: 1024,
  MIB: 1024 ** 2,
  GIB: 1024 ** 3,
  TIB: 1024 ** 4
}

/**
 * «19.53», «19,53», «1.024» o «1.024,5» → número; `null` si no se entiende. Un punto seguido de
 * grupos de tres cifras es de miles, como el «32.768» que escribe `lms`.
 */
function parseNumber(text: string): number | null {
  let normalized: string
  const lastDot = text.lastIndexOf('.')
  const lastComma = text.lastIndexOf(',')
  if (lastDot >= 0 && lastComma >= 0) {
    // El último separador es el decimal; el otro, de miles.
    const decimal = lastDot > lastComma ? '.' : ','
    const thousands = decimal === '.' ? ',' : '.'
    normalized = text.split(thousands).join('').replace(decimal, '.')
  } else if (lastComma >= 0) {
    normalized = text.replace(',', '.')
  } else if (/^\d{1,3}(\.\d{3})+$/.test(text)) {
    normalized = text.split('.').join('')
  } else {
    normalized = text
  }
  if (!/^\d+(\.\d+)?$/.test(normalized)) return null
  return Number(normalized)
}

const ESTIMATE = /Estimated Total Memory:\s*([\d.,]+)\s*([KMGT]?i?B)\b/i

/** Lee `Estimated Total Memory: 19.53 GiB` de `lms load --estimate-only`; bytes o `null`. */
export function parseEstimate(text: string): number | null {
  const match = ESTIMATE.exec(stripAnsi(text))
  if (!match) return null
  const value = parseNumber(match[1] ?? '')
  const unit = UNITS[(match[2] ?? '').toUpperCase()]
  if (value === null || unit === undefined || value <= 0) return null
  return Math.round(value * unit)
}

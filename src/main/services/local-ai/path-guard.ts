import { open, realpath, stat } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { t } from '../../i18n'
import { isSecretName, resolveInside } from '../file-access'
import { isInside } from '../paths'

/**
 * Qué archivos puede leer y escribir el Delineante. Cada ruta se resuelve siguiendo los enlaces
 * simbólicos y tiene que quedar dentro del proyecto, fuera de la carpeta de Claude Code, de `.git` y
 * de los archivos con secretos. Para escribir, además, dentro de alguna carpeta permitida. Nunca
 * lanza: un rechazo lleva un motivo corto que se le devuelve al modelo.
 */

/** Tope de lo que se lee o se escribe de un archivo. */
export const MAX_FILE_BYTES = 1024 * 1024
const BINARY_PROBE_BYTES = 8 * 1024

export interface GuardOptions {
  root: string
  /** Relativas al proyecto, con `/`; `.` = todo el proyecto. */
  allowedDirs: readonly string[]
  claudeDir: string
}

export type GuardResult =
  | {
      ok: true
      /** Ruta real. */
      abs: string
      /** Relativa al proyecto, con `/`. */
      rel: string
      exists: boolean
      /** Bytes; 0 si no existe. */
      size: number
    }
  | { ok: false; reason: string }

export interface PathGuard {
  /** Raíz real del proyecto. */
  root(): Promise<string>
  /** El archivo existe y se puede leer. */
  read(path: string): Promise<GuardResult>
  /** Se puede crear o reemplazar. */
  write(path: string): Promise<GuardResult>
}

const slashed = (p: string): string => p.replace(/\\/g, '/')

function hasGitSegment(rel: string): boolean {
  return slashed(rel)
    .split('/')
    .some((part) => part.toLowerCase() === '.git')
}

/** Ruta real de un archivo que puede no existir: la de su antepasado más cercano que sí existe. */
async function realOf(abs: string): Promise<string | null> {
  let current = abs
  const rest: string[] = []
  for (;;) {
    try {
      return join(await realpath(current), ...rest)
    } catch {
      const parent = dirname(current)
      if (parent === current) return null
      rest.unshift(basename(current))
      current = parent
    }
  }
}

async function isBinary(abs: string): Promise<boolean> {
  let handle
  try {
    handle = await open(abs, 'r')
    const buffer = Buffer.alloc(BINARY_PROBE_BYTES)
    const { bytesRead } = await handle.read(buffer, 0, BINARY_PROBE_BYTES, 0)
    return buffer.subarray(0, bytesRead).includes(0)
  } catch {
    return true
  } finally {
    await handle?.close().catch(() => undefined)
  }
}

export function createGuard(options: GuardOptions): PathGuard {
  let rootReal: Promise<string> | null = null
  const root = (): Promise<string> =>
    (rootReal ??= realpath(options.root).catch(() => resolve(options.root)))

  const allOpen = options.allowedDirs.includes('.')
  const dirsLabel = options.allowedDirs.map((d) => `${d}/`).join(', ')

  async function check(path: string, forWrite: boolean): Promise<GuardResult> {
    if (typeof path !== 'string' || path.trim() === '') {
      return { ok: false, reason: t('Falta la ruta del archivo.') }
    }
    // eslint-disable-next-line no-control-regex
    if (/[\x00-\x1f]/.test(path)) return { ok: false, reason: t('La ruta no es válida.') }
    const shown = slashed(path)
    if (isSecretName(path)) {
      return {
        ok: false,
        reason: t('{path} puede tener secretos: no se permite.', { path: shown })
      }
    }
    if (hasGitSegment(path)) {
      return { ok: false, reason: t('No se permite acceder a .git.') }
    }
    const base = await root()
    const resolved = await resolveInside(path, [base], options.claudeDir)
    if (!resolved.ok) {
      return {
        ok: false,
        reason: t('{path} está fuera del proyecto: usa rutas relativas a la raíz del proyecto.', {
          path: shown
        })
      }
    }
    let real = resolved.abs
    if (!resolved.exists) {
      // Un enlace en una carpeta intermedia también puede sacar la ruta del proyecto.
      const viaParent = await realOf(resolved.abs)
      if (!viaParent || !isInside(viaParent, base) || isInside(viaParent, options.claudeDir)) {
        return {
          ok: false,
          reason: t('{path} está fuera del proyecto: usa rutas relativas a la raíz del proyecto.', {
            path: shown
          })
        }
      }
      real = viaParent
    }
    const rel = slashed(relative(base, real)) || '.'
    if (isSecretName(real)) {
      return { ok: false, reason: t('{path} puede tener secretos: no se permite.', { path: rel }) }
    }
    if (hasGitSegment(rel)) return { ok: false, reason: t('No se permite acceder a .git.') }

    if (
      forWrite &&
      !allOpen &&
      !options.allowedDirs.some((dir) => isInside(real, join(base, dir)))
    ) {
      return {
        ok: false,
        reason: t('No se puede escribir fuera de las carpetas permitidas ({dirs}).', {
          dirs: dirsLabel || '—'
        })
      }
    }

    if (!resolved.exists) {
      if (!forWrite) return { ok: false, reason: t('No existe el archivo {path}.', { path: rel }) }
      return { ok: true, abs: real, rel, exists: false, size: 0 }
    }
    let size: number
    try {
      const info = await stat(real)
      if (info.isDirectory()) {
        return { ok: false, reason: t('{path} es una carpeta, no un archivo.', { path: rel }) }
      }
      if (!info.isFile())
        return { ok: false, reason: t('{path} no es un archivo normal.', { path: rel }) }
      size = info.size
    } catch {
      return { ok: false, reason: t('No existe el archivo {path}.', { path: rel }) }
    }
    if (size > MAX_FILE_BYTES) {
      return { ok: false, reason: t('{path} pasa de 1 MB: no se permite.', { path: rel }) }
    }
    if (await isBinary(real)) {
      return { ok: false, reason: t('{path} es un archivo binario: no se permite.', { path: rel }) }
    }
    return { ok: true, abs: real, rel, exists: true, size }
  }

  async function safe(path: string, forWrite: boolean): Promise<GuardResult> {
    try {
      return await check(path, forWrite)
    } catch {
      return {
        ok: false,
        reason: t('No se pudo comprobar la ruta {path}.', { path: String(path) })
      }
    }
  }

  return {
    root,
    read: (path) => safe(path, false),
    write: (path) => safe(path, true)
  }
}

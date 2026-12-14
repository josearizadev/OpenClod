import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { JobFile } from '../../../shared/local-ai'
import { isInside } from '../paths'

/**
 * Copias para deshacer un encargo. Antes de la primera escritura de cada archivo se guarda su
 * contenido en `<encargo>/snap/<sha256>` (o `absent` si no existía). Rechazar lo devuelve a la copia
 * salvo que alguien lo haya cambiado después del Delineante (conflicto); Aceptar borra las copias.
 */

export const ABSENT = 'absent'

export function sha256(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex')
}

export interface SnapshotsOptions {
  /** Carpeta del encargo: `userData/delineante/<proyecto>/<encargo>`. */
  dir: string
  /** Raíz real del proyecto. */
  root: string
}

export interface RestoreResult {
  /** Devueltos a su copia o borrados. */
  restored: string[]
  /** Cambiados después del Delineante: no se tocan sin `force`. */
  conflicts: string[]
  /** No se pudieron restaurar (la copia falta o el disco falla). */
  failed: string[]
}

export interface Snapshots {
  /**
   * Guarda la copia de `rel` si aún no la tiene y devuelve su entrada, que añade a `files`. Llamar
   * antes de crear las carpetas del archivo.
   */
  capture(files: JobFile[], rel: string): Promise<JobFile>
  /** Apunta en cada archivo el sha256 de lo que hay ahora en el disco. */
  afterHash(files: JobFile[]): Promise<void>
  /** Restaura `paths` (todos si `null`). */
  restore(
    files: readonly JobFile[],
    paths: readonly string[] | null,
    force: boolean
  ): Promise<RestoreResult>
  /** Borra las copias de `paths` (todas si `null`) que no necesita otro archivo pendiente. */
  discard(files: readonly JobFile[], paths: readonly string[] | null): Promise<void>
  /** Contenido original; `null` si no existía o si la copia ya no está. */
  original(file: JobFile): Promise<Buffer | null>
}

async function currentHash(abs: string): Promise<string> {
  try {
    return sha256(await readFile(abs))
  } catch {
    return ABSENT
  }
}

async function exists(abs: string): Promise<boolean> {
  try {
    await stat(abs)
    return true
  } catch {
    return false
  }
}

/** Carpeta más alta de `rel` que no existe (relativa, con `/`), o `undefined` si existen todas. */
async function topMissingDir(root: string, rel: string): Promise<string | undefined> {
  const parts = rel.split('/').slice(0, -1)
  for (let i = 1; i <= parts.length; i++) {
    const dir = parts.slice(0, i).join('/')
    if (!(await exists(join(root, dir)))) return dir
  }
  return undefined
}

export function createSnapshots({ dir, root }: SnapshotsOptions): Snapshots {
  const snapDir = join(dir, 'snap')
  const abs = (rel: string): string => join(root, rel)
  const selected = (files: readonly JobFile[], paths: readonly string[] | null): JobFile[] =>
    paths === null ? [...files] : files.filter((f) => paths.includes(f.path))

  async function save(content: Buffer): Promise<string> {
    const hash = sha256(content)
    const target = join(snapDir, hash)
    if (await exists(target)) return hash
    await mkdir(snapDir, { recursive: true })
    const tmp = `${target}.tmp`
    await writeFile(tmp, content)
    await rename(tmp, target)
    return hash
  }

  /** Borra las carpetas vacías que creó el encargo, de la más honda a la más alta. */
  async function removeCreatedDirs(file: JobFile): Promise<void> {
    if (!file.createdDir) return
    const top = abs(file.createdDir)
    let current = dirname(abs(file.path))
    while (isInside(current, top) && isInside(current, root) && current !== root) {
      try {
        await rmdir(current)
      } catch {
        return // no está vacía o ya no existe
      }
      if (current === top) return
      current = dirname(current)
    }
  }

  return {
    async capture(files, rel) {
      const known = files.find((f) => f.path === rel)
      if (known) return known
      const target = abs(rel)
      let content: Buffer | null = null
      try {
        content = await readFile(target)
      } catch {
        content = null
      }
      const entry: JobFile =
        content === null
          ? { path: rel, change: 'created', snapshot: ABSENT, afterHash: ABSENT }
          : {
              path: rel,
              change: 'modified',
              snapshot: await save(content),
              afterHash: sha256(content)
            }
      if (content === null) {
        const createdDir = await topMissingDir(root, rel)
        if (createdDir) entry.createdDir = createdDir
      }
      files.push(entry)
      return entry
    },

    async afterHash(files) {
      for (const file of files) file.afterHash = await currentHash(abs(file.path))
    },

    async restore(files, paths, force) {
      const result: RestoreResult = { restored: [], conflicts: [], failed: [] }
      const targets = selected(files, paths)
      for (const file of targets) {
        const target = abs(file.path)
        if (!force && (await currentHash(target)) !== file.afterHash) {
          result.conflicts.push(file.path)
          continue
        }
        try {
          if (file.snapshot === ABSENT) {
            await rm(target, { force: true })
          } else {
            const content = await readFile(join(snapDir, file.snapshot))
            await mkdir(dirname(target), { recursive: true })
            await writeFile(target, content)
          }
          result.restored.push(file.path)
        } catch {
          result.failed.push(file.path)
        }
      }
      // Las carpetas, al final: dos archivos pueden compartir la misma.
      for (const file of targets) {
        if (file.snapshot === ABSENT && result.restored.includes(file.path)) {
          await removeCreatedDirs(file)
        }
      }
      return result
    },

    async discard(files, paths) {
      const dropping = new Set(selected(files, paths).map((f) => f.path))
      const keep = new Set(
        files
          .filter((f) => !dropping.has(f.path) && !f.decision && f.snapshot !== ABSENT)
          .map((f) => f.snapshot)
      )
      if (keep.size === 0) {
        await rm(snapDir, { recursive: true, force: true }).catch(() => undefined)
        return
      }
      for (const file of files) {
        if (!dropping.has(file.path) || file.snapshot === ABSENT || keep.has(file.snapshot))
          continue
        await rm(join(snapDir, file.snapshot), { force: true }).catch(() => undefined)
      }
    },

    async original(file) {
      if (file.snapshot === ABSENT) return null
      try {
        return await readFile(join(snapDir, file.snapshot))
      } catch {
        return null
      }
    }
  }
}

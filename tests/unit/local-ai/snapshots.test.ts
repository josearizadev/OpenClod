import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { JobFile } from '../../../src/shared/local-ai'
import { ABSENT, createSnapshots, sha256 } from '../../../src/main/services/local-ai/snapshots'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function setup(): { project: string; job: string } {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'openclod-snap-')))
  dirs.push(base)
  const project = join(base, 'proyecto')
  const job = join(base, 'encargo')
  mkdirSync(join(project, 'src'), { recursive: true })
  writeFileSync(join(project, 'src', 'a.ts'), 'export const a = 1\r\n')
  writeFileSync(join(project, 'src', 'b.ts'), 'export const b = 2\n')
  return { project, job }
}

/** Todo el árbol: ruta relativa → contenido (las carpetas, con `/` final). */
function tree(root: string): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name)
      const rel = relative(root, abs).replace(/\\/g, '/')
      if (entry.isDirectory()) {
        out[`${rel}/`] = ''
        walk(abs)
      } else out[rel] = readFileSync(abs, 'utf8')
    }
  }
  walk(root)
  return out
}

/** Lo que haría `write_file`: copia, carpetas, escritura. */
async function write(
  snaps: ReturnType<typeof createSnapshots>,
  files: JobFile[],
  project: string,
  rel: string,
  content: string
): Promise<void> {
  await snaps.capture(files, rel)
  mkdirSync(dirname(join(project, rel)), { recursive: true })
  writeFileSync(join(project, rel), content)
}

describe('createSnapshots', () => {
  it('copia una sola vez por archivo: `absent` para los nuevos y el sha256 para los que había', async () => {
    const { project, job } = setup()
    const snaps = createSnapshots({ dir: job, root: project })
    const files: JobFile[] = []
    await write(snaps, files, project, 'src/a.ts', 'uno')
    await write(snaps, files, project, 'src/a.ts', 'dos')
    await write(snaps, files, project, 'src/nuevo/c.ts', 'tres')
    expect(files).toHaveLength(2)
    const original = 'export const a = 1\r\n'
    expect(files[0]).toMatchObject({
      path: 'src/a.ts',
      change: 'modified',
      snapshot: sha256(original)
    })
    expect(readFileSync(join(job, 'snap', sha256(original)), 'utf8')).toBe(original)
    expect(files[1]).toMatchObject({
      path: 'src/nuevo/c.ts',
      change: 'created',
      snapshot: ABSENT,
      createdDir: 'src/nuevo'
    })
    expect(await snaps.original(files[0]!)).toEqual(Buffer.from(original))
    expect(await snaps.original(files[1]!)).toBeNull()
  })

  it('crear y modificar → restaurar deja el árbol idéntico, sin las carpetas creadas', async () => {
    const { project, job } = setup()
    const before = tree(project)
    const snaps = createSnapshots({ dir: job, root: project })
    const files: JobFile[] = []
    await write(snaps, files, project, 'src/a.ts', 'cambiado')
    await write(snaps, files, project, 'src/x/y/z.ts', 'nuevo')
    await write(snaps, files, project, 'src/x/w.ts', 'nuevo')
    await write(snaps, files, project, 'tests/t.test.ts', 'nuevo')
    await snaps.afterHash(files)
    expect(files.find((f) => f.path === 'src/a.ts')?.afterHash).toBe(sha256('cambiado'))

    const result = await snaps.restore(files, null, false)
    expect(result.conflicts).toEqual([])
    expect(result.failed).toEqual([])
    expect(result.restored).toHaveLength(4)
    expect(tree(project)).toEqual(before)
  })

  it('no borra una carpeta creada si el usuario ha dejado algo dentro', async () => {
    const { project, job } = setup()
    const snaps = createSnapshots({ dir: job, root: project })
    const files: JobFile[] = []
    await write(snaps, files, project, 'src/x/z.ts', 'nuevo')
    await snaps.afterHash(files)
    writeFileSync(join(project, 'src', 'x', 'mio.ts'), 'del usuario')
    await snaps.restore(files, null, false)
    expect(existsSync(join(project, 'src', 'x', 'z.ts'))).toBe(false)
    expect(readFileSync(join(project, 'src', 'x', 'mio.ts'), 'utf8')).toBe('del usuario')
  })

  it('conflicto si el archivo cambió después del Delineante; `force` lo restaura igual', async () => {
    const { project, job } = setup()
    const snaps = createSnapshots({ dir: job, root: project })
    const files: JobFile[] = []
    await write(snaps, files, project, 'src/a.ts', 'del delineante')
    await write(snaps, files, project, 'src/b.ts', 'del delineante')
    await write(snaps, files, project, 'src/c.ts', 'nuevo')
    await snaps.afterHash(files)
    writeFileSync(join(project, 'src', 'a.ts'), 'retocado a mano')
    rmSync(join(project, 'src', 'c.ts'))

    const first = await snaps.restore(files, null, false)
    expect(first.conflicts.sort()).toEqual(['src/a.ts', 'src/c.ts'])
    expect(first.restored).toEqual(['src/b.ts'])
    expect(readFileSync(join(project, 'src', 'a.ts'), 'utf8')).toBe('retocado a mano')
    expect(readFileSync(join(project, 'src', 'b.ts'), 'utf8')).toBe('export const b = 2\n')

    const forced = await snaps.restore(files, ['src/a.ts'], true)
    expect(forced).toEqual({ restored: ['src/a.ts'], conflicts: [], failed: [] })
    expect(readFileSync(join(project, 'src', 'a.ts'), 'utf8')).toBe('export const a = 1\r\n')
  })

  it('restaura solo los archivos pedidos', async () => {
    const { project, job } = setup()
    const snaps = createSnapshots({ dir: job, root: project })
    const files: JobFile[] = []
    await write(snaps, files, project, 'src/a.ts', 'A')
    await write(snaps, files, project, 'src/b.ts', 'B')
    await snaps.afterHash(files)
    const result = await snaps.restore(files, ['src/b.ts'], false)
    expect(result.restored).toEqual(['src/b.ts'])
    expect(readFileSync(join(project, 'src', 'a.ts'), 'utf8')).toBe('A')
    expect(readFileSync(join(project, 'src', 'b.ts'), 'utf8')).toBe('export const b = 2\n')
  })

  it('discard borra las copias que ya no hacen falta y, al final, `snap/`', async () => {
    const { project, job } = setup()
    const snaps = createSnapshots({ dir: job, root: project })
    const files: JobFile[] = []
    await write(snaps, files, project, 'src/a.ts', 'A')
    await write(snaps, files, project, 'src/b.ts', 'B')
    const [a, b] = files as [JobFile, JobFile]
    await snaps.discard(files, ['src/a.ts'])
    a.decision = 'accepted'
    expect(existsSync(join(job, 'snap', a.snapshot))).toBe(false)
    expect(existsSync(join(job, 'snap', b.snapshot))).toBe(true)
    await snaps.discard(files, ['src/b.ts'])
    expect(existsSync(join(job, 'snap'))).toBe(false)
  })

  it('si falta la copia, el archivo queda en `failed`', async () => {
    const { project, job } = setup()
    const snaps = createSnapshots({ dir: job, root: project })
    const files: JobFile[] = []
    await write(snaps, files, project, 'src/a.ts', 'A')
    await snaps.afterHash(files)
    rmSync(join(job, 'snap'), { recursive: true })
    expect(await snaps.restore(files, null, false)).toEqual({
      restored: [],
      conflicts: [],
      failed: ['src/a.ts']
    })
  })
})

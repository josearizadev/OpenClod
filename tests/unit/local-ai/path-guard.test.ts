import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createGuard, MAX_FILE_BYTES } from '../../../src/main/services/local-ai/path-guard'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function setup(): { project: string; claude: string; outside: string } {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'openclod-guard-')))
  dirs.push(base)
  const project = join(base, 'proyecto')
  const claude = join(base, '.claude')
  const outside = join(base, 'fuera')
  for (const d of [
    project,
    join(project, 'src'),
    join(project, 'docs'),
    join(project, '.git'),
    claude,
    outside
  ]) {
    mkdirSync(d)
  }
  writeFileSync(join(project, 'src', 'a.ts'), 'export {}\n')
  writeFileSync(join(project, 'docs', 'leeme.md'), '# Hola\n')
  writeFileSync(join(project, '.git', 'config'), '[core]\n')
  writeFileSync(join(project, '.env'), 'TOKEN=x\n')
  writeFileSync(join(project, '.env.example'), 'TOKEN=\n')
  writeFileSync(join(outside, 'secreto.txt'), 'x')
  return { project, claude, outside }
}

describe('createGuard', () => {
  it('lee dentro del proyecto con la ruta relativa y el tamaño', async () => {
    const { project, claude } = setup()
    const guard = createGuard({ root: project, allowedDirs: ['src'], claudeDir: claude })
    const result = await guard.read('src/a.ts')
    expect(result).toMatchObject({ ok: true, rel: 'src/a.ts', exists: true, size: 10 })
    expect(await guard.read('docs/leeme.md')).toMatchObject({ ok: true })
  })

  it('rechaza `..`, rutas absolutas fuera y archivos que no existen al leer', async () => {
    const { project, claude, outside } = setup()
    const guard = createGuard({ root: project, allowedDirs: ['.'], claudeDir: claude })
    const up = await guard.read('../fuera/secreto.txt')
    expect(up.ok).toBe(false)
    if (!up.ok) expect(up.reason).toContain('fuera del proyecto')
    expect((await guard.read(join(outside, 'secreto.txt'))).ok).toBe(false)
    expect((await guard.write('src/../../fuera/nuevo.txt')).ok).toBe(false)
    const missing = await guard.read('src/no.ts')
    expect(missing.ok).toBe(false)
    if (!missing.ok) expect(missing.reason).toContain('No existe')
  })

  it('acepta una ruta absoluta dentro del proyecto', async () => {
    const { project, claude } = setup()
    const guard = createGuard({ root: project, allowedDirs: ['src'], claudeDir: claude })
    expect(await guard.read(join(project, 'src', 'a.ts'))).toMatchObject({
      ok: true,
      rel: 'src/a.ts'
    })
  })

  it('rechaza `.env` y permite `.env.example`', async () => {
    const { project, claude } = setup()
    const guard = createGuard({ root: project, allowedDirs: ['.'], claudeDir: claude })
    const env = await guard.read('.env')
    expect(env.ok).toBe(false)
    if (!env.ok) expect(env.reason).toContain('secretos')
    expect((await guard.write('src/.env.local')).ok).toBe(false)
    expect((await guard.write('src/server.pem')).ok).toBe(false)
    expect(await guard.read('.env.example')).toMatchObject({ ok: true })
  })

  it('rechaza `.git` en cualquier tramo', async () => {
    const { project, claude } = setup()
    const guard = createGuard({ root: project, allowedDirs: ['.'], claudeDir: claude })
    expect((await guard.read('.git/config')).ok).toBe(false)
    expect((await guard.write('.GIT/hooks/pre-commit')).ok).toBe(false)
    expect((await guard.write('src/sub/.git/x')).ok).toBe(false)
  })

  it('rechaza binarios y archivos de más de 1 MB', async () => {
    const { project, claude } = setup()
    writeFileSync(join(project, 'src', 'logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2]))
    writeFileSync(join(project, 'src', 'grande.txt'), 'a'.repeat(MAX_FILE_BYTES + 1))
    const guard = createGuard({ root: project, allowedDirs: ['src'], claudeDir: claude })
    const binary = await guard.read('src/logo.png')
    expect(binary.ok).toBe(false)
    if (!binary.ok) expect(binary.reason).toContain('binario')
    expect((await guard.write('src/logo.png')).ok).toBe(false)
    const big = await guard.read('src/grande.txt')
    expect(big.ok).toBe(false)
    if (!big.ok) expect(big.reason).toContain('1 MB')
  })

  it('rechaza leer o escribir una carpeta', async () => {
    const { project, claude } = setup()
    const guard = createGuard({ root: project, allowedDirs: ['.'], claudeDir: claude })
    expect((await guard.read('src')).ok).toBe(false)
    expect((await guard.write('src')).ok).toBe(false)
  })

  it('solo escribe en las carpetas permitidas; `.` permite todo el proyecto', async () => {
    const { project, claude } = setup()
    const limited = createGuard({ root: project, allowedDirs: ['src', 'tests'], claudeDir: claude })
    expect(await limited.write('src/nuevo/b.ts')).toMatchObject({
      ok: true,
      exists: false,
      rel: 'src/nuevo/b.ts'
    })
    expect(await limited.write('tests/b.test.ts')).toMatchObject({ ok: true, exists: false })
    const outside = await limited.write('docs/leeme.md')
    expect(outside.ok).toBe(false)
    if (!outside.ok) expect(outside.reason).toContain('src/, tests/')
    // `srcx` no está dentro de `src`.
    expect((await limited.write('srcx/a.ts')).ok).toBe(false)
    // Leer sí se puede fuera de las carpetas permitidas.
    expect((await limited.read('docs/leeme.md')).ok).toBe(true)

    const all = createGuard({ root: project, allowedDirs: ['.'], claudeDir: claude })
    expect(await all.write('docs/leeme.md')).toMatchObject({ ok: true, exists: true })
    expect(await all.write('raiz.txt')).toMatchObject({ ok: true, exists: false })
  })

  it('rechaza la carpeta de Claude Code aunque esté dentro del proyecto', async () => {
    const { project } = setup()
    const claude = join(project, '.claude')
    mkdirSync(claude)
    writeFileSync(join(claude, 'settings.json'), '{}')
    const guard = createGuard({ root: project, allowedDirs: ['.'], claudeDir: claude })
    expect((await guard.read('.claude/settings.json')).ok).toBe(false)
    expect((await guard.write('.claude/nuevo.json')).ok).toBe(false)
  })

  it('rechaza un enlace simbólico que sale del proyecto, también para crear dentro', async (ctx) => {
    const { project, claude, outside } = setup()
    try {
      symlinkSync(outside, join(project, 'src', 'enlace'), 'junction')
    } catch {
      ctx.skip()
    }
    const guard = createGuard({ root: project, allowedDirs: ['src'], claudeDir: claude })
    expect((await guard.read('src/enlace/secreto.txt')).ok).toBe(false)
    expect((await guard.write('src/enlace/secreto.txt')).ok).toBe(false)
    expect((await guard.write('src/enlace/nuevo/x.ts')).ok).toBe(false)
  })

  it('no lanza con argumentos raros', async () => {
    const { project, claude } = setup()
    const guard = createGuard({ root: project, allowedDirs: ['src'], claudeDir: claude })
    expect((await guard.read('')).ok).toBe(false)
    expect((await guard.read(42 as unknown as string)).ok).toBe(false)
    expect((await guard.write('src/\0x.ts')).ok).toBe(false)
  })
})

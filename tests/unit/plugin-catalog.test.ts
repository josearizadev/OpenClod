import { mkdtemp, mkdir, readFile, rm, writeFile, copyFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  DIRECTORY_CACHE,
  parseDirectoryMeta,
  parseMarketplaceMeta,
  readCatalogMeta,
  safeUrl
} from '../../src/main/services/plugins/plugin-catalog-meta'
import {
  CATALOG_VERSION,
  parseSavedCatalog,
  readSavedCatalog,
  saveCatalog,
  type SavedCatalog
} from '../../src/main/services/plugins/plugin-catalog-store'
import { PluginCli, type CliResult } from '../../src/main/services/plugins/plugin-cli'
import { PluginService } from '../../src/main/services/plugins/plugin-service'
import type { AvailablePlugin } from '../../src/shared/plugins'

const DIR = join(__dirname, '../fixtures/plugins')
const fixture = (name: string): string => readFileSync(join(DIR, name), 'utf8')
const json = (name: string): unknown => JSON.parse(fixture(name))

describe('safeUrl', () => {
  it('solo http(s), sin credenciales', () => {
    expect(safeUrl('https://example.com/a')).toBe('https://example.com/a')
    expect(safeUrl('http://example.com')).toBe('http://example.com/')
    for (const bad of [
      'javascript:alert(1)',
      'file:///etc/passwd',
      'ftp://x',
      'https://u:p@x.com',
      'no es url',
      42
    ])
      expect(safeUrl(bad), String(bad)).toBeUndefined()
  })
})

describe('parseMarketplaceMeta', () => {
  const meta = parseMarketplaceMeta(json('marketplace-meta.json'), 'claude-plugins-official')

  it('autor, categoría y web por id', () => {
    expect(meta.get('42crunch-api-security-testing@claude-plugins-official')).toEqual({
      author: '42Crunch',
      category: 'security',
      homepage: 'https://42crunch.com/'
    })
    expect(meta.get('hookify@claude-plugins-official')).toMatchObject({
      author: 'Anthropic',
      category: 'productivity'
    })
  })

  it('nunca el correo; categoría en minúsculas; URL rara fuera; sin nombre, nada', () => {
    const entry = meta.get('con-correo@claude-plugins-official')
    expect(entry).toEqual({ author: 'Ana', category: 'development' })
    expect(JSON.stringify([...meta.values()])).not.toContain('@example.com')
    expect([...meta.keys()].every((id) => /^[\w.-]+@claude-plugins-official$/.test(id))).toBe(true)
  })

  it('forma inesperada → mapa vacío', () => {
    for (const raw of [null, 'x', [], { plugins: 'x' }, { plugins: [1, null] }])
      expect(parseMarketplaceMeta(raw, 'm').size).toBe(0)
  })
})

describe('parseDirectoryMeta', () => {
  const meta = parseDirectoryMeta(json('directory-cache.json'))

  it('nombre para mostrar, versión, fecha y revisión por id del CLI', () => {
    expect(meta.get('superpowers@anthropic-plugin-directory')).toMatchObject({
      displayName: 'Superpowers',
      version: '7.1.0',
      reviewed: 'partner'
    })
    expect(meta.get('superpowers@anthropic-plugin-directory')?.updatedAt).toMatch(
      /^\d{4}-\d{2}-\d{2}T/
    )
    // Mismo nombre: no se repite como nombre para mostrar.
    expect(meta.get('frontend-design@anthropic-plugin-directory')).toMatchObject({
      reviewed: 'anthropic'
    })
    expect(meta.get('frontend-design@anthropic-plugin-directory')?.displayName).toBeUndefined()
  })

  it('editor y documentación', () => {
    expect(meta.get('quickbooks-labs@anthropic-plugin-directory')).toMatchObject({
      displayName: 'Intuit QuickBooks',
      author: 'Intuit',
      documentation: 'https://free.app.intuit.com/quickbooks-labs'
    })
  })

  it('sin revisar, sin sello; entradas raras fuera sin lanzar', () => {
    expect(meta.get('humanizer-blader@anthropic-plugin-directory')?.reviewed).toBeUndefined()
    // `raro`: nombre que no es texto, enlace javascript: y checks rotos → nada que aportar.
    expect(meta.has('raro@anthropic-plugin-directory')).toBe(false)
    expect(meta.size).toBe(4)
    for (const raw of [null, {}, { listings: [] }, { listings: 'x', entryNames: {} }])
      expect(parseDirectoryMeta(raw).size).toBe(0)
  })
})

describe('readCatalogMeta', () => {
  let dir: string

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'plugin-meta-'))
    await mkdir(join(dir, 'plugins', 'mk', '.claude-plugin'), { recursive: true })
    await copyFile(join(DIR, 'directory-cache.json'), join(dir, 'plugins', DIRECTORY_CACHE))
    await copyFile(
      join(DIR, 'marketplace-meta.json'),
      join(dir, 'plugins', 'mk', '.claude-plugin', 'marketplace.json')
    )
  })
  afterAll(() => rm(dir, { recursive: true, force: true }))

  it('junta directorio y marketplaces; sin archivos, vacío', async () => {
    const meta = await readCatalogMeta({
      pluginsDir: join(dir, 'plugins'),
      marketplaces: [
        { name: 'claude-plugins-official', installLocation: join(dir, 'plugins', 'mk') },
        { name: 'sin-copia' },
        { name: 'no-existe', installLocation: join(dir, 'nada') }
      ]
    })
    expect(meta.get('superpowers@anthropic-plugin-directory')?.reviewed).toBe('partner')
    expect(meta.get('context7@claude-plugins-official')?.author).toBe('Upstash')
    expect((await readCatalogMeta({ marketplaces: [] })).size).toBe(0)
  })
})

const plugin = (id: string, patch: Partial<AvailablePlugin> = {}): AvailablePlugin => {
  const [name = '', marketplace = ''] = id.split('@')
  return {
    id,
    name,
    marketplace,
    source: { kind: 'relative', path: `./plugins/${name}` },
    installed: false,
    official: true,
    ...patch
  }
}

describe('copia guardada del catálogo', () => {
  let dir: string
  beforeAll(async () => (dir = await mkdtemp(join(tmpdir(), 'plugin-catalog-'))))
  afterAll(() => rm(dir, { recursive: true, force: true }))

  it('guarda y vuelve a leer lo mismo', async () => {
    const file = join(dir, 'sub', 'plugin-catalog.json')
    const saved: SavedCatalog = { fetchedAt: 1000, plugins: [plugin('a@m', { author: 'Ana' })] }
    await saveCatalog(file, saved)
    expect(await readSavedCatalog(file)).toEqual(saved)
    expect(JSON.parse(await readFile(file, 'utf8')).version).toBe(CATALOG_VERSION)
  })

  it('archivo raro, de otra versión o que no existe → null; entradas raras fuera', async () => {
    expect(await readSavedCatalog(join(dir, 'no-existe.json'))).toBeNull()
    expect(parseSavedCatalog('no es json')).toBeNull()
    expect(parseSavedCatalog(JSON.stringify({ version: 99, fetchedAt: 1, plugins: [] }))).toBeNull()
    expect(parseSavedCatalog(JSON.stringify({ version: CATALOG_VERSION, plugins: [] }))).toBeNull()
    const mixed = parseSavedCatalog(
      JSON.stringify({
        version: CATALOG_VERSION,
        fetchedAt: 5,
        plugins: [plugin('a@m'), { id: '--x@m' }, null, plugin('b@m', { source: null as never })]
      })
    )
    expect(mixed?.plugins.map((p) => p.id)).toEqual(['a@m'])
    const bad = join(dir, 'roto.json')
    await writeFile(bad, '{"version":1,', 'utf8')
    expect(await readSavedCatalog(bad)).toBeNull()
  })
})

describe('PluginService · Explorar', () => {
  const ok = (stdout: string): CliResult => ({ code: 0, stdout, stderr: '' })

  function setup(saved: SavedCatalog | null = null): {
    service: PluginService
    availableRuns: () => number
    save: ReturnType<typeof vi.fn>
    release: () => void
  } {
    let availableRuns = 0
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => (release = resolve))
    const runner = vi.fn(async (args: string[]): Promise<CliResult> => {
      const line = args.join(' ')
      if (line === 'list --json --available') {
        availableRuns++
        if (saved) await gate
        return ok(fixture('list-available.json'))
      }
      if (line === 'marketplace list --json') return ok(fixture('marketplace-list.json'))
      return ok('[]')
    })
    const save = vi.fn(async () => undefined)
    const service = new PluginService({
      cli: new PluginCli(runner),
      homeDir: 'C:\\Users\\user',
      catalogFile: 'C:\\datos\\plugin-catalog.json',
      readSaved: async () => saved,
      save,
      readMeta: async () =>
        new Map([
          ['hookify@claude-plugins-official', { author: 'Anthropic', category: 'productivity' }]
        ])
    })
    return { service, availableRuns: () => availableRuns, save, release }
  }

  it('availablePage: página filtrada, total, tamaño del catálogo y recuentos', async () => {
    const { service, save } = setup()
    const first = await service.availablePage({ sort: 'name', offset: 0, limit: 2 })
    expect(first.items).toHaveLength(2)
    expect(first.total).toBe(first.catalogSize)
    expect(first.stale).toBe(false)
    expect(first.fetchedAt).toBeTypeOf('number')
    expect(first.marketplaces.reduce((a, m) => a + m.count, 0)).toBe(first.catalogSize)
    expect(first.categories).toEqual([{ name: 'productivity', count: 1 }])
    // El fixture trae instalaciones pero ninguna fecha: «Recientes» no se ofrecería.
    expect(first.counted).toBeGreaterThan(0)
    expect(first.dated).toBe(0)

    const second = await service.availablePage({ sort: 'name', offset: 2, limit: 2 })
    expect(second.items[0]!.id).not.toBe(first.items[0]!.id)

    const hookify = await service.availablePage({
      sort: 'installs',
      offset: 0,
      limit: 10,
      category: 'productivity'
    })
    expect(hookify.items.map((p) => p.id)).toEqual(['hookify@claude-plugins-official'])
    expect(hookify.items[0]).toMatchObject({ author: 'Anthropic', installed: true })

    // Se guarda una copia con los metadatos.
    expect(save).toHaveBeenCalledTimes(1)
    const [, catalog] = save.mock.calls[0] as [string, SavedCatalog]
    expect(catalog.plugins.find((p) => p.id === 'hookify@claude-plugins-official')?.author).toBe(
      'Anthropic'
    )
  })

  it('con copia guardada: la da al momento, la renueva por detrás y avisa', async () => {
    const saved: SavedCatalog = { fetchedAt: 1, plugins: [plugin('viejo@claude-plugins-official')] }
    const { service, availableRuns, release } = setup(saved)
    const changed = vi.fn()
    service.onCatalogChanged(changed)

    const page = await service.availablePage({ sort: 'name', offset: 0, limit: 10 })
    expect(page.items.map((p) => p.id)).toEqual(['viejo@claude-plugins-official'])
    expect(page).toMatchObject({ stale: true, fetchedAt: 1 })
    expect(availableRuns()).toBe(1)
    expect(changed).not.toHaveBeenCalled()

    release()
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1))
    const fresh = await service.availablePage({ sort: 'name', offset: 0, limit: 100 })
    expect(fresh.stale).toBe(false)
    expect(fresh.items.some((p) => p.id === 'viejo@claude-plugins-official')).toBe(false)
    expect(availableRuns()).toBe(1)
  })
})

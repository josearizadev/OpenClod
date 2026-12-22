import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  countByMarketplace,
  marketplaceSourceError,
  pluginsFromMarketplace,
  sortMarketplaces
} from '../../src/renderer/src/lib/plugins'
import { parseAvailable } from '../../src/main/services/plugins/plugin-parse'
import {
  BUILTIN_MARKETPLACE,
  MARKETPLACE_SOURCE_MAX,
  OFFICIAL_MARKETPLACE,
  type InstalledPlugin,
  type Marketplace
} from '../../src/shared/plugins'

const DIR = join(__dirname, '../fixtures/plugins')

function installed(id: string): InstalledPlugin {
  const [name = '', marketplace = ''] = id.split('@')
  return { id, name, marketplace, scope: 'user', enabled: true, hasOptions: false }
}

const market = (name: string, builtIn = false): Marketplace => ({
  name,
  source: name,
  official: false,
  builtIn
})

describe('marketplaceSourceError', () => {
  it('acepta owner/repo, URLs https y git@ y rutas absolutas', () => {
    for (const source of [
      'anthropics/claude-plugins-official',
      '  owner/repo  ',
      'https://github.com/owner/repo.git',
      'git@github.com:owner/repo.git',
      'C:\\Users\\user\\Mis marketplaces\\uno',
      '/home/user/marketplace'
    ])
      expect(marketplaceSourceError(source), source).toBeNull()
  })

  it('rechaza lo vacío, lo largo y lo que no tiene una forma válida', () => {
    for (const source of [
      '',
      '   ',
      'owner/repo; rm -rf /',
      'owner repo',
      '../fuera',
      'C:\\a\\..\\b',
      'http://ejemplo.com/repo',
      '-x/y',
      'relativa\\carpeta',
      `${'a'.repeat(MARKETPLACE_SOURCE_MAX)}/b`
    ])
      expect(marketplaceSourceError(source), source).not.toBeNull()
  })
})

describe('marketplaces', () => {
  it('cuenta los plugins de cada marketplace en el catálogo real', () => {
    const parsed = parseAvailable(
      readFileSync(join(DIR, 'list-available.json'), 'utf8'),
      new Set([OFFICIAL_MARKETPLACE])
    )
    if (!parsed.ok) throw new Error('fixture no válido')
    const counts = countByMarketplace(parsed.available)
    const total = [...counts.values()].reduce((a, b) => a + b, 0)
    expect(total).toBe(parsed.available.length)
    expect(counts.get(OFFICIAL_MARKETPLACE)).toBeGreaterThan(0)
  })

  it('ordena por nombre y deja el de serie al final', () => {
    const sorted = sortMarketplaces([market(BUILTIN_MARKETPLACE, true), market('b'), market('a')])
    expect(sorted.map((m) => m.name)).toEqual(['a', 'b', BUILTIN_MARKETPLACE])
  })

  it('lista los instalados que vienen del marketplace que se quita', () => {
    const list = [installed('uno@mk'), installed('dos@otro'), installed('tres@mk')]
    expect(pluginsFromMarketplace(list, 'mk').map((p) => p.id)).toEqual(['uno@mk', 'tres@mk'])
    expect(pluginsFromMarketplace(list, 'nada')).toEqual([])
  })
})

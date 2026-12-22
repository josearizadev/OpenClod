import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  installCountLabel,
  installWarnings,
  installWithConfirmation,
  monogram,
  monogramColor,
  pluginLinks,
  repositoryUrl,
  sourceRows
} from '../../src/renderer/src/lib/plugins'
import { parseAvailable, parseOpResult } from '../../src/main/services/plugins/plugin-parse'
import {
  AvailableQueryCache,
  facetCounts,
  filterAvailable
} from '../../src/main/services/plugins/plugin-catalog-query'
import {
  OFFICIAL_MARKETPLACE,
  type AvailablePlugin,
  type PluginInventory,
  type PluginOpResult
} from '../../src/shared/plugins'

const DIR = join(__dirname, '../fixtures/plugins')
const fixture = (name: string): string => readFileSync(join(DIR, name), 'utf8')

function catalog(): AvailablePlugin[] {
  const parsed = parseAvailable(fixture('list-available.json'), new Set([OFFICIAL_MARKETPLACE]))
  if (!parsed.ok) throw new Error('fixture no válido')
  return parsed.available
}

const byId = (id: string): AvailablePlugin => {
  const plugin = catalog().find((p) => p.id === id)
  if (!plugin) throw new Error(id)
  return plugin
}

function inventory(patch: Partial<PluginInventory> = {}): PluginInventory {
  return {
    commands: [],
    skills: [],
    agents: [],
    hooks: [],
    mcpServers: [],
    lsp: false,
    known: true,
    ...patch
  }
}

describe('filterAvailable', () => {
  const all = { query: '', marketplace: '', sort: 'installs' as const }

  it('filtra por marketplace y por texto en el nombre o la descripción', () => {
    const list = catalog()
    const official = filterAvailable(list, { ...all, marketplace: OFFICIAL_MARKETPLACE })
    expect(official.length).toBeGreaterThan(0)
    expect(official.every((p) => p.marketplace === OFFICIAL_MARKETPLACE)).toBe(true)

    const hookify = filterAvailable(list, { ...all, query: '  HOOKIFY ' })
    expect(hookify.map((p) => p.id).sort()).toEqual([
      'hookify@anthropic-plugin-directory',
      'hookify@claude-plugins-official'
    ])
  })

  it('ordena por instalaciones (sin dato, al final) o por nombre', () => {
    const list: AvailablePlugin[] = [
      { ...byId('hookify@claude-plugins-official'), installCount: 5 },
      { ...byId('context7@claude-plugins-official'), installCount: 50 },
      { ...byId('agent-sdk-dev@claude-plugins-official'), installCount: undefined }
    ]
    expect(filterAvailable(list, all).map((p) => p.name)).toEqual([
      'context7',
      'hookify',
      'agent-sdk-dev'
    ])
    expect(filterAvailable(list, { ...all, sort: 'name' }).map((p) => p.name)).toEqual([
      'agent-sdk-dev',
      'context7',
      'hookify'
    ])
  })

  it('no cambia la lista de entrada', () => {
    const list = catalog()
    const ids = list.map((p) => p.id)
    filterAvailable(list, { ...all, sort: 'name' })
    expect(list.map((p) => p.id)).toEqual(ids)
  })

  it('filtra por categoría y por revisados; busca también en autor y nombre para mostrar', () => {
    const list: AvailablePlugin[] = [
      { ...byId('hookify@claude-plugins-official'), category: 'development', author: 'Ana' },
      { ...byId('context7@claude-plugins-official'), category: 'database', reviewed: 'partner' },
      { ...byId('agent-sdk-dev@claude-plugins-official'), displayName: 'Kit del SDK' }
    ]
    expect(filterAvailable(list, { ...all, category: 'database' }).map((p) => p.name)).toEqual([
      'context7'
    ])
    expect(filterAvailable(list, { ...all, reviewedOnly: true }).map((p) => p.name)).toEqual([
      'context7'
    ])
    expect(filterAvailable(list, { ...all, query: 'ana' }).map((p) => p.name)).toEqual(['hookify'])
    expect(filterAvailable(list, { ...all, query: 'kit del' }).map((p) => p.name)).toEqual([
      'agent-sdk-dev'
    ])
  })

  it('recientes: por fecha de actualización, sin fecha al final', () => {
    const list: AvailablePlugin[] = [
      { ...byId('hookify@claude-plugins-official'), updatedAt: '2026-01-02T00:00:00.000Z' },
      { ...byId('context7@claude-plugins-official') },
      { ...byId('agent-sdk-dev@claude-plugins-official'), updatedAt: '2026-12-01T00:00:00.000Z' }
    ]
    expect(filterAvailable(list, { ...all, sort: 'recent' }).map((p) => p.name)).toEqual([
      'agent-sdk-dev',
      'hookify',
      'context7'
    ])
  })

  it('populares: sin número de instalaciones, los revisados van antes', () => {
    const list: AvailablePlugin[] = [
      { ...byId('hookify@claude-plugins-official'), installCount: undefined },
      { ...byId('context7@claude-plugins-official'), installCount: undefined, reviewed: 'partner' },
      { ...byId('agent-sdk-dev@claude-plugins-official'), installCount: 0 }
    ]
    expect(filterAvailable(list, all).map((p) => p.name)).toEqual([
      'agent-sdk-dev',
      'context7',
      'hookify'
    ])
  })

  it('facetCounts: de más a menos, sin vacíos', () => {
    const counts = facetCounts(catalog(), (p) => p.marketplace)
    expect(counts.map((c) => c.name).sort()).toEqual([
      'anthropic-plugin-directory',
      'claude-plugins-official',
      'prueba-local'
    ])
    expect(counts.reduce((a, c) => a + c.count, 0)).toBe(catalog().length)
    for (let i = 1; i < counts.length; i++)
      expect(counts[i - 1]!.count).toBeGreaterThanOrEqual(counts[i]!.count)
    expect(facetCounts(catalog(), () => undefined)).toEqual([])
  })

  it('AvailableQueryCache: reutiliza el filtrado mientras no cambien lista ni filtro', () => {
    const cache = new AvailableQueryCache()
    const list = catalog()
    const a = cache.filtered(list, { ...all, sort: 'name' })
    expect(cache.filtered(list, { ...all, sort: 'name', query: '  ' })).toBe(a)
    expect(cache.filtered(list, { ...all, sort: 'installs' })).not.toBe(a)
    const other = [...list]
    expect(cache.filtered(other, { ...all, sort: 'installs' })).not.toBe(a)
    expect(cache.facetsOf(other)).toBe(cache.facetsOf(other))
  })
})

describe('presentación', () => {
  it('monogram: iniciales de una o dos palabras', () => {
    expect(monogram('Superpowers')).toBe('S')
    expect(monogram('frontend-design')).toBe('FD')
    expect(monogram('agentSdkDev')).toBe('AS')
    expect(monogram('42crunch api')).toBe('4A')
    expect(monogram('---')).toBe('?')
  })

  it('monogramColor: estable y nunca gris', () => {
    const ids = catalog().map((p) => p.id)
    for (const id of ids) {
      expect(monogramColor(id)).toBe(monogramColor(id))
      expect(monogramColor(id)).not.toBe('gray')
    }
  })

  it('installCountLabel: número compacto', () => {
    expect(installCountLabel(1)).toBe('1 instalación')
    expect(installCountLabel(950)).toMatch(/^950 instalaciones$/)
    expect(installCountLabel(4115)).not.toContain('4115')
  })

  it('repositoryUrl: sin .git, ssh → https y carpeta del plugin en GitHub', () => {
    expect(
      repositoryUrl(byId('42crunch-api-security-testing@claude-plugins-official').source)
    ).toBe('https://github.com/42Crunch-AI/claude-plugins/tree/v1.5.5/plugins/api-security-testing')
    expect(repositoryUrl({ kind: 'git', url: 'git@gitlab.com:o/r.git' })).toBe(
      'https://gitlab.com/o/r'
    )
    expect(repositoryUrl({ kind: 'git', url: 'https://github.com/o/r', path: './x/' })).toBe(
      'https://github.com/o/r/tree/HEAD/x'
    )
    expect(repositoryUrl({ kind: 'git', url: 'file:///etc' })).toBeUndefined()
    expect(repositoryUrl({ kind: 'relative', path: './a' })).toBeUndefined()
  })

  it('pluginLinks: web, documentación y repositorio, sin repetir', () => {
    const links = pluginLinks({
      homepage: 'https://github.com/o/r',
      documentation: 'https://docs.example.com/',
      source: { kind: 'git', url: 'https://github.com/o/r.git' }
    })
    expect(links.map((l) => [l.kind, l.url])).toEqual([
      ['homepage', 'https://github.com/o/r'],
      ['documentation', 'https://docs.example.com/']
    ])
    // Web que es el propio repositorio con `.git`, y carpeta del plugin dentro de él.
    const repo = pluginLinks({
      homepage: 'https://github.com/obra/superpowers.git',
      source: { kind: 'git', url: 'https://github.com/obra/superpowers.git', path: 'p', ref: 'v1' }
    })
    expect(repo.map((l) => [l.kind, l.url])).toEqual([
      ['homepage', 'https://github.com/obra/superpowers']
    ])
  })
})

describe('sourceRows', () => {
  it('relativo: la ruta dentro del marketplace', () => {
    expect(sourceRows(byId('hookify@claude-plugins-official').source)).toEqual([
      { label: 'Dentro del marketplace', value: './plugins/hookify', mono: true }
    ])
  })

  it('git: repositorio, ruta, rama y commit acortado', () => {
    const rows = sourceRows(byId('42crunch-api-security-testing@claude-plugins-official').source)
    expect(rows.map((r) => [r.label, r.value])).toEqual([
      ['Repositorio', 'https://github.com/42Crunch-AI/claude-plugins.git'],
      ['Ruta', 'plugins/api-security-testing'],
      ['Rama o etiqueta', 'v1.5.5'],
      ['Commit', 'faf5305385de']
    ])
  })

  it('comando: el comando que declara el marketplace', () => {
    expect(sourceRows(byId('por-comando@prueba-local').source)).toEqual([
      { label: 'Comando del marketplace', value: 'node -e "console.log(1)"', mono: true }
    ])
  })
})

describe('installWarnings', () => {
  it('nada que avisar en un plugin oficial sin hooks ni MCP', () => {
    expect(installWarnings(byId('agent-sdk-dev@claude-plugins-official'), inventory())).toEqual([])
  })

  it('hooks y MCP del inventario, comando y marketplace no oficial', () => {
    const warnings = installWarnings(
      byId('por-comando@prueba-local'),
      inventory({ hooks: ['PreToolUse'], mcpServers: ['context7'] })
    )
    expect(warnings).toHaveLength(4)
    expect(warnings.join(' ')).toMatch(/hooks.*MCP.*comando.*oficial/s)
  })

  it('sin inventario aún, solo lo que se sabe del catálogo', () => {
    expect(installWarnings(byId('por-comando@prueba-local'), null)).toHaveLength(2)
  })
})

describe('installWithConfirmation', () => {
  /** Respuesta real del CLI con un comando por aceptar (marketplace local de prueba). */
  const needsCommand = parseOpResult(fixture('op-install-shown-command.stdout.txt'))
  const ok = parseOpResult(fixture('op-install-ok.json'))

  it('el fixture real da un comando por aceptar con su huella', () => {
    expect(needsCommand).toEqual({
      kind: 'needs-command',
      command: 'node -e "console.log(1)"',
      sha256: 'cbbaeb7c2100f8f7e13d7dd149ef54a4855b00db11cb8e3bd776f4dde4f36af7'
    })
  })

  function fakeInstall(results: PluginOpResult[]): {
    install: (sha?: string) => Promise<PluginOpResult | null>
    calls: (string | undefined)[]
  } {
    const calls: (string | undefined)[] = []
    return {
      calls,
      install: async (sha) => {
        calls.push(sha)
        return results.shift() ?? null
      }
    }
  }

  it('sin comando, instala a la primera y no pregunta', async () => {
    const fake = fakeInstall([ok])
    const asked: string[] = []
    const result = await installWithConfirmation(fake.install, async (c) => {
      asked.push(c)
      return true
    })
    expect(result).toEqual(ok)
    expect(fake.calls).toEqual([undefined])
    expect(asked).toEqual([])
  })

  it('con comando aceptado, repite la instalación con la huella de ese comando', async () => {
    const fake = fakeInstall([needsCommand, ok])
    const asked: string[] = []
    const result = await installWithConfirmation(fake.install, async (c) => {
      asked.push(c)
      return true
    })
    expect(result).toEqual(ok)
    expect(asked).toEqual(['node -e "console.log(1)"'])
    expect(fake.calls).toEqual([
      undefined,
      'cbbaeb7c2100f8f7e13d7dd149ef54a4855b00db11cb8e3bd776f4dde4f36af7'
    ])
  })

  it('con comando rechazado, no vuelve a llamar', async () => {
    const fake = fakeInstall([needsCommand, ok])
    const result = await installWithConfirmation(fake.install, async () => false)
    expect(result).toEqual({ kind: 'cancelled' })
    expect(fake.calls).toEqual([undefined])
  })

  it('si el comando cambia entre medias, lo vuelve a pedir y acepta solo el nuevo', async () => {
    const changed: PluginOpResult = {
      kind: 'needs-command',
      command: 'otro',
      sha256: 'b'.repeat(64)
    }
    const fake = fakeInstall([needsCommand, changed, ok])
    const asked: string[] = []
    const result = await installWithConfirmation(fake.install, async (c) => {
      asked.push(c)
      return true
    })
    expect(result).toEqual(ok)
    expect(asked).toEqual(['node -e "console.log(1)"', 'otro'])
    expect(fake.calls.at(-1)).toBe('b'.repeat(64))
  })

  it('un error o una llamada que no se hizo se devuelven tal cual', async () => {
    const error: PluginOpResult = { kind: 'error', message: 'no' }
    expect(await installWithConfirmation(fakeInstall([error]).install, async () => true)).toEqual(
      error
    )
    expect(await installWithConfirmation(fakeInstall([]).install, async () => true)).toBeNull()
  })
})

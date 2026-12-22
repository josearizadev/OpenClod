import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  cleanText,
  countMissingOptions,
  parseAvailable,
  parseInstalled,
  parseMarketplaces,
  parseOpResult,
  parseOptions,
  toSource
} from '../../src/main/services/plugins/plugin-parse'
import { MarketplaceNameSchema, PluginIdSchema } from '../../src/shared/plugins'

const DIR = join(__dirname, '../fixtures/plugins')
const fixture = (name: string): string => readFileSync(join(DIR, name), 'utf8')

describe('PluginIdSchema y MarketplaceNameSchema', () => {
  it('aceptan ids nombre@marketplace', () => {
    expect(PluginIdSchema.safeParse('context7@claude-plugins-official').success).toBe(true)
    expect(MarketplaceNameSchema.safeParse('prueba-local').success).toBe(true)
  })

  it('rechazan espacios, barras, opciones y ids sin marketplace', () => {
    for (const id of [
      'context7',
      'a b@m',
      'a/b@m',
      '--yes@m',
      'a@-m',
      'a@m;rm',
      'a@b@c',
      '@m',
      'a@'
    ])
      expect(PluginIdSchema.safeParse(id).success, id).toBe(false)
    expect(PluginIdSchema.safeParse(`${'a'.repeat(101)}@m`).success).toBe(false)
    for (const name of ['owner/repo', '-x', ''])
      expect(MarketplaceNameSchema.safeParse(name).success, name).toBe(false)
  })
})

describe('cleanText', () => {
  it('quita caracteres de control y recorta', () => {
    expect(cleanText('a\u0000b\u001b[31mc\u0085', 100)).toBe('a b [31mc')
    expect(cleanText('x'.repeat(20), 10)).toBe(`${'x'.repeat(9)}…`)
    expect(cleanText('   ', 10)).toBeUndefined()
    expect(cleanText(42, 10)).toBeUndefined()
  })

  it('en modo varias líneas conserva los saltos', () => {
    expect(cleanText('uno\r\ndos\u0007', 100, true)).toBe('uno\ndos')
  })
})

describe('parseInstalled', () => {
  it('lee list.json con nombre y marketplace sacados del id', () => {
    const res = parseInstalled(fixture('list.json'))
    expect(res).toMatchObject({ ok: true, dropped: 0 })
    expect(res.items.map((p) => p.id)).toEqual([
      'claude-security@claude-plugins-official',
      'context7@claude-plugins-official',
      'hookify@claude-plugins-official'
    ])
    expect(res.items[0]).toMatchObject({
      name: 'claude-security',
      marketplace: 'claude-plugins-official',
      version: '0.13.1',
      scope: 'user',
      enabled: true,
      hasOptions: true
    })
    expect(res.items[0]!.installPath).toContain('claude-security')
    expect(res.items[1]!.hasOptions).toBe(false)
  })

  it('no copia la configuración de los servidores MCP', () => {
    const res = parseInstalled(fixture('list.json'))
    expect(JSON.stringify(res)).not.toContain('mcp.context7.com')
    expect(res.items[1]).not.toHaveProperty('mcpServers')
  })

  it('lee el estado efectivo visto desde un proyecto', () => {
    const res = parseInstalled(fixture('list-project.json'))
    expect(res.items.find((p) => p.name === 'context7')).toMatchObject({
      scope: 'user',
      enabled: false
    })
  })

  it('descarta entradas rotas y tolera ámbitos desconocidos', () => {
    const res = parseInstalled(
      JSON.stringify([
        { id: 'bueno@m', scope: 'otro', enabled: true, extra: 1 },
        { id: 'sin-marketplace' },
        { id: 'a b@m' },
        null,
        'texto',
        { version: '1' }
      ])
    )
    expect(res).toMatchObject({ ok: true, dropped: 5 })
    expect(res.items).toEqual([
      {
        id: 'bueno@m',
        name: 'bueno',
        marketplace: 'm',
        scope: 'unknown',
        enabled: true,
        hasOptions: false,
        version: undefined,
        installPath: undefined
      }
    ])
  })

  it('salida que no es JSON o no es una lista → ok: false', () => {
    expect(parseInstalled('Error: unknown command')).toEqual({ ok: false, items: [], dropped: 0 })
    expect(parseInstalled('{}')).toEqual({ ok: false, items: [], dropped: 0 })
    expect(parseInstalled('')).toEqual({ ok: false, items: [], dropped: 0 })
  })

  it('recorta la versión', () => {
    const res = parseInstalled(JSON.stringify([{ id: 'a@m', version: 'v'.repeat(80) }]))
    expect(res.items[0]!.version).toHaveLength(50)
  })
})

describe('parseAvailable', () => {
  const official = new Set(['claude-plugins-official'])

  it('lee list-available.json con instalados y disponibles', () => {
    const res = parseAvailable(fixture('list-available.json'), official)
    expect(res.ok).toBe(true)
    expect(res.dropped).toBe(0)
    expect(res.installed).toHaveLength(3)
    expect(res.available).toHaveLength(19)
  })

  it('marca los instalados por id exacto', () => {
    const res = parseAvailable(fixture('list-available.json'), official)
    const byId = new Map(res.available.map((p) => [p.id, p]))
    expect(byId.get('hookify@claude-plugins-official')!.installed).toBe(true)
    expect(byId.get('hookify@anthropic-plugin-directory')!.installed).toBe(false)
  })

  it('convierte las fuentes reales', () => {
    const res = parseAvailable(fixture('list-available.json'), official)
    const byId = new Map(res.available.map((p) => [p.id, p]))
    expect(byId.get('hookify@claude-plugins-official')).toMatchObject({
      name: 'hookify',
      marketplace: 'claude-plugins-official',
      source: { kind: 'relative', path: './plugins/hookify' },
      installCount: 64601,
      official: true
    })
    expect(byId.get('agent-sdk-dev@anthropic-plugin-directory')!.source).toEqual({
      kind: 'git',
      url: 'https://github.com/anthropics/claude-plugins-official',
      path: 'plugins/agent-sdk-dev',
      ref: undefined,
      sha: 'c9308d8f85c0dd11919e9c9620743e5246980241'
    })
    expect(byId.get('ai-plugins@claude-plugins-official')!.source).toMatchObject({
      kind: 'git',
      url: 'https://github.com/endorlabs/ai-plugins.git'
    })
    expect(byId.get('sap-ux-fiori-tools@claude-plugins-official')!.source).toMatchObject({
      kind: 'git',
      ref: 'main'
    })
    expect(byId.get('por-comando@prueba-local')!.source).toEqual({
      kind: 'command',
      command: 'node -e "console.log(1)"',
      mode: 'copy'
    })
  })

  it('oficial: el directorio de serie siempre; los demás solo si se indican', () => {
    const res = parseAvailable(fixture('list-available.json'))
    const byId = new Map(res.available.map((p) => [p.id, p]))
    expect(byId.get('hookify@anthropic-plugin-directory')!.official).toBe(true)
    expect(byId.get('hookify@claude-plugins-official')!.official).toBe(false)
    expect(byId.get('por-comando@prueba-local')!.official).toBe(false)
  })

  it('sin descripción ni nombre usa el del id', () => {
    const res = parseAvailable(
      JSON.stringify({ installed: [], available: [{ pluginId: 'x@m', source: './x' }] })
    )
    expect(res.available[0]).toMatchObject({ name: 'x', description: undefined })
  })

  it('descarta entradas rotas y deja las fuentes raras como desconocidas', () => {
    const res = parseAvailable(
      JSON.stringify({
        installed: [{ id: 'roto' }],
        available: [
          { pluginId: 'sin arroba', source: './x' },
          { pluginId: 'a@m', source: { source: 'svn', url: 'svn://x' } },
          { pluginId: 'b@m', source: 42 },
          { pluginId: 'c@m', installCount: -1, source: './c' },
          { name: 'sin-id' }
        ]
      })
    )
    expect(res.dropped).toBe(4)
    expect(res.available.map((p) => p.id)).toEqual(['a@m', 'b@m'])
    expect(res.available[0]!.source).toEqual({
      kind: 'unknown',
      raw: '{"source":"svn","url":"svn://x"}'
    })
    expect(res.available[1]!.source).toEqual({ kind: 'unknown', raw: '42' })
  })

  it('limpia textos que vienen del plugin', () => {
    const res = parseAvailable(
      JSON.stringify({
        available: [
          {
            pluginId: 'a@m',
            name: 'nom\u001bbre',
            description: `línea\nuna\u0000 ${'d'.repeat(2000)}`,
            source: './a'
          }
        ]
      })
    )
    expect(res.available[0]!.name).toBe('nom bre')
    expect(res.available[0]!.description).toHaveLength(1000)
    // eslint-disable-next-line no-control-regex
    expect(res.available[0]!.description).not.toMatch(/[\u0000-\u001f]/)
  })

  it('salida sin `available` → ok: false', () => {
    expect(parseAvailable('[]').ok).toBe(false)
    expect(parseAvailable('no json').ok).toBe(false)
  })
})

describe('toSource', () => {
  it('admite npm y github aunque el catálogo real no los traiga', () => {
    expect(toSource({ source: 'npm', package: '@org/plugin' })).toEqual({
      kind: 'npm',
      package: '@org/plugin'
    })
    expect(toSource({ source: 'github', repo: 'owner/repo', ref: 'v1' })).toMatchObject({
      kind: 'git',
      url: 'https://github.com/owner/repo',
      ref: 'v1'
    })
  })

  it('una forma conocida sin sus campos queda como desconocida', () => {
    expect(toSource({ source: 'git-subdir' }).kind).toBe('unknown')
    expect(toSource({ source: 'command', command: '' }).kind).toBe('unknown')
    expect(toSource(null)).toEqual({ kind: 'unknown', raw: 'null' })
  })

  it('recorta el texto de una fuente desconocida', () => {
    const res = toSource({ source: 'raro', blob: 'x'.repeat(1000) })
    expect(res.kind === 'unknown' && res.raw.length).toBe(200)
  })
})

describe('parseMarketplaces', () => {
  it('lee marketplace-list.json', () => {
    const res = parseMarketplaces(fixture('marketplace-list.json'))
    expect(res).toMatchObject({ ok: true, dropped: 0 })
    expect(res.items[0]).toMatchObject({
      name: 'claude-plugins-official',
      source: 'github: anthropics/claude-plugins-official',
      official: true,
      builtIn: false
    })
    expect(res.items[0]!.installLocation).toContain('claude-plugins-official')
    expect(res.items[1]).toMatchObject({ name: 'prueba-local', official: false, builtIn: false })
    expect(res.items[1]!.source).toContain('mk-local')
  })

  it('el nombre oficial con otro origen no cuenta como oficial', () => {
    const res = parseMarketplaces(
      JSON.stringify([
        {
          name: 'claude-plugins-official',
          source: 'github',
          repo: 'alguien/claude-plugins-official'
        },
        { name: 'claude-plugins-official', source: 'git', url: 'https://example.com/x.git' }
      ])
    )
    expect(res.items.map((m) => m.official)).toEqual([false, false])
    expect(res.items[1]!.source).toBe('https://example.com/x.git')
  })

  it('descarta nombres no válidos y tolera salida rota', () => {
    const res = parseMarketplaces(
      JSON.stringify([{ name: 'a/b' }, { source: 'github' }, { name: 'ok' }])
    )
    expect(res).toMatchObject({ ok: true, dropped: 2 })
    expect(res.items[0]).toMatchObject({ name: 'ok', source: '' })
    expect(parseMarketplaces('{').ok).toBe(false)
  })
})

describe('parseOptions', () => {
  it('lee las opciones sin configurar', () => {
    const res = parseOptions(fixture('configure-unset.json'))
    expect(res).toMatchObject({ ok: true, dropped: 0 })
    expect(res.items).toEqual([
      {
        key: 'live_view',
        title: 'Live scan view',
        description: expect.stringContaining('Show a live map'),
        required: false,
        sensitive: false,
        isSet: false
      }
    ])
    expect(countMissingOptions(res.items)).toBe(1)
  })

  it('marca las configuradas', () => {
    const res = parseOptions(fixture('configure-set.json'))
    expect(res.items[0]!.isSet).toBe(true)
    expect(countMissingOptions(res.items)).toBe(0)
  })

  it('sin opciones → lista vacía', () => {
    expect(parseOptions(fixture('configure-empty.json'))).toEqual({
      ok: true,
      items: [],
      dropped: 0
    })
  })

  it('nunca deja salir los valores, aunque vengan', () => {
    const secret = 'sk-secreto-123'
    const res = parseOptions(
      JSON.stringify({
        pluginId: 'a@m',
        schema: {
          api_key: {
            type: 'string',
            title: 'API key',
            sensitive: true,
            required: true,
            default: secret,
            options: [secret],
            value: secret
          },
          region: { type: 'string', default: `${secret}-2` }
        },
        inputs: { api_key: secret, region: `${secret}-2` },
        choices: { api_key: [secret] },
        configured: ['api_key'],
        unconfigured: ['region', 'extra']
      })
    )
    expect(JSON.stringify(res)).not.toContain(secret)
    expect(res.items).toEqual([
      {
        key: 'api_key',
        title: 'API key',
        description: undefined,
        required: true,
        sensitive: true,
        isSet: true
      },
      {
        key: 'region',
        title: undefined,
        description: undefined,
        required: false,
        sensitive: false,
        isSet: false
      },
      { key: 'extra', required: false, sensitive: false, isSet: false }
    ])
    for (const option of res.items)
      expect(Object.keys(option).sort()).toEqual(
        expect.arrayContaining(['isSet', 'key', 'required', 'sensitive'])
      )
  })

  it('descarta claves raras y tolera salida rota', () => {
    const res = parseOptions(
      JSON.stringify({ schema: { 'mala clave': {}, buena: { title: 3 }, ok: {} }, configured: 'x' })
    )
    expect(res.items.map((o) => o.key)).toEqual(['ok'])
    expect(res.dropped).toBe(2)
    expect(parseOptions('[]').ok).toBe(false)
    expect(parseOptions('nada').ok).toBe(false)
  })
})

describe('parseOpResult', () => {
  it('resultados ok', () => {
    for (const name of [
      'op-install-ok.json',
      'op-enable.json',
      'op-disable.json',
      'op-disable-local.json',
      'op-update.json',
      'op-uninstall.json',
      'op-marketplace-update.json'
    ])
      expect(parseOpResult(fixture(name)).kind, name).toBe('ok')
    expect(parseOpResult(fixture('op-install-ok.json'))).toEqual({
      kind: 'ok',
      message: 'Successfully installed plugin: context7@claude-plugins-official (scope: user)'
    })
  })

  it('conserva el salto de línea del mensaje', () => {
    const res = parseOpResult(fixture('op-install-options.json'))
    expect(res.kind === 'ok' && res.message).toContain('\n1 userConfig option not yet set')
  })

  it('errores con el mensaje del CLI', () => {
    expect(parseOpResult(fixture('op-install-not-found.json'))).toEqual({
      kind: 'error',
      message: 'Plugin "no-existe" not found in marketplace "claude-plugins-official"'
    })
    expect(parseOpResult(fixture('op-uninstall-not-installed.json')).kind).toBe('error')
  })

  it('comando por aceptar: toma la última línea, tras el texto para personas', () => {
    expect(parseOpResult(fixture('op-install-shown-command.stdout.txt'))).toEqual({
      kind: 'needs-command',
      command: 'node -e "console.log(1)"',
      sha256: 'cbbaeb7c2100f8f7e13d7dd149ef54a4855b00db11cb8e3bd776f4dde4f36af7'
    })
  })

  it('command_source_refused sin shownCommand es un error normal', () => {
    const res = parseOpResult(fixture('op-install-command-refused.stdout.txt'))
    expect(res).toMatchObject({ kind: 'error', message: expect.stringContaining('mode "link"') })
  })

  it('shownCommand con sha no válido o caracteres de control → error', () => {
    const line = (shownCommand: unknown): string =>
      JSON.stringify({ outcome: 'failed', message: 'm', shownCommand })
    expect(parseOpResult(line({ command: 'ls', sha256: 'abc' })).kind).toBe('error')
    expect(
      parseOpResult(line({ command: 'ls\u001b[2K; rm -rf x', sha256: 'a'.repeat(64) })).kind
    ).toBe('error')
    expect(parseOpResult(line({ command: 'ls\r\nrm', sha256: 'a'.repeat(64) })).kind).toBe('error')
    expect(parseOpResult(line({ command: 'x'.repeat(5000), sha256: 'a'.repeat(64) })).kind).toBe(
      'error'
    )
  })

  it('salida sin línea JSON o sin mensaje', () => {
    expect(parseOpResult('')).toEqual({
      kind: 'error',
      message: 'No se pudo leer la respuesta de Claude Code'
    })
    expect(parseOpResult('{roto\n[1,2]')).toMatchObject({ kind: 'error' })
    expect(parseOpResult('{"outcome":"failed"}')).toEqual({
      kind: 'error',
      message: 'Claude Code no pudo completar la operación'
    })
    expect(parseOpResult('{"outcome":"ok"}')).toEqual({ kind: 'ok' })
  })

  it('ignora líneas JSON posteriores que no son de resultado', () => {
    const stdout = `${fixture('op-enable.json').trim()}\n{"otra":"cosa"}\n`
    expect(parseOpResult(stdout).kind).toBe('ok')
  })
})

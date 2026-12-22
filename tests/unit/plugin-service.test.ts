import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  PluginCli,
  READ_TIMEOUT_MS,
  WRITE_TIMEOUT_MS,
  type CliResult,
  type RunOptions
} from '../../src/main/services/plugins/plugin-cli'
import { PluginService, type PluginChange } from '../../src/main/services/plugins/plugin-service'
import type { PluginInventory } from '../../src/shared/plugins'

const DIR = join(__dirname, '../fixtures/plugins')
const fixture = (name: string): string => readFileSync(join(DIR, name), 'utf8')

const HOME = 'C:\\Users\\user'
const PROJECT = 'Z:\\web\\proyecto'
const MK_LOCATION =
  'C:\\Users\\user\\AppData\\Local\\Temp\\plugins-fixture\\claude\\plugins\\marketplaces\\claude-plugins-official'
const SHA = 'cbbaeb7c2100f8f7e13d7dd149ef54a4855b00db11cb8e3bd776f4dde4f36af7'

const ok = (stdout: string): CliResult => ({ code: 0, stdout, stderr: '' })
const failed = (stdout: string): CliResult => ({ code: 1, stdout, stderr: '', reason: 'failed' })

interface Call {
  args: string[]
  options: RunOptions
}

/** Ejecutor falso: responde con los fixtures según los argumentos. */
interface Setup {
  service: PluginService
  calls: Call[]
  runs: (sub: string) => Call[]
  changes: PluginChange[]
  readInventory: ReturnType<typeof vi.fn>
  readDescription: ReturnType<typeof vi.fn>
  logger: { info: ReturnType<typeof vi.fn>; warn: ReturnType<typeof vi.fn> }
}

function setup(
  overrides: (args: string[], options: RunOptions) => CliResult | undefined = () => undefined
): Setup {
  const calls: Call[] = []
  const runner = vi.fn(async (args: string[], options: RunOptions): Promise<CliResult> => {
    calls.push({ args, options })
    const custom = overrides(args, options)
    if (custom) return custom
    const line = args.join(' ')
    if (line === 'list --json')
      return ok(fixture(options.cwd === PROJECT ? 'list-project.json' : 'list.json'))
    if (line === 'list --json --available') return ok(fixture('list-available.json'))
    if (line === 'marketplace list --json') return ok(fixture('marketplace-list.json'))
    if (args[0] === 'configure') {
      return ok(
        fixture(
          args[1] === 'claude-security@claude-plugins-official'
            ? 'configure-unset.json'
            : 'configure-empty.json'
        )
      )
    }
    if (args[0] === 'details') return ok(fixture('details-hookify.txt'))
    if (args[0] === 'install') return ok(fixture('op-install-ok.json'))
    if (args[0] === 'update') return ok(fixture('op-update.json'))
    if (args[0] === 'uninstall') return ok(fixture('op-uninstall.json'))
    if (args[0] === 'enable') return ok(fixture('op-enable.json'))
    if (args[0] === 'disable')
      return ok(fixture(args.includes('local') ? 'op-disable-local.json' : 'op-disable.json'))
    if (args[0] === 'marketplace') return ok(fixture('op-marketplace-update.json'))
    return failed('')
  })
  const logger = { info: vi.fn(), warn: vi.fn() }
  const inventory: PluginInventory = {
    commands: ['hookify'],
    skills: [],
    agents: [],
    hooks: ['PreToolUse'],
    mcpServers: [],
    lsp: false,
    known: true
  }
  const readInventory = vi.fn(async () => ({ ...inventory }))
  const readDescription = vi.fn(async () => 'Del manifiesto')
  const service = new PluginService({
    cli: new PluginCli(runner, logger),
    homeDir: HOME,
    logger,
    readInventory,
    readDescription
  })
  const changes: PluginChange[] = []
  service.onChanged((c) => changes.push(c))
  const runs = (sub: string): Call[] => calls.filter((c) => c.args[0] === sub)
  return { service, calls, runs, changes, readInventory, readDescription, logger }
}

describe('PluginService · lecturas', () => {
  it('installed: `list --json` desde la carpeta personal, sin ruta de instalación', async () => {
    const { service, calls } = setup()
    const list = await service.installed()
    expect(calls[0]).toEqual({
      args: ['list', '--json'],
      options: { cwd: HOME, timeoutMs: READ_TIMEOUT_MS }
    })
    expect(list.map((p) => p.id)).toEqual([
      'claude-security@claude-plugins-official',
      'context7@claude-plugins-official',
      'hookify@claude-plugins-official'
    ])
    expect(list[0]).toMatchObject({
      name: 'claude-security',
      scope: 'user',
      enabled: true,
      hasOptions: true
    })
    expect(list[0]).not.toHaveProperty('installPath')
    expect(JSON.stringify(list)).not.toContain('mcp.context7.com')
  })

  it('installed: descripción del manifiesto o, si ya están, de los disponibles', async () => {
    const { service, readDescription } = setup()
    expect((await service.installed())[0]!.description).toBe('Del manifiesto')
    expect(readDescription).toHaveBeenCalledTimes(3)
    await service.installed()
    expect(readDescription).toHaveBeenCalledTimes(3) // en memoria
    await service.available()
    const context7 = (await service.installed()).find((p) => p.name === 'context7')!
    expect(context7.description).toMatch(/^Upstash Context7/)
  })

  it('installed: añade el último error de carga por id o por nombre', async () => {
    const { service } = setup()
    service.setLoadErrors([
      { plugin: 'hookify', type: 'manifest', message: 'manifiesto no válido' },
      { plugin: 'context7@claude-plugins-official', type: 'dependency', message: 'falta x' }
    ])
    const list = await service.installed()
    expect(list.find((p) => p.name === 'hookify')!.loadError).toEqual({
      type: 'manifest',
      message: 'manifiesto no válido'
    })
    expect(list.find((p) => p.name === 'context7')!.loadError?.type).toBe('dependency')
    expect(list.find((p) => p.name === 'claude-security')!.loadError).toBeUndefined()
    service.setLoadErrors([])
    expect((await service.installed()).every((p) => !p.loadError)).toBe(true)
  })

  it('forProject: `list --json` con el cwd del proyecto', async () => {
    const { service, calls } = setup()
    const list = await service.forProject(PROJECT)
    expect(calls[0]!.options.cwd).toBe(PROJECT)
    expect(list.find((p) => p.name === 'context7')!.enabled).toBe(false)
  })

  it('available: carga una vez, en paralelo comparte la llamada y `refresh` la repite', async () => {
    const { service, runs, calls } = setup()
    const [a, b] = await Promise.all([service.available(), service.available()])
    expect(a).toBe(b)
    expect(calls.filter((c) => c.args.includes('--available'))).toHaveLength(1)
    expect(a.find((p) => p.id === 'hookify@claude-plugins-official')).toMatchObject({
      installed: true,
      official: true
    })
    expect(a.find((p) => p.id === 'por-comando@prueba-local')).toMatchObject({
      installed: false,
      official: false
    })
    await service.available()
    expect(calls.filter((c) => c.args.includes('--available'))).toHaveLength(1)
    await service.available(true)
    expect(calls.filter((c) => c.args.includes('--available'))).toHaveLength(2)
    expect(runs('marketplace')).toHaveLength(1) // la lista de marketplaces también queda en memoria
  })

  it('marketplaces: los añadidos más el directorio de serie, con recuento si ya hay disponibles', async () => {
    const { service } = setup()
    const before = await service.marketplaces()
    expect(before.map((m) => [m.name, m.official, m.builtIn])).toEqual([
      ['claude-plugins-official', true, false],
      ['prueba-local', false, false],
      ['anthropic-plugin-directory', true, true]
    ])
    expect(before[0]).not.toHaveProperty('installLocation')
    expect(before[0]!.pluginCount).toBeUndefined()
    await service.available()
    const after = await service.marketplaces()
    expect(after.find((m) => m.name === 'prueba-local')!.pluginCount).toBe(1)
    expect(after.find((m) => m.builtIn)!.pluginCount).toBeGreaterThan(0)
  })

  it('inventory: instalado → su carpeta y el coste de `details`', async () => {
    const { service, readInventory, calls } = setup()
    const inv = await service.inventory('hookify@claude-plugins-official')
    const path =
      'C:\\Users\\user\\AppData\\Local\\Temp\\plugins-fixture\\claude\\plugins\\cache\\claude-plugins-official\\hookify\\0.1.1'
    expect(readInventory).toHaveBeenCalledWith(path, path)
    expect(calls.some((c) => c.args.join(' ') === 'details hookify@claude-plugins-official')).toBe(
      true
    )
    expect(inv).toMatchObject({ known: true, commands: ['hookify'] })
    expect(inv.tokens).toBeGreaterThan(0)
  })

  it('inventory: disponible con origen relativo → carpeta del marketplace como raíz', async () => {
    const { service, readInventory } = setup()
    const inv = await service.inventory('agent-sdk-dev@claude-plugins-official')
    expect(readInventory).toHaveBeenCalledWith(
      join(MK_LOCATION, './plugins/agent-sdk-dev'),
      MK_LOCATION
    )
    expect(inv.known).toBe(true)
  })

  it('inventory: repositorio externo, por comando o desconocido → known: false', async () => {
    const { service, readInventory } = setup()
    for (const id of [
      'adobe-for-creativity@claude-plugins-official',
      'por-comando@prueba-local',
      'no-existe@claude-plugins-official'
    ]) {
      expect((await service.inventory(id)).known).toBe(false)
    }
    expect(readInventory).not.toHaveBeenCalled()
  })

  it('inventory: sin coste si `details` falla', async () => {
    const { service } = setup((args) => (args[0] === 'details' ? failed('') : undefined))
    expect((await service.inventory('hookify@claude-plugins-official')).tokens).toBeUndefined()
  })

  it('options: solo claves y estado, nunca valores, y sin registrar la salida', async () => {
    const { service, logger } = setup()
    const options = await service.options('claude-security@claude-plugins-official')
    expect(options).toEqual([expect.objectContaining({ key: 'live_view', isSet: false })])
    expect(JSON.stringify(options)).not.toContain('valor-borrado')
    expect(JSON.stringify(logger.info.mock.calls)).not.toContain('valor-borrado')
  })

  it('lecturas con errores: binario sin `plugin`, tiempo agotado o salida rara → UNAVAILABLE', async () => {
    const cases: [CliResult, RegExp][] = [
      [{ code: null, stdout: '', stderr: '', reason: 'missing' }, /no permite gestionar plugins/],
      [
        { code: 1, stdout: '', stderr: "error: unknown command 'plugin'", reason: 'failed' },
        /no permite/
      ],
      [{ code: null, stdout: '', stderr: '', reason: 'timeout' }, /no respondió a tiempo/],
      [ok('esto no es JSON'), /No se pudo leer la respuesta/]
    ]
    for (const [result, message] of cases) {
      const { service, logger } = setup(() => result)
      await expect(service.installed()).rejects.toMatchObject({
        code: 'UNAVAILABLE',
        message: expect.stringMatching(message)
      })
      if (result.stdout) expect(logger.warn).toHaveBeenCalled()
    }
  })
})

describe('PluginService · instalar', () => {
  it('instala en ámbito de usuario, sin -y, marca el disponible y avisa', async () => {
    const { service, runs, changes } = setup()
    await service.available()
    const result = await service.install('context7@anthropic-plugin-directory')
    expect(runs('install')[0]).toEqual({
      args: ['install', 'context7@anthropic-plugin-directory', '--json', '-s', 'user'],
      options: { cwd: HOME, timeoutMs: WRITE_TIMEOUT_MS }
    })
    expect(result).toEqual({
      kind: 'ok',
      message: 'Successfully installed plugin: context7@claude-plugins-official (scope: user)'
    })
    expect(changes).toEqual([{ scope: 'user' }])
    const cached = (await service.available()).find(
      (p) => p.id === 'context7@anthropic-plugin-directory'
    )!
    expect(cached.installed).toBe(true)
  })

  it('con opciones sin configurar devuelve missingOptions', async () => {
    const { service } = setup((args) =>
      args[0] === 'install' ? ok(fixture('op-install-options.json')) : undefined
    )
    const result = await service.install('claude-security@claude-plugins-official')
    expect(result).toMatchObject({ kind: 'ok', missingOptions: 1 })
  })

  it('comando por aceptar: needs-command sin instalar; luego --accept-command, nunca -y', async () => {
    const { service, runs, changes } = setup((args) => {
      if (args[0] !== 'install') return undefined
      return args.includes('--accept-command')
        ? ok(fixture('op-install-ok.json'))
        : failed(fixture('op-install-shown-command.stdout.txt'))
    })
    const first = await service.install('por-comando@prueba-local')
    expect(first).toEqual({
      kind: 'needs-command',
      command: 'node -e "console.log(1)"',
      sha256: SHA
    })
    expect(changes).toEqual([])
    const second = await service.install('por-comando@prueba-local', SHA)
    expect(second.kind).toBe('ok')
    expect(runs('install')[1]!.args).toEqual([
      'install',
      'por-comando@prueba-local',
      '--json',
      '-s',
      'user',
      '--accept-command',
      SHA
    ])
    for (const call of runs('install')) {
      expect(call.args).not.toContain('-y')
      expect(call.args).not.toContain('--yes')
    }
    expect(changes).toEqual([{ scope: 'user' }])
  })

  it('un id que no está en el catálogo no llega al CLI (p. ej. `paquete@npm`)', async () => {
    const { service, runs } = setup()
    const result = await service.install('paquete@npm')
    expect(result).toMatchObject({ kind: 'error', message: expect.stringMatching(/marketplaces/) })
    expect(runs('install')).toHaveLength(0)
  })

  it('error del CLI: se devuelve su mensaje, sin aviso ni reintento', async () => {
    const { service, runs, changes } = setup((args) =>
      args[0] === 'install' ? failed(fixture('op-install-not-found.json')) : undefined
    )
    const result = await service.install('hookify@claude-plugins-official')
    expect(result).toEqual({
      kind: 'error',
      message: 'Plugin "no-existe" not found in marketplace "claude-plugins-official"'
    })
    expect(runs('install')).toHaveLength(1)
    expect(changes).toEqual([])
  })

  it('tiempo agotado → error «no respondió a tiempo»', async () => {
    const { service } = setup((args) =>
      args[0] === 'install' ? { code: null, stdout: '', stderr: '', reason: 'timeout' } : undefined
    )
    expect(await service.install('hookify@claude-plugins-official')).toEqual({
      kind: 'error',
      message: 'Claude Code no respondió a tiempo'
    })
  })

  it('dos operaciones a la vez sobre el mismo plugin → BUSY', async () => {
    let release: (() => void) | undefined
    const runner = async (args: string[]): Promise<CliResult> => {
      const line = args.join(' ')
      if (line === 'list --json --available') return ok(fixture('list-available.json'))
      if (line === 'marketplace list --json') return ok(fixture('marketplace-list.json'))
      if (line === 'list --json') return ok(fixture('list.json'))
      if (args[0] === 'configure') return ok(fixture('configure-empty.json'))
      return new Promise((r) => (release = () => r(ok(fixture('op-install-ok.json')))))
    }
    const service = new PluginService({
      cli: new PluginCli(runner),
      homeDir: HOME,
      readDescription: async () => undefined
    })
    await service.available()
    await service.installed()
    const first = service.install('hookify@claude-plugins-official')
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))
    await expect(service.uninstall('hookify@claude-plugins-official', false)).rejects.toMatchObject(
      {
        code: 'BUSY'
      }
    )
    release!()
    expect((await first).kind).toBe('ok')
  })
})

describe('PluginService · actualizar, desinstalar y activar', () => {
  it('update de uno: en su ámbito y con --accept-command si se da', async () => {
    const { service, runs, changes } = setup()
    const result = await service.update('context7@claude-plugins-official', SHA)
    expect(runs('update')[0]!.args).toEqual([
      'update',
      'context7@claude-plugins-official',
      '--json',
      '-s',
      'user',
      '--accept-command',
      SHA
    ])
    expect(result).toEqual({
      kind: 'ok',
      message: 'context7 is already at the latest version (c9308d8f85c0).'
    })
    expect(changes).toEqual([{ scope: 'user' }])
  })

  it('update de todos: uno a uno por los instalados y junta los resultados', async () => {
    const { service, runs } = setup((args) =>
      args[0] === 'update' && args[1] === 'hookify@claude-plugins-official'
        ? failed(fixture('op-install-shown-command.stdout.txt'))
        : undefined
    )
    const result = await service.update()
    expect(runs('update').map((c) => c.args[1])).toEqual([
      'claude-security@claude-plugins-official',
      'context7@claude-plugins-official',
      'hookify@claude-plugins-official'
    ])
    expect(result.kind).toBe('error')
    expect(result.kind === 'error' && result.message).toBe(
      'hookify: hay que aceptar un comando; actualízalo por separado'
    )
  })

  it('update de todos sin errores → ok', async () => {
    const { service, changes } = setup()
    const result = await service.update()
    expect(result.kind).toBe('ok')
    expect(changes).toEqual([{ scope: 'user' }])
  })

  it('uninstall: en el ámbito del instalado, --keep-data si se pide, y desmarca el disponible', async () => {
    const { service, runs, changes } = setup()
    await service.available()
    await service.uninstall('context7@claude-plugins-official', false)
    await service.uninstall('context7@claude-plugins-official', true)
    expect(runs('uninstall').map((c) => c.args)).toEqual([
      ['uninstall', 'context7@claude-plugins-official', '--json', '-s', 'user'],
      ['uninstall', 'context7@claude-plugins-official', '--json', '-s', 'user', '--keep-data']
    ])
    expect(runs('uninstall').every((c) => !c.args.includes('--prune'))).toBe(true)
    expect(
      (await service.available()).find((p) => p.id === 'context7@claude-plugins-official')!
        .installed
    ).toBe(false)
    expect(changes).toHaveLength(2)
  })

  it('uninstall con error: la lista queda como estaba y no avisa', async () => {
    const { service, changes } = setup((args) =>
      args[0] === 'uninstall' ? failed(fixture('op-uninstall-not-installed.json')) : undefined
    )
    await service.available()
    const result = await service.uninstall('context7@claude-plugins-official', false)
    expect(result.kind).toBe('error')
    expect(
      (await service.available()).find((p) => p.id === 'context7@claude-plugins-official')!
        .installed
    ).toBe(true)
    expect(changes).toEqual([])
  })

  it('setEnabled sin proyecto: en el ámbito del instalado, desde la carpeta personal', async () => {
    const { service, runs, changes } = setup()
    await service.setEnabled('context7@claude-plugins-official', false)
    await service.setEnabled('context7@claude-plugins-official', true)
    expect(runs('disable')[0]).toEqual({
      args: ['disable', 'context7@claude-plugins-official', '--json', '-s', 'user'],
      options: { cwd: HOME, timeoutMs: WRITE_TIMEOUT_MS }
    })
    expect(runs('enable')[0]!.args).toEqual([
      'enable',
      'context7@claude-plugins-official',
      '--json',
      '-s',
      'user'
    ])
    expect(changes).toEqual([{ scope: 'user' }, { scope: 'user' }])
  })

  it('setEnabled en un proyecto: ámbito local con su carpeta como cwd', async () => {
    const { service, runs, changes } = setup()
    const result = await service.setEnabled('context7@claude-plugins-official', false, PROJECT)
    expect(runs('disable')[0]).toEqual({
      args: ['disable', 'context7@claude-plugins-official', '--json', '-s', 'local'],
      options: { cwd: PROJECT, timeoutMs: WRITE_TIMEOUT_MS }
    })
    expect(result).toEqual({
      kind: 'ok',
      message: 'Successfully disabled plugin: context7 (scope: local)'
    })
    expect(changes).toEqual([{ scope: 'local', projectCwd: PROJECT }])
  })
})

describe('PluginService · marketplaces', () => {
  it('add: un único argumento, tiempo largo, vacía la caché de disponibles y avisa', async () => {
    const { service, calls, changes } = setup()
    await service.available()
    const result = await service.addMarketplace('owner/repo')
    expect(result.kind).toBe('ok')
    const add = calls.find((c) => c.args[1] === 'add')!
    expect(add).toEqual({
      args: ['marketplace', 'add', 'owner/repo', '--json'],
      options: { cwd: HOME, timeoutMs: WRITE_TIMEOUT_MS }
    })
    await service.available()
    expect(calls.filter((c) => c.args.includes('--available'))).toHaveLength(2)
    expect(changes).toEqual([{ scope: 'user' }])
  })

  it('add: un origen que parece una opción no llega al CLI', async () => {
    const { service, calls } = setup()
    expect((await service.addMarketplace('--help')).kind).toBe('error')
    expect(calls).toHaveLength(0)
  })

  it('remove: por nombre; el directorio de serie no se quita', async () => {
    const { service, calls } = setup()
    await service.removeMarketplace('prueba-local')
    expect(calls[0]!.args).toEqual(['marketplace', 'remove', 'prueba-local', '--json'])
    expect((await service.removeMarketplace('anthropic-plugin-directory')).kind).toBe('error')
    expect(calls).toHaveLength(1)
  })

  it('update de uno por nombre y de todos uno a uno', async () => {
    const { service, calls, changes } = setup()
    await service.updateMarketplace('claude-plugins-official')
    expect(calls[0]!.args).toEqual(['marketplace', 'update', 'claude-plugins-official', '--json'])
    calls.length = 0
    const result = await service.updateMarketplace()
    expect(calls.filter((c) => c.args[1] === 'update').map((c) => c.args)).toEqual([
      ['marketplace', 'update', 'claude-plugins-official', '--json'],
      ['marketplace', 'update', 'prueba-local', '--json']
    ])
    expect(result.kind).toBe('ok')
    expect(changes).toHaveLength(2)
  })

  it('dos operaciones de marketplace a la vez → BUSY', async () => {
    let release!: () => void
    const runner = async (args: string[]): Promise<CliResult> =>
      args[1] === 'add'
        ? new Promise((r) => (release = () => r(ok(fixture('op-marketplace-update.json')))))
        : ok(fixture('marketplace-list.json'))
    const service = new PluginService({ cli: new PluginCli(runner), homeDir: HOME })
    const first = service.addMarketplace('owner/repo')
    await expect(service.removeMarketplace('prueba-local')).rejects.toMatchObject({ code: 'BUSY' })
    release()
    expect((await first).kind).toBe('ok')
  })
})

describe('PluginService · onChanged', () => {
  it('se puede dar de baja y un oyente que lanza no rompe la operación', async () => {
    const { service, logger } = setup()
    const calls: PluginChange[] = []
    const off = service.onChanged((c) => calls.push(c))
    service.onChanged(() => {
      throw new Error('oyente roto')
    })
    expect((await service.setEnabled('context7@claude-plugins-official', true)).kind).toBe('ok')
    off()
    await service.setEnabled('context7@claude-plugins-official', true)
    expect(calls).toHaveLength(1)
    expect(logger.warn).toHaveBeenCalled()
  })
})

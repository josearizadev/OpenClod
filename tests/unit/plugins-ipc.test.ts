import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { invokeContract } from '../../src/shared/ipc-contract'
import { marketplaceSourceKind } from '../../src/shared/plugins'
import { TerminalOpenInputSchema } from '../../src/shared/terminal'
import { claudePluginConfigureLine } from '../../src/main/services/shell'
import type { PluginService } from '../../src/main/services/plugins/plugin-service'

type Listener = (event: IpcMainInvokeEvent, raw: unknown) => Promise<unknown>
const listeners = new Map<string, Listener>()

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, listener: Listener) => listeners.set(channel, listener)
  }
}))
vi.mock('../../src/main/window', () => ({
  isAppUrl: (url: string) => url.startsWith('http://localhost:5173')
}))
vi.mock('../../src/main/services/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))

const { registerPluginsIpc, checkMarketplaceSource } = await import('../../src/main/ipc/plugins')
const { PluginError } = await import('../../src/main/services/plugins/plugin-cli')

const PROJECT = '6f1c2b4e-8d3a-4f5b-9c7e-1a2b3c4d5e6f'
const ID = 'commit-commands@claude-plugins-official'
const SHA = 'a'.repeat(64)
const trusted = { senderFrame: { url: 'http://localhost:5173/#/plugins' } } as IpcMainInvokeEvent

const valid = (channel: keyof typeof invokeContract, input: unknown): boolean =>
  invokeContract[channel].input.safeParse(input).success

describe('esquemas de los canales plugins:*', () => {
  it('aceptan ids, sha y opciones bien formados', () => {
    expect(valid('plugins:inventory', { id: ID })).toBe(true)
    expect(valid('plugins:install', { id: ID, acceptSha: SHA })).toBe(true)
    expect(valid('plugins:update', {})).toBe(true)
    expect(valid('plugins:uninstall', { id: ID, keepData: true })).toBe(true)
    expect(valid('plugins:set-enabled', { id: ID, enabled: false, projectId: PROJECT })).toBe(true)
    expect(valid('plugins:available-page', { sort: 'installs', offset: 0, limit: 40 })).toBe(true)
    expect(
      valid('plugins:available-page', {
        query: 'git',
        marketplace: 'claude-plugins-official',
        category: 'development',
        reviewedOnly: true,
        sort: 'recent',
        offset: 80,
        limit: 100,
        refresh: true
      })
    ).toBe(true)
    expect(valid('plugins:marketplace-update', {})).toBe(true)
    expect(valid('plugins:marketplace-remove', { name: 'claude-plugins-official' })).toBe(true)
  })

  it('available-page: rechaza páginas enormes, órdenes que no existen y campos de más', () => {
    const base = { sort: 'name', offset: 0, limit: 40 }
    for (const input of [
      undefined,
      { ...base, limit: 101 },
      { ...base, limit: 0 },
      { ...base, offset: -1 },
      { ...base, offset: 1.5 },
      { ...base, sort: 'stars' },
      { ...base, query: 'x'.repeat(201) },
      { ...base, marketplace: '../x' },
      { ...base, category: 'x'.repeat(51) },
      { ...base, extra: true }
    ])
      expect(valid('plugins:available-page', input), JSON.stringify(input)).toBe(false)
  })

  it.each([
    'sin-arroba',
    '--yes@m',
    'a@-m',
    'a b@m',
    'a/b@m',
    'a@m;rm',
    '../x@m',
    `${'a'.repeat(101)}@m`,
    ''
  ])('rechaza el id %j', (id) => {
    expect(valid('plugins:install', { id })).toBe(false)
    expect(valid('plugins:options', { id })).toBe(false)
  })

  it.each(['A'.repeat(64), 'a'.repeat(63), 'g'.repeat(64), `${'a'.repeat(63)} `])(
    'rechaza el sha %j',
    (acceptSha) => expect(valid('plugins:install', { id: ID, acceptSha })).toBe(false)
  )

  it('rechaza campos de más, rutas y proyectos que no son uuid', () => {
    expect(valid('plugins:install', { id: ID, yes: true })).toBe(false)
    expect(valid('plugins:set-enabled', { id: ID, enabled: true, projectId: 'Z:\\repo' })).toBe(
      false
    )
    expect(valid('plugins:project', { projectId: 'x' })).toBe(false)
    expect(valid('plugins:uninstall', { id: ID })).toBe(false)
    expect(valid('plugins:marketplace-remove', { name: '-x' })).toBe(false)
    expect(valid('plugins:marketplace-remove', { name: 'a/b' })).toBe(false)
  })
})

describe('origen de marketplace-add', () => {
  it.each([
    ['anthropics/claude-plugins-official', 'github'],
    ['owner/repo.name', 'github'],
    ['https://github.com/owner/repo.git', 'url'],
    ['https://example.com/marketplace.json', 'url'],
    ['git@github.com:owner/repo.git', 'url'],
    ['C:\\Users\\user\\Mis plugins', 'path'],
    ['/home/user/plugins', 'path']
  ])('acepta %j como %s', (source, kind) => {
    expect(marketplaceSourceKind(source)).toBe(kind)
    expect(valid('plugins:marketplace-add', { source })).toBe(true)
  })

  it.each([
    'owner/repo; rm -rf /',
    'owner/repo && calc',
    'owner repo',
    'owner/repo extra',
    'https://example.com/a b',
    'https://example.com/$(whoami)',
    'http://example.com/repo',
    'file:///etc/passwd',
    '--help',
    '-x/y',
    '../fuera',
    'a/..',
    './local',
    'relativa/sin/barra/../x',
    'C:\\Users\\user\\..\\otro',
    'C:\\a;b',
    '/tmp/a\nb',
    'x'.repeat(501),
    ''
  ])('rechaza %j con INVALID_ARGS', (source) => {
    expect(valid('plugins:marketplace-add', { source })).toBe(false)
  })
})

describe('terminal plugin-configure', () => {
  const base = { cols: 80, rows: 24 }

  it('necesita un id de plugin válido, y solo ese tipo lo lleva', () => {
    const ok = TerminalOpenInputSchema.safeParse({
      ...base,
      kind: 'plugin-configure',
      pluginId: ID
    })
    expect(ok.success).toBe(true)
    for (const input of [
      { ...base, kind: 'plugin-configure' },
      { ...base, kind: 'plugin-configure', pluginId: 'x; rm -rf /@m' },
      { ...base, kind: 'plugin-configure', pluginId: '--yes@m' },
      { ...base, kind: 'shell', pluginId: ID }
    ])
      expect(TerminalOpenInputSchema.safeParse(input).success).toBe(false)
  })

  it('lanza `claude` con `/plugin configure <id>` y cierra el shell, con comillas por shell', () => {
    const bundled = 'C:\\Program Files\\OpenClod\\claude.exe'
    expect(claudePluginConfigureLine('powershell', { onPath: false, bundled }, ID)).toBe(
      `& '${bundled}' '/plugin configure ${ID}'; exit`
    )
    expect(claudePluginConfigureLine('cmd', { onPath: false, bundled }, ID)).toBe(
      `"${bundled}" "/plugin configure ${ID}" & exit`
    )
    expect(
      claudePluginConfigureLine('posix', { onPath: true, bundled: "/opt/a b/it's/claude" }, ID)
    ).toBe(`'/opt/a b/it'\\''s/claude' '/plugin configure ${ID}'; exit`)
    expect(claudePluginConfigureLine('posix', { onPath: true, bundled: null }, ID)).toBe(
      `claude '/plugin configure ${ID}'; exit`
    )
  })

  it('sin binario o con un id no válido no hay orden', () => {
    const claude = { onPath: true, bundled: null }
    expect(claudePluginConfigureLine('posix', { onPath: false, bundled: null }, ID)).toBeNull()
    expect(claudePluginConfigureLine('powershell', claude, 'a@m; calc')).toBeNull()
    expect(claudePluginConfigureLine('cmd', claude, 'a&b@m')).toBeNull()
    expect(claudePluginConfigureLine('posix', claude, '$(whoami)@m')).toBeNull()
  })
})

describe('registerPluginsIpc', () => {
  let dir: string
  let claudeDir: string
  let projectDir: string

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'plugins-ipc-'))
    claudeDir = join(dir, 'claude')
    projectDir = join(dir, 'repo')
    await mkdir(join(claudeDir, 'plugins'), { recursive: true })
    await mkdir(join(dir, 'market'))
    await mkdir(projectDir)
  })
  afterAll(() => rm(dir, { recursive: true, force: true }))

  const ok = { kind: 'ok' as const }
  const service = {
    installed: vi.fn(async () => []),
    setEnabled: vi.fn(async () => ok),
    forProject: vi.fn(async () => []),
    addMarketplace: vi.fn(async () => ok),
    install: vi.fn(async () => {
      throw new PluginError('BUSY', 'ocupado')
    })
  }
  const call = (channel: string, raw: unknown): Promise<unknown> => {
    const listener = listeners.get(channel)
    if (!listener) throw new Error(`${channel} sin registrar`)
    return listener(trusted, raw)
  }

  beforeEach(() => {
    listeners.clear()
    vi.clearAllMocks()
    registerPluginsIpc(service as unknown as PluginService, {
      claudeDir: () => claudeDir,
      projectPath: (id) => (id === PROJECT ? projectDir : null)
    })
  })

  it('resuelve el proyecto a su carpeta para el ámbito local', async () => {
    await call('plugins:set-enabled', { id: ID, enabled: false, projectId: PROJECT })
    expect(service.setEnabled).toHaveBeenCalledWith(ID, false, expect.stringContaining('repo'))
    await call('plugins:set-enabled', { id: ID, enabled: true })
    expect(service.setEnabled).toHaveBeenLastCalledWith(ID, true, undefined)
    const missing = await call('plugins:project', {
      projectId: '0b8a3c1d-2e4f-4a6b-8c9d-0e1f2a3b4c5d'
    })
    expect(missing).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } })
    expect(service.forProject).not.toHaveBeenCalled()
  })

  it('traduce PluginError a su código', async () => {
    expect(await call('plugins:install', { id: ID })).toEqual({
      ok: false,
      error: { code: 'BUSY', message: 'ocupado' }
    })
  })

  it('un id no válido no llega al servicio', async () => {
    const result = await call('plugins:set-enabled', { id: '--yes@m', enabled: true })
    expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_ARGS' } })
    expect(service.setEnabled).not.toHaveBeenCalled()
  })

  it('marketplace-add: una ruta tiene que existir y estar fuera de la carpeta de Claude Code', async () => {
    expect(await call('plugins:marketplace-add', { source: join(dir, 'market') })).toMatchObject({
      ok: true
    })
    expect(service.addMarketplace).toHaveBeenCalledTimes(1)
    for (const source of [join(dir, 'no-existe'), join(claudeDir, 'plugins'), 'a b']) {
      const result = await call('plugins:marketplace-add', { source })
      expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_ARGS' } })
    }
    expect(service.addMarketplace).toHaveBeenCalledTimes(1)
    await call('plugins:marketplace-add', { source: 'anthropics/claude-plugins-official' })
    expect(service.addMarketplace).toHaveBeenLastCalledWith('anthropics/claude-plugins-official')
  })

  it('checkMarketplaceSource deja pasar los orígenes remotos tal cual', async () => {
    expect(await checkMarketplaceSource('git@github.com:o/r.git', claudeDir)).toBe(
      'git@github.com:o/r.git'
    )
  })
})

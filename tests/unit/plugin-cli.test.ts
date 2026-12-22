import { describe, expect, it, vi } from 'vitest'
import {
  MAX_BUFFER,
  PluginCli,
  PluginError,
  createPluginRunner,
  describeArgs,
  pluginEnv,
  type CliResult,
  type ExecFileLike
} from '../../src/main/services/plugins/plugin-cli'

type Callback = (error: Error | null, stdout: string, stderr: string) => void
type Call = { file: string; args: string[]; options: Record<string, unknown> }

interface FakeExec {
  exec: ExecFileLike
  calls: Call[]
  end: ReturnType<typeof vi.fn>
}

function fakeExec(answer: (cb: Callback) => void): FakeExec {
  const end = vi.fn()
  const calls: Call[] = []
  const exec: ExecFileLike = (file, args, options, cb) => {
    calls.push({ file, args, options: { ...options } })
    answer(cb)
    return { stdin: { end } }
  }
  return { exec, calls, end }
}

function errorWith(props: Record<string, unknown>): Error {
  return Object.assign(new Error('fallo'), props)
}

describe('createPluginRunner', () => {
  it('lanza el binario con `plugin` delante, sin shell, sin ventana y sin entrada', async () => {
    const { exec, calls, end } = fakeExec((cb) => cb(null, '[]', ''))
    const run = createPluginRunner({
      claudePath: 'C:\\app\\claude.exe',
      customClaudeDir: () => null,
      env: { PATH: 'x' },
      execFile: exec
    })
    const result = await run(['list', '--json'], { cwd: 'C:\\Users\\user', timeoutMs: 20_000 })
    expect(result).toEqual({ code: 0, stdout: '[]', stderr: '' })
    expect(calls[0]).toEqual({
      file: 'C:\\app\\claude.exe',
      args: ['plugin', 'list', '--json'],
      options: {
        cwd: 'C:\\Users\\user',
        env: { PATH: 'x' },
        timeout: 20_000,
        windowsHide: true,
        maxBuffer: MAX_BUFFER
      }
    })
    expect(calls[0]!.options).not.toHaveProperty('shell')
    expect(end).toHaveBeenCalled()
  })

  it('usa `claude` del PATH si no hay binario y pasa CLAUDE_CONFIG_DIR si se eligió otra carpeta', async () => {
    const { exec, calls } = fakeExec((cb) => cb(null, '', ''))
    const run = createPluginRunner({
      claudePath: null,
      customClaudeDir: () => 'D:\\claude',
      env: { PATH: 'x' },
      execFile: exec
    })
    await run(['marketplace', 'list', '--json'], { cwd: 'C:\\', timeoutMs: 1 })
    expect(calls[0]!.file).toBe('claude')
    expect(calls[0]!.options['env']).toEqual({ PATH: 'x', CLAUDE_CONFIG_DIR: 'D:\\claude' })
  })

  it('distingue binario que falta, tiempo agotado y código de salida', async () => {
    const cases: [Error, CliResult['reason'], number | null][] = [
      [errorWith({ code: 'ENOENT' }), 'missing', null],
      [errorWith({ killed: true, signal: 'SIGTERM' }), 'timeout', null],
      [errorWith({ code: 1 }), 'failed', 1]
    ]
    for (const [error, reason, code] of cases) {
      const { exec } = fakeExec((cb) => cb(error, '{"outcome":"failed"}', 'err'))
      const run = createPluginRunner({
        claudePath: null,
        customClaudeDir: () => null,
        execFile: exec
      })
      const result = await run(['install', 'a@b', '--json'], { cwd: 'C:\\', timeoutMs: 1 })
      expect(result).toMatchObject({ reason, code, stdout: '{"outcome":"failed"}', stderr: 'err' })
    }
  })
})

describe('pluginEnv', () => {
  it('no toca el entorno original', () => {
    const env = { A: '1' }
    expect(pluginEnv({ customClaudeDir: () => 'X', env })).toEqual({
      A: '1',
      CLAUDE_CONFIG_DIR: 'X'
    })
    expect(env).toEqual({ A: '1' })
  })
})

describe('describeArgs', () => {
  it('solo deja subcomandos e id, nunca rutas, orígenes ni hashes', () => {
    expect(describeArgs(['install', 'a@b', '--json', '--accept-command', 'f'.repeat(64)])).toBe(
      'install a@b'
    )
    expect(describeArgs(['marketplace', 'update', 'claude-plugins-official', '--json'])).toBe(
      'marketplace update claude-plugins-official'
    )
    expect(describeArgs(['marketplace', 'add', 'C:\\Users\\jose\\mk', '--json'])).toBe(
      'marketplace add'
    )
    expect(describeArgs(['marketplace', 'add', 'owner/repo'])).toBe('marketplace add')
    expect(describeArgs(['configure', 'a@b', '--json'])).toBe('configure a@b')
  })
})

describe('PluginCli', () => {
  it('registra subcomando, id y código, nunca la salida', async () => {
    const info = vi.fn()
    const cli = new PluginCli(
      async () => ({ code: 0, stdout: '{"inputs":{"token":"secreto"}}', stderr: 'secreto' }),
      { info, warn: vi.fn() }
    )
    await cli.run(['configure', 'a@b', '--json'], { cwd: 'C:\\', timeoutMs: 1 })
    expect(info).toHaveBeenCalledWith('plugins', 'configure a@b → 0')
    expect(JSON.stringify(info.mock.calls)).not.toContain('secreto')
  })

  it('registra el tiempo agotado', async () => {
    const info = vi.fn()
    const cli = new PluginCli(
      async () => ({ code: null, stdout: '', stderr: '', reason: 'timeout' }),
      {
        info,
        warn: vi.fn()
      }
    )
    await cli.run(['install', 'a@b'], { cwd: 'C:\\', timeoutMs: 1 })
    expect(info).toHaveBeenCalledWith('plugins', 'install a@b → timeout')
  })

  it('una operación a la vez por clave: la segunda recibe BUSY; otra clave sí puede', async () => {
    const cli = new PluginCli(async () => ({ code: 0, stdout: '', stderr: '' }))
    let release!: () => void
    const first = cli.exclusive('a@b', () => new Promise<string>((r) => (release = () => r('uno'))))
    expect(cli.isBusy('a@b')).toBe(true)
    await expect(cli.exclusive('a@b', async () => 'dos')).rejects.toMatchObject({
      name: 'PluginError',
      code: 'BUSY'
    })
    await expect(cli.exclusive('c@d', async () => 'tres')).resolves.toBe('tres')
    release()
    await expect(first).resolves.toBe('uno')
    expect(cli.isBusy('a@b')).toBe(false)
    await expect(cli.exclusive('a@b', async () => 'cuatro')).resolves.toBe('cuatro')
  })

  it('libera la clave aunque la operación falle', async () => {
    const cli = new PluginCli(async () => ({ code: 0, stdout: '', stderr: '' }))
    await expect(cli.exclusive('a@b', () => Promise.reject(new Error('x')))).rejects.toThrow('x')
    expect(cli.isBusy('a@b')).toBe(false)
    expect(new PluginError('BUSY', 'm')).toBeInstanceOf(Error)
  })
})

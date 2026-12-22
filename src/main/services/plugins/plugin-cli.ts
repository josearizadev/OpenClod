import { execFile } from 'node:child_process'
import { MarketplaceNameSchema, PluginIdSchema } from '../../../shared/plugins'
import { t } from '../../i18n'
import type { Logger } from '../logger'

/**
 * `claude plugin …` con el mismo binario y la misma carpeta de Claude Code que las sesiones: sin
 * shell, sin ventana, sin entrada y con argumentos fijos. Es el propio Claude Code quien escribe
 * en su carpeta y en los `settings.json`; OpenClod solo lee lo que responde. El log guarda el
 * subcomando, el id y el código de salida, nunca la salida (puede venir de `configure`).
 */

/** `list`, `details`, `configure --json`, `marketplace list`. */
export const READ_TIMEOUT_MS = 20_000
/** `install`, `update`, `marketplace add|update`: clonan repositorios. */
export const WRITE_TIMEOUT_MS = 180_000
/** `list --available` ronda los 4 MB. */
export const MAX_BUFFER = 8 * 1024 * 1024

export interface CliResult {
  /** Código de salida; `null` si no llegó a terminar. */
  code: number | null
  stdout: string
  stderr: string
  /** `missing`: no está el binario; `timeout`: se agotó el tiempo; `failed`: código distinto de 0. */
  reason?: 'missing' | 'timeout' | 'failed'
}

export interface RunOptions {
  cwd: string
  timeoutMs: number
}

/** Ejecuta `claude plugin <args>`; los tests inyectan uno falso. */
export type PluginRunner = (args: string[], options: RunOptions) => Promise<CliResult>

export type ExecFileLike = (
  file: string,
  args: string[],
  options: {
    cwd: string
    env: NodeJS.ProcessEnv
    timeout: number
    windowsHide: boolean
    maxBuffer: number
  },
  callback: (error: Error | null, stdout: string | Buffer, stderr: string | Buffer) => void
) => { stdin?: { end(): void } | null }

export interface RunnerDeps {
  /** Binario de Claude Code que trae la app; `null` → `claude` del PATH. */
  claudePath: string | null
  /** Carpeta personalizada de Claude Code (se pasa como `CLAUDE_CONFIG_DIR`). */
  customClaudeDir: () => string | null
  env?: NodeJS.ProcessEnv
  execFile?: ExecFileLike
}

/** Entorno como el de las sesiones: `CLAUDE_CONFIG_DIR` solo si el usuario eligió otra carpeta. */
export function pluginEnv(deps: Pick<RunnerDeps, 'customClaudeDir' | 'env'>): NodeJS.ProcessEnv {
  const env = { ...(deps.env ?? process.env) }
  const custom = deps.customClaudeDir()
  if (custom) env['CLAUDE_CONFIG_DIR'] = custom
  return env
}

export function createPluginRunner(deps: RunnerDeps): PluginRunner {
  const run = deps.execFile ?? (execFile as unknown as ExecFileLike)
  return (args, { cwd, timeoutMs }) =>
    new Promise((resolve) => {
      const child = run(
        deps.claudePath ?? 'claude',
        ['plugin', ...args],
        { cwd, env: pluginEnv(deps), timeout: timeoutMs, windowsHide: true, maxBuffer: MAX_BUFFER },
        (error, stdout, stderr) => {
          const out = { stdout: String(stdout ?? ''), stderr: String(stderr ?? '') }
          if (!error) return resolve({ code: 0, ...out })
          const errno = error as NodeJS.ErrnoException & { killed?: boolean }
          if (errno.code === 'ENOENT') return resolve({ code: null, ...out, reason: 'missing' })
          if (errno.killed) return resolve({ code: null, ...out, reason: 'timeout' })
          const code = typeof errno.code === 'number' ? errno.code : null
          resolve({ code, ...out, reason: 'failed' })
        }
      )
      // Sin entrada: si el CLI pregunta algo, termina en vez de esperar.
      child.stdin?.end()
    })
}

const SUBCOMMANDS = new Set([
  'list',
  'details',
  'configure',
  'install',
  'update',
  'uninstall',
  'enable',
  'disable',
  'marketplace',
  'add',
  'remove'
])

/** Lo que se puede registrar: subcomandos y el primer id de plugin o de marketplace. */
export function describeArgs(args: readonly string[]): string {
  const words: string[] = []
  for (const arg of args) {
    if (SUBCOMMANDS.has(arg) && words.length < 2) words.push(arg)
    else break
  }
  const rest = args.slice(words.length)
  const id = rest[0]
  if (id && (PluginIdSchema.safeParse(id).success || MarketplaceNameSchema.safeParse(id).success))
    words.push(id)
  return words.join(' ')
}

/** Rechazo previsto; la capa IPC lo traduce a `IpcError`. */
export class PluginError extends Error {
  constructor(
    readonly code: 'BUSY' | 'UNAVAILABLE',
    message: string
  ) {
    super(message)
    this.name = 'PluginError'
  }
}

export class PluginCli {
  private readonly busy = new Set<string>()

  constructor(
    private readonly runner: PluginRunner,
    private readonly logger?: Pick<Logger, 'info' | 'warn'>
  ) {}

  async run(args: string[], options: RunOptions): Promise<CliResult> {
    const result = await this.runner(args, options)
    const status =
      result.reason === 'missing' || result.reason === 'timeout' ? result.reason : result.code
    this.logger?.info('plugins', `${describeArgs(args)} → ${status}`)
    return result
  }

  isBusy(key: string): boolean {
    return this.busy.has(key)
  }

  /**
   * Una sola operación a la vez por clave (id del plugin o `marketplace`): la segunda recibe
   * `BUSY` en lugar de esperar. Las lecturas no pasan por aquí.
   */
  async exclusive<T>(key: string, fn: () => Promise<T>): Promise<T> {
    if (this.busy.has(key))
      throw new PluginError('BUSY', t('Ya hay otra operación en curso; espera a que termine'))
    this.busy.add(key)
    try {
      return await fn()
    } finally {
      this.busy.delete(key)
    }
  }
}

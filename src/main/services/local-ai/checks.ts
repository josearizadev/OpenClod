import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { Locale } from '../../../shared/i18n'
import {
  DEFAULT_CHECK_TIMEOUT_S,
  type CheckCommand,
  type CheckKind,
  type CheckResult,
  type ProjectDelineante
} from '../../../shared/local-ai'
import { estimateTokens } from './prompt'

/**
 * Comprobaciones del proyecto (typecheck, lint, tests…) tras un encargo. Los comandos los escribe y
 * confirma el usuario; aquí se proponen, se ejecutan con tiempo máximo y se comparan los errores
 * con una referencia previa para devolver al Delineante solo los que ha introducido él.
 */

/** Salida de un comando guardada en memoria. */
export const OUTPUT_MAX = 2 * 1024 * 1024
/** Salida que se guarda en el encargo. */
export const STORED_OUTPUT_MAX = 8 * 1024
/** Tope del resumen de errores que vuelve al modelo. */
export const FEEDBACK_TOKENS = 3000
/** Parte de la memoria de trabajo que puede ocupar ese resumen. */
const FEEDBACK_SHARE = 0.15
/** Espera tras matar el árbol antes de dar el comando por terminado. */
const KILL_GRACE_MS = 2000

// --- Propuesta ---------------------------------------------------------------------------------

type PackageManager = 'npm' | 'pnpm' | 'yarn' | 'bun'

const LOCKFILES: [string, PackageManager][] = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['bun.lockb', 'bun'],
  ['bun.lock', 'bun'],
  ['package-lock.json', 'npm']
]

const SUGGESTED: { kind: CheckKind; scripts: string[] }[] = [
  { kind: 'types', scripts: ['typecheck', 'type-check', 'check-types', 'tsc'] },
  { kind: 'lint', scripts: ['lint'] },
  { kind: 'tests', scripts: ['test'] }
]

async function exists(abs: string): Promise<boolean> {
  try {
    await stat(abs)
    return true
  } catch {
    return false
  }
}

async function packageManager(root: string): Promise<PackageManager> {
  for (const [file, manager] of LOCKFILES) {
    if (await exists(join(root, file))) return manager
  }
  return 'npm'
}

/** Comandos que propone `package.json`: `typecheck`, `lint` y `test`, con el gestor del proyecto. */
export async function suggest(root: string): Promise<CheckCommand[]> {
  let scripts: Record<string, unknown>
  try {
    const pkg: unknown = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
    const raw = pkg && typeof pkg === 'object' ? (pkg as { scripts?: unknown }).scripts : null
    if (!raw || typeof raw !== 'object') return []
    scripts = raw as Record<string, unknown>
  } catch {
    return []
  }
  const manager = await packageManager(root)
  const out: CheckCommand[] = []
  for (const { kind, scripts: names } of SUGGESTED) {
    const name = names.find((n) => typeof scripts[n] === 'string')
    if (!name) continue
    out.push({
      id: randomUUID(),
      name,
      command: `${manager} run ${name}`,
      timeoutS: DEFAULT_CHECK_TIMEOUT_S,
      kind,
      enabled: true
    })
  }
  return out
}

// --- Confirmación ------------------------------------------------------------------------------

/** Huella de los comandos habilitados: si cambia, hay que volver a confirmarlos. */
export function confirmHash(checks: readonly CheckCommand[]): string {
  const enabled = checks
    .filter((c) => c.enabled)
    .map((c) => ({ name: c.name, command: c.command, timeoutS: c.timeoutS, kind: c.kind }))
  return createHash('sha256').update(JSON.stringify(enabled)).digest('hex')
}

/** Comandos que se pueden ejecutar: los habilitados, solo si el usuario los ha confirmado. */
export function confirmedChecks(prefs: ProjectDelineante | undefined): CheckCommand[] | null {
  const checks = prefs?.checks ?? []
  if (!prefs?.checksConfirmedHash || confirmHash(checks) !== prefs.checksConfirmedHash) return null
  return checks.filter((c) => c.enabled)
}

// --- Ejecución ---------------------------------------------------------------------------------

export interface RunOutput {
  /** `null` si se mató o no llegó a arrancar. */
  exitCode: number | null
  timedOut: boolean
  aborted: boolean
  output: string
  durationMs: number
}

export interface RunOptions {
  signal?: AbortSignal
  /** Por defecto, el `timeoutS` del comando. */
  timeoutMs?: number
}

function killTree(pid: number): void {
  if (process.platform === 'win32') {
    const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
      windowsHide: true,
      stdio: 'ignore'
    })
    killer.on('error', () => {})
    return
  }
  try {
    process.kill(-pid, 'SIGKILL')
  } catch {
    // Ya había terminado.
  }
}

/** Ejecuta el comando en la carpeta del proyecto. Nunca lanza: un fallo al arrancar es su salida. */
export function run(
  check: CheckCommand,
  root: string,
  options: RunOptions = {}
): Promise<RunOutput> {
  const started = Date.now()
  const timeoutMs = options.timeoutMs ?? check.timeoutS * 1000
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    let size = 0
    let truncated = false
    let timedOut = false
    let aborted = false
    let done = false
    let fallback: NodeJS.Timeout | undefined

    // El comando lo escribe y lo confirma el usuario: hace falta la shell para `npm.cmd` y tuberías.
    const child = spawn(check.command, {
      cwd: root,
      shell: true,
      windowsHide: true,
      detached: process.platform !== 'win32',
      env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1', CI: '1' },
      stdio: ['ignore', 'pipe', 'pipe']
    })

    const collect = (chunk: Buffer): void => {
      if (size >= OUTPUT_MAX) {
        truncated = true
        return
      }
      const part = chunk.subarray(0, OUTPUT_MAX - size)
      if (part.length < chunk.length) truncated = true
      chunks.push(part)
      size += part.length
    }
    child.stdout?.on('data', collect)
    child.stderr?.on('data', collect)

    const finish = (exitCode: number | null, extra?: string): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      clearTimeout(fallback)
      options.signal?.removeEventListener('abort', onAbort)
      let output = Buffer.concat(chunks).toString('utf8')
      if (truncated) output += '\n[…]'
      if (extra) output += (output ? '\n' : '') + extra
      resolve({
        exitCode: timedOut || aborted ? null : exitCode,
        timedOut,
        aborted,
        output,
        durationMs: Date.now() - started
      })
    }

    // Si un proceso nieto retiene las tuberías tras matar el árbol, se deja de esperar igualmente.
    const stop = (): void => {
      if (child.pid !== undefined) killTree(child.pid)
      fallback ??= setTimeout(() => {
        child.stdout?.destroy()
        child.stderr?.destroy()
        finish(null)
      }, KILL_GRACE_MS)
    }
    const timer = setTimeout(() => {
      timedOut = true
      stop()
    }, timeoutMs)
    const onAbort = (): void => {
      aborted = true
      stop()
    }
    if (options.signal?.aborted) onAbort()
    else options.signal?.addEventListener('abort', onAbort, { once: true })

    child.on('error', (err) => finish(null, err.message))
    child.on('close', (code) => finish(code))
  })
}

// --- Normalizar errores ------------------------------------------------------------------------

export interface CheckError {
  /** Relativa al proyecto, con `/`; `null` si la salida no se reconoce. */
  file: string | null
  line: number | null
  /** `TS2322`, la regla de eslint, `FAIL`, `timeout` u `output`. */
  code: string
  message: string
  /** `ruta|código|mensaje`, sin la línea, que se mueve al editar. */
  key: string
}

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g

const TSC = /^(.+?)\((\d+),\d+\): (?:error|warning) (TS\d+): (.*)$/
const TSC_PRETTY = /^(.+?):(\d+):\d+ - (?:error|warning) (TS\d+): (.*)$/
const ESLINT_HEADER = /^(?:[A-Za-z]:[\\/]|\/)\S/
const ESLINT_ROW = /^\s+(\d+):\d+\s+(?:error|warning)\s+(.+?)(?:\s{2,}(\S+))?$/
const TEST_FAIL = /^\s*FAIL\s+(\S+)(?:\s+>\s+(.+?))?(?:\s+\[.*\])?\s*$/

const stripAnsi = (text: string): string => text.replace(ANSI, '')

function relPath(file: string, root: string): string {
  const f = file.trim().replace(/\\/g, '/')
  const r = root.replace(/\\/g, '/').replace(/\/+$/, '')
  const rel = f.toLowerCase().startsWith(r.toLowerCase() + '/') ? f.slice(r.length + 1) : f
  return rel.replace(/^\.\//, '')
}

function makeError(
  file: string | null,
  line: number | null,
  code: string,
  message: string
): CheckError {
  const text = message.replace(/\s+/g, ' ').trim()
  return { file, line, code, message: text, key: `${file ?? ''}|${code}|${text}` }
}

/**
 * Errores reconocidos en la salida de tsc, vue-tsc (con y sin `--pretty`), eslint stylish y
 * Vitest. Si el comando falla y no se reconoce nada, la salida entera cuenta como un único error.
 */
export function parseErrors(output: string, root: string, failed: boolean): CheckError[] {
  const errors: CheckError[] = []
  let eslintFile: string | null = null
  for (const raw of stripAnsi(output).split(/\r?\n/)) {
    const line = raw.trimEnd()
    let m = TSC.exec(line) ?? TSC_PRETTY.exec(line)
    if (m) {
      errors.push(makeError(relPath(m[1]!, root), Number(m[2]), m[3]!, m[4]!))
      eslintFile = null
      continue
    }
    m = TEST_FAIL.exec(line)
    if (m) {
      errors.push(makeError(relPath(m[1]!, root), null, 'FAIL', m[2] ?? ''))
      continue
    }
    if (eslintFile) {
      m = ESLINT_ROW.exec(line)
      if (m) {
        errors.push(makeError(eslintFile, Number(m[1]), m[3] ?? '', m[2]!))
        continue
      }
    }
    if (ESLINT_HEADER.test(line)) eslintFile = relPath(line, root)
    else if (!line) eslintFile = null
  }
  if (errors.length === 0 && failed) errors.push(makeError(null, null, 'output', ''))
  return errors
}

export interface ErrorComparison {
  fresh: CheckError[]
  preexisting: number
}

/** Errores de `current` que no estaban en `reference`, contando repeticiones. */
export function newErrors(
  reference: readonly CheckError[] | null,
  current: readonly CheckError[]
): ErrorComparison {
  if (!reference) return { fresh: [...current], preexisting: 0 }
  const left = new Map<string, number>()
  for (const e of reference) left.set(e.key, (left.get(e.key) ?? 0) + 1)
  const fresh: CheckError[] = []
  let preexisting = 0
  for (const e of current) {
    const n = left.get(e.key) ?? 0
    if (n > 0) {
      left.set(e.key, n - 1)
      preexisting++
    } else fresh.push(e)
  }
  return { fresh, preexisting }
}

/** Salida para guardar en el encargo: el principio y el final si pasa de 8 KB. */
export function storedOutput(output: string): string {
  const clean = stripAnsi(output)
  if (clean.length <= STORED_OUTPUT_MAX) return clean
  const half = STORED_OUTPUT_MAX / 2
  return `${clean.slice(0, half)}\n[…]\n${clean.slice(-half)}`
}

// --- Ronda de comprobaciones -------------------------------------------------------------------

const ORDER: CheckKind[] = ['types', 'lint', 'tests', 'other']
const HAS_REFERENCE: CheckKind[] = ['types', 'lint']

export type Runner = (check: CheckCommand, root: string, options: RunOptions) => Promise<RunOutput>

/** Errores previos al encargo, por id de comando. */
export type CheckReference = Map<string, CheckError[]>

export interface CheckRun {
  check: CheckCommand
  result: CheckResult
  /** Errores nuevos (todos, si el comando no tiene referencia). */
  fresh: CheckError[]
  timedOut: boolean
  /** Salida completa, para el resumen de los tests. */
  output: string
}

function byOrder(checks: readonly CheckCommand[]): CheckCommand[] {
  return [...checks].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind))
}

const isFailure = (out: RunOutput): boolean => out.exitCode !== 0

/** Errores de una ejecución: ninguno si pasa y uno propio si se pasó del tiempo. */
function errorsOf(out: RunOutput, root: string): CheckError[] {
  if (out.timedOut) return [makeError(null, null, 'timeout', '')]
  return isFailure(out) ? parseErrors(out.output, root, true) : []
}

/**
 * Referencia previa: ejecuta los `types` y `lint` antes del encargo (solo leen, así que pueden ir
 * a la vez que el agente) y guarda sus errores.
 */
export async function reference(
  checks: readonly CheckCommand[],
  root: string,
  options: { signal?: AbortSignal; runner?: Runner } = {}
): Promise<CheckReference> {
  const runner = options.runner ?? run
  const out: CheckReference = new Map()
  for (const check of byOrder(checks)) {
    if (!HAS_REFERENCE.includes(check.kind)) continue
    if (options.signal?.aborted) break
    const res = await runner(check, root, { signal: options.signal })
    if (res.aborted) break
    out.set(check.id, errorsOf(res, root))
  }
  return out
}

/**
 * Ejecuta los comandos en orden `types → lint → tests → other`. Si `types` trae errores nuevos, los
 * tests no se pasan en esta ronda. Un comando que se pasa del tiempo falla, pero no cuenta como
 * error nuevo si también se pasó en la referencia.
 */
export async function runChecks(
  checks: readonly CheckCommand[],
  root: string,
  options: { reference?: CheckReference; signal?: AbortSignal; runner?: Runner } = {}
): Promise<CheckRun[]> {
  const runner = options.runner ?? run
  const runs: CheckRun[] = []
  let typesFailed = false
  for (const check of byOrder(checks)) {
    if (options.signal?.aborted) break
    if (check.kind === 'tests' && typesFailed) continue
    const res = await runner(check, root, { signal: options.signal })
    if (res.aborted) break
    const ref = HAS_REFERENCE.includes(check.kind)
      ? (options.reference?.get(check.id) ?? null)
      : null
    const { fresh, preexisting } = newErrors(ref, errorsOf(res, root))
    if (check.kind === 'types' && fresh.length > 0) typesFailed = true
    runs.push({
      check,
      fresh,
      timedOut: res.timedOut,
      output: res.output,
      result: {
        checkId: check.id,
        name: check.name,
        ok: !isFailure(res),
        durationMs: res.durationMs,
        newErrors: fresh.length,
        preexisting,
        output: storedOutput(res.output)
      }
    })
  }
  return runs
}

/** ¿Hay algo que devolver al Delineante? Los fallos que ya estaban antes no cuentan. */
export function needsRetry(runs: readonly CheckRun[]): boolean {
  return runs.some((r) => r.result.newErrors > 0)
}

// --- Resumen para el modelo --------------------------------------------------------------------

interface Texts {
  intro: string
  heading: (name: string, command: string) => string
  timeout: (s: number) => string
  more: (n: number) => string
  outro: string
}

const TEXTS: Record<Locale, Texts> = {
  es: {
    intro: 'Las comprobaciones del proyecto han encontrado errores nuevos tras tus cambios:',
    heading: (name, command) => `${name} (\`${command}\`):`,
    timeout: (s) => `[Se pasó del tiempo máximo de ${s} s.]`,
    more: (n) => `… y ${n} más`,
    outro:
      'Corrige estos errores con las herramientas y, al terminar, contesta con un resumen breve. No toques lo que no tenga que ver con el encargo.'
  },
  en: {
    intro: 'The project checks found new errors after your changes:',
    heading: (name, command) => `${name} (\`${command}\`):`,
    timeout: (s) => `[It went over the ${s} s time limit.]`,
    more: (n) => `… and ${n} more`,
    outro:
      'Fix these errors with the tools and reply with a short summary when you are done. Do not touch anything unrelated to the job.'
  }
}

const TAIL_LINES = 40
const RUNNER_DETAILS = 20

function tailOf(output: string): string {
  return stripAnsi(output).trimEnd().split(/\r?\n/).slice(-TAIL_LINES).join('\n')
}

/** Resumen de un ejecutor de tests: las líneas `FAIL` y los primeros errores; si no, el final. */
export function runnerSummary(output: string): string {
  const lines = stripAnsi(output).split(/\r?\n/)
  const fails = [...new Set(lines.filter((l) => TEST_FAIL.test(l)).map((l) => l.trim()))]
  const details: string[] = []
  for (const raw of lines) {
    if (details.length >= RUNNER_DETAILS) break
    const l = raw.trim()
    if (/^(?:\w*Error\b|Expected:|Received:|❯ \S+:\d+:\d+)/.test(l)) details.push(l)
  }
  if (fails.length === 0 && details.length === 0) return tailOf(output)
  return [...fails, ...(details.length ? ['', ...details] : [])].join('\n')
}

function errorLine(name: string, e: CheckError): string {
  const where = e.file ? `${e.file}${e.line !== null ? `:${e.line}` : ''}` : ''
  const what = [e.code, e.message].filter(Boolean).join(' ')
  return `- ${name}: ${[where, what].filter(Boolean).join(' — ')}`
}

/** Comandos cuyos errores se listan uno a uno; el resto (tests, salidas raras) va resumido. */
const isListed = (run: CheckRun): boolean =>
  run.check.kind !== 'tests' && run.fresh.every((e) => e.file !== null && e.code !== 'FAIL')

/**
 * Resumen de los errores nuevos para la siguiente ronda (≤ `maxTokens`): primero los de archivos
 * del encargo, después el resto, luego la salida resumida de los tests y de lo que no se reconoce
 * y, si no cabe todo, «… y N más».
 */
/** Tope del resumen de errores para una memoria de trabajo de `contextTokens`. */
export function feedbackTokens(contextTokens: number): number {
  return Math.min(FEEDBACK_TOKENS, Math.floor(contextTokens * FEEDBACK_SHARE))
}

export function feedback(
  runs: readonly CheckRun[],
  jobFiles: readonly string[],
  locale: Locale,
  maxTokens = FEEDBACK_TOKENS
): string {
  const t = TEXTS[locale]
  const touched = new Set(jobFiles)
  const parts: string[] = [t.intro, '']
  let used = estimateTokens(t.intro) + estimateTokens(t.outro) + estimateTokens(t.more(9999)) + 4
  let omitted = 0
  const add = (text: string): boolean => {
    const cost = estimateTokens(text) + 1
    if (omitted > 0 || used + cost > maxTokens) return false
    parts.push(text)
    used += cost
    return true
  }

  const failing = runs.filter((r) => r.result.newErrors > 0)
  const listed = failing.filter(isListed).flatMap((r) => r.fresh.map((e) => ({ r, e })))
  const inJob = (e: CheckError): boolean => e.file !== null && touched.has(e.file)
  const ordered = [...listed.filter((x) => inJob(x.e)), ...listed.filter((x) => !inJob(x.e))]
  for (const { r, e } of ordered) if (!add(errorLine(r.check.name, e))) omitted++

  for (const r of failing) {
    if (isListed(r)) continue
    const heading = t.heading(r.check.name, r.check.command)
    const body = r.timedOut ? t.timeout(r.check.timeoutS) : runnerSummary(r.output)
    const room = maxTokens - used - estimateTokens(heading) - 6
    if (omitted > 0 || room < 50) {
      omitted += r.fresh.length
      continue
    }
    const fits = Math.floor(room * 3.5) - 20
    const text = body.length > fits ? `${body.slice(0, fits)}\n[…]` : body
    parts.push('', heading, '```\n' + text + '\n```')
    used += estimateTokens(heading) + estimateTokens(text) + 6
  }

  if (omitted > 0) parts.push(t.more(omitted))
  parts.push('', t.outro)
  return parts.join('\n')
}

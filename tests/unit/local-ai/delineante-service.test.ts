import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import {
  CreateJobInputSchema,
  DEFAULT_BRAIN,
  defaultLocalAi,
  type Brain,
  type CheckCommand,
  type CreateJobInput,
  type DelineanteStatus,
  type JobStep,
  type JobStepEvent,
  type JobSummary,
  type ServerInfo
} from '../../../src/shared/local-ai'
import { DEFAULT_STATE, type State } from '../../../src/shared/types'
import type { AgentOptions, AgentResult } from '../../../src/main/services/local-ai/agent-loop'
import type {
  BrainRuntime,
  PrepareOptions,
  Prepared
} from '../../../src/main/services/local-ai/brain-runtime'
import type { RunOutput, Runner } from '../../../src/main/services/local-ai/checks'
import { confirmHash } from '../../../src/main/services/local-ai/checks'
import { DelineanteError } from '../../../src/main/services/local-ai/config'
import {
  createDelineanteService,
  type DelineanteEvents,
  type DelineanteService
} from '../../../src/main/services/local-ai/delineante-service'
import { createJobStore, type JobStore } from '../../../src/main/services/local-ai/job-store'
import type { ChatMessage } from '../../../src/main/services/local-ai/openai-client'
import { runTool } from '../../../src/main/services/local-ai/tools'

const PROJECT = '6f1c2b4e-8d3a-4f5b-9c7e-1a2b3c4d5e6f'
const MY_PC = '0b8a3c1d-2e4f-4a6b-8c9d-0e1f2a3b4c5d'
const CODER = '11111111-2222-4333-8444-555555555555'
const KALI = '22222222-3333-4444-8555-666666666666'

/** Lo que hace el agente simulado en una ronda. */
type Script = (options: AgentOptions, conversation: readonly ChatMessage[]) => Promise<unknown>

let tmp: string
let root: string
let state: State
let jobs: JobStore
let service: DelineanteService
let scripts: Script[]
let conversations: ChatMessage[][]
let runs: { kind: string; check: CheckCommand }[]
let outputs: Record<string, RunOutput[]>
let events: { channel: keyof DelineanteEvents; payload: unknown }[]
let notify: Mock<(job: JobSummary, agentName: string) => void>
let errors: Mock<(scope: string, error: unknown) => void>
/** Respuestas del gestor de cerebros, en orden; sin ninguna, el cerebro queda listo. */
let prepares: ((brain: Brain, options: PrepareOptions) => Promise<Prepared>)[]
let prepared: { brain: string; allowFreeForeign: boolean }[]
let servers: ServerInfo[] | null

const ready = (contextTokens = 32768): Prepared => ({
  ok: true,
  endpoint: { baseUrl: 'http://127.0.0.1:1234', apiKey: null },
  chat: async () => ({ ok: false, code: 'unreachable' }),
  model: 'openclod/qwen/qwen3-coder-30b',
  contextTokens
})

const runtime: Pick<BrainRuntime, 'prepare'> = {
  prepare: async (brain, options) => {
    prepared.push({ brain: brain.id, allowFreeForeign: options.allowFreeForeign ?? false })
    const next = prepares.shift()
    return next ? next(brain, options) : ready()
  }
}

const TYPES: CheckCommand = {
  id: randomUUID(),
  name: 'typecheck',
  command: 'npm run typecheck',
  timeoutS: 60,
  kind: 'types',
  enabled: true
}
const TESTS: CheckCommand = { ...TYPES, id: randomUUID(), name: 'test', kind: 'tests' }

const pass = (): RunOutput => ({
  exitCode: 0,
  timedOut: false,
  aborted: false,
  output: '',
  durationMs: 5
})
const tscFail = (...lines: string[]): RunOutput => ({
  exitCode: 2,
  timedOut: false,
  aborted: false,
  output: lines.join('\n'),
  durationMs: 5
})

const runner: Runner = async (check) => {
  const queue = outputs[check.kind] ?? []
  runs.push({ kind: check.kind, check })
  return queue.shift() ?? pass()
}

async function fakeAgent(
  conversation: readonly ChatMessage[],
  options: AgentOptions
): Promise<AgentResult> {
  conversations.push([...conversation])
  const script = scripts.shift()
  const result = ((await script?.(options, conversation)) ?? {}) as Partial<AgentResult>
  return {
    status: 'done',
    summary: 'He creado los archivos.',
    steps: [],
    messages: [...conversation, { role: 'assistant', content: 'He creado los archivos.' }],
    usage: { promptTokens: 100, completionTokens: 10 },
    ...result
  }
}

/** El agente escribe archivos con las herramientas de verdad. */
const write =
  (...files: [path: string, content: string][]): Script =>
  async (options) => {
    for (const [path, content] of files) {
      const out = await runTool(
        'write_file',
        { path, content },
        { ...options.tools, room: () => 100_000 }
      )
      const step: JobStep = {
        at: new Date().toISOString(),
        tool: 'write_file',
        target: path,
        ok: out.ok
      }
      options.onStep?.(step)
    }
    return {}
  }

/** Se queda trabajando hasta que lo sueltan o lo paran. */
function blocking(files: [string, string][] = []): {
  script: Script
  release: () => void
  started: Promise<void>
} {
  let release!: () => void
  let started!: () => void
  const released = new Promise<void>((resolve) => (release = resolve))
  const startedP = new Promise<void>((resolve) => (started = resolve))
  const script: Script = async (options, conversation) => {
    await write(...files)(options, conversation)
    started()
    await Promise.race([
      released,
      new Promise<void>((resolve) => options.signal?.addEventListener('abort', () => resolve()))
    ])
    if (options.signal?.aborted) return { status: 'stopped', outcome: { reason: 'stopped' } }
    return {}
  }
  return { script, release, started: startedP }
}

const brain = (id: string, nickname: string, patch: Partial<Brain> = {}): Brain => ({
  id,
  nickname,
  tag: 'Código',
  server: 'lmstudio',
  model: 'qwen/qwen3-coder-30b',
  ...DEFAULT_BRAIN,
  ...patch
})

function makeState(): State {
  const localAi = defaultLocalAi()
  return {
    ...structuredClone(DEFAULT_STATE),
    paula: { enabled: true },
    projects: [
      { id: PROJECT, path: root, name: 'demo', addedAt: '', lastOpenedAt: '' },
      { id: MY_PC, path: tmp, name: 'Mi PC', kind: 'computer', addedAt: '', lastOpenedAt: '' }
    ],
    localAi: {
      ...localAi,
      paula: { ...localAi.paula, retries: 1 },
      brains: [brain(CODER, 'Coder'), brain(KALI, 'Kali', { tag: '', model: 'qwen3-14b' })],
      lastBrainId: CODER
    },
    projectPrefs: {
      [PROJECT]: {
        delineante: {
          templates: [
            {
              id: randomUUID(),
              name: 'docs',
              description: '',
              instructions: '',
              allowedDirs: null,
              runChecks: false
            }
          ],
          checks: [TYPES, TESTS],
          checksConfirmedHash: confirmHash([TYPES, TESTS])
        }
      }
    }
  }
}

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'oc-delineante-'))
  root = join(tmp, 'proyecto')
  mkdirSync(join(root, 'src'), { recursive: true })
  writeFileSync(join(root, 'src', 'cliente.ts'), 'export const cliente = 1\n')
  state = makeState()
  jobs = createJobStore({ dir: join(tmp, 'userdata'), log: { warn: () => {} } })
  scripts = []
  conversations = []
  runs = []
  outputs = {}
  events = []
  notify = vi.fn<(job: JobSummary, agentName: string) => void>()
  errors = vi.fn<(scope: string, error: unknown) => void>()
  prepares = []
  prepared = []
  servers = null
  service = createDelineanteService({
    store: {
      get: () => state,
      set: (patch) => {
        state = { ...state, ...patch }
        return state
      }
    },
    jobs,
    runtime,
    servers: () => servers,
    claudeDir: () => join(tmp, 'claude'),
    projectContext: async () => '',
    listFiles: async () => ['src/cliente.ts'],
    locale: () => 'es',
    emit: (channel, payload) => events.push({ channel, payload }),
    notify,
    isIncognito: (id) => id === 'incognito',
    log: { info: () => {}, warn: () => {}, error: errors },
    agent: fakeAgent,
    runner,
    stepIntervalMs: 0
  })
})

afterEach(async () => {
  service.dispose()
  await service.idle()
  rmSync(tmp, { recursive: true, force: true })
})

const input = (patch: Partial<CreateJobInput> = {}): CreateJobInput =>
  CreateJobInputSchema.parse({
    projectId: PROJECT,
    request: 'Crea producto.ts como cliente.ts',
    mentions: ['src/cliente.ts'],
    attachments: [],
    ...patch
  }) as CreateJobInput

async function create(patch: Partial<CreateJobInput> = {}): Promise<JobSummary> {
  const out = await service.create(input(patch))
  if ('overlap' in out) throw new Error('solape inesperado')
  return out
}

const read = (rel: string): string => readFileSync(join(root, rel), 'utf8')

describe('delineante-service', () => {
  it('camino feliz: escribe, comprueba con referencia previa y queda en revisión', async () => {
    scripts.push(write(['src/producto.ts', 'export const producto = 1\n']))
    const job = await create()
    expect(job.status).toBe('queued')
    await service.idle()

    const done = await service.get(PROJECT, job.id)
    expect(done.status).toBe('review')
    expect(done.outcome).toBeUndefined()
    expect(done.files.map((f) => f.path)).toEqual(['src/producto.ts'])
    expect(done.summary).toBe('He creado los archivos.')
    expect(done.usage).toEqual({ promptTokens: 100, completionTokens: 10 })
    // Referencia de typecheck y después typecheck y tests.
    expect(runs.map((r) => r.kind)).toEqual(['types', 'types', 'tests'])
    expect(done.rounds).toHaveLength(1)
    expect(done.rounds[0]!.checks.map((c) => c.ok)).toEqual([true, true])
    expect(done.rounds[0]!.steps.map((s) => s.tool)).toEqual(['write_file'])
    // El primer mensaje lleva la petición y el archivo mencionado.
    expect(conversations[0]![1]!.content).toContain('Crea producto.ts como cliente.ts')
    expect(conversations[0]![1]!.content).toContain('export const cliente = 1')

    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({ id: job.id, status: 'review' }),
      'Paula'
    )
    expect(done).toMatchObject({ brainId: CODER, brainLabel: 'Coder · Código' })
    expect(service.status()).toEqual({
      state: 'review',
      queued: 0,
      review: 1,
      running: null,
      queue: []
    })
    const phases = events
      .filter((e) => e.channel === 'delineante:changed')
      .map((e) => (e.payload as JobSummary).status)
    expect(phases).toEqual(
      expect.arrayContaining(['queued', 'preparing', 'working', 'checking', 'review'])
    )
    expect(events.some((e) => e.channel === 'delineante:step')).toBe(true)
  })

  it('un error de tipos nuevo vuelve al agente y se corrige en un reintento', async () => {
    // El error que ya estaba no cuenta; el de producto.ts sí.
    const old = "src/viejo.ts(1,1): error TS2322: Type 'a' is not assignable to type 'b'."
    outputs.types = [
      tscFail(old),
      tscFail(
        old,
        "src/producto.ts(1,14): error TS2322: Type 'string' is not assignable to type 'number'."
      ),
      tscFail(old)
    ]
    scripts.push(write(['src/producto.ts', 'export const producto: number = "1"\n']))
    scripts.push(write(['src/producto.ts', 'export const producto: number = 1\n']))
    const job = await create()
    await service.idle()

    const done = await service.get(PROJECT, job.id)
    expect(done.status).toBe('review')
    expect(done.outcome).toBeUndefined()
    expect(done.rounds.map((r) => r.kind)).toEqual(['initial', 'retry'])
    expect(done.rounds[0]!.checks[0]).toMatchObject({ ok: false, newErrors: 1, preexisting: 1 })
    expect(done.rounds[1]!.feedback).toContain('src/producto.ts')
    expect(done.rounds[1]!.feedback).not.toContain('src/viejo.ts')
    // Sin tests en la ronda con errores de tipos nuevos.
    expect(runs.map((r) => r.kind)).toEqual(['types', 'types', 'types', 'tests'])
    // La ronda de reintento sigue la misma conversación con el resumen de errores.
    const retry = conversations[1]!
    expect(retry.at(-1)).toMatchObject({ role: 'user' })
    expect(retry.at(-1)!.content).toContain('TS2322')
    expect(retry.length).toBe(conversations[0]!.length + 2)
    expect(read('src/producto.ts')).toBe('export const producto: number = 1\n')
  })

  it('reintentos agotados: a revisión con las comprobaciones en rojo', async () => {
    const bad =
      "src/producto.ts(1,14): error TS2322: Type 'string' is not assignable to type 'number'."
    outputs.types = [pass(), tscFail(bad), tscFail(bad)]
    scripts.push(write(['src/producto.ts', 'x\n']), write(['src/producto.ts', 'y\n']))
    const job = await create()
    await service.idle()
    const done = await service.get(PROJECT, job.id)
    expect(done.status).toBe('review')
    expect(done.outcome).toEqual({ reason: 'checks' })
    expect(done.rounds.map((r) => r.kind)).toEqual(['initial', 'retry'])
    expect(done.rounds.at(-1)!.checks[0]!.ok).toBe(false)
  })

  it('sin cambios se cierra como fallido y sin comprobaciones', async () => {
    scripts.push(async () => ({ summary: 'No he tocado nada.' }))
    const job = await create()
    await service.idle()
    const done = await service.get(PROJECT, job.id)
    expect(done.status).toBe('failed')
    expect(done.summary).toBe('No he tocado nada.')
    // Solo la referencia previa, que se lanzó en paralelo.
    expect(runs.every((r) => r.kind === 'types')).toBe(true)
  })

  it('una plantilla sin comprobaciones no ejecuta ningún comando', async () => {
    scripts.push(write(['src/producto.ts', '// doc\n']))
    const job = await create({ template: 'docs' })
    await service.idle()
    expect((await service.get(PROJECT, job.id)).status).toBe('review')
    expect(runs).toEqual([])
  })

  it('cola: uno a la vez, en orden y reordenable', async () => {
    const first = blocking([['src/a.ts', 'a\n']])
    scripts.push(first.script, write(['src/c.ts', 'c\n']), write(['src/b.ts', 'b\n']))
    const a = await create({ mentions: [], request: 'A' })
    await first.started
    const b = await create({ mentions: [], request: 'B' })
    const c = await create({ mentions: [], request: 'C' })
    expect(service.status()).toMatchObject({
      state: 'working',
      queued: 2,
      running: a.id,
      queue: [b.id, c.id]
    })
    expect((await service.get(PROJECT, b.id)).status).toBe('queued')
    service.reorder(PROJECT, [c.id, b.id])
    expect(service.status().queue).toEqual([c.id, b.id])
    first.release()
    await service.idle()
    expect(conversations.map((m) => m[1]!.content)).toEqual([
      expect.stringContaining('A'),
      expect.stringContaining('C'),
      expect.stringContaining('B')
    ])
    for (const j of [a, b, c]) expect((await service.get(PROJECT, j.id)).status).toBe('review')
  })

  it('quitar de la cola cierra el encargo sin ejecutarlo', async () => {
    const first = blocking([['src/a.ts', 'a\n']])
    scripts.push(first.script)
    await create({ mentions: [] })
    await first.started
    const b = await create({ mentions: [], request: 'B' })
    await service.dequeue(b.id)
    first.release()
    await service.idle()
    expect(conversations).toHaveLength(1)
    expect((await service.get(PROJECT, b.id)).status).toBe('stopped')
  })

  it('Parar a mitad deja los cambios en revisión', async () => {
    const first = blocking([['src/a.ts', 'a\n']])
    scripts.push(first.script)
    const job = await create({ mentions: [] })
    await first.started
    expect(service.running()).toBe(true)
    await service.stop(job.id)
    await service.idle()
    const done = await service.get(PROJECT, job.id)
    expect(done.status).toBe('review')
    expect(done.outcome).toEqual({ reason: 'stopped' })
    expect(service.running()).toBe(false)
  })

  it('Corregir: al principio de la cola, misma conversación y vuelve a revisión', async () => {
    scripts.push(write(['src/producto.ts', 'export const Producto = 1\n']))
    const job = await create()
    await service.idle()
    const blocker = blocking([['src/otro.ts', 'o\n']])
    scripts.push(blocker.script)
    const other = await create({ mentions: [], request: 'Otro' })
    await blocker.started
    const later = await create({ mentions: [], request: 'Después' })
    scripts.push(
      write(['src/producto.ts', 'export const producto = 1\n']),
      write(['src/x.ts', 'x\n'])
    )

    const corrected = await service.correct(PROJECT, job.id, 'Usa camelCase')
    expect(corrected.status).toBe('queued')
    blocker.release()
    await service.idle()

    // La corrección va antes que el encargo que ya esperaba.
    expect(conversations[2]!.at(-1)!.content).toContain('Usa camelCase')
    expect(conversations[2]!.length).toBe(conversations[0]!.length + 2)
    expect(conversations[3]![1]!.content).toContain('Después')
    const done = await service.get(PROJECT, job.id)
    expect(done.status).toBe('review')
    expect(done.rounds.map((r) => r.kind)).toEqual(['initial', 'correction'])
    expect(done.rounds[1]!.feedback).toBe('Usa camelCase')
    expect(done.files).toHaveLength(1)
    expect(done.files[0]!.change).toBe('created')
    expect((await service.get(PROJECT, other.id)).status).toBe('review')
    expect((await service.get(PROJECT, later.id)).status).toBe('review')
  })

  it('aceptar uno y rechazar otro: parcial y el disco como toca', async () => {
    scripts.push(
      write(['src/producto.ts', 'nuevo\n'], ['src/cliente.ts', 'export const cliente = 2\n'])
    )
    const job = await create()
    await service.idle()
    const accepted = await service.accept(PROJECT, job.id, ['src/producto.ts'])
    expect(accepted.status).toBe('review')
    const rejected = await service.reject(PROJECT, job.id, ['src/cliente.ts'])
    expect('conflicts' in rejected).toBe(false)
    expect((rejected as JobSummary).status).toBe('partial')
    expect(read('src/producto.ts')).toBe('nuevo\n')
    expect(read('src/cliente.ts')).toBe('export const cliente = 1\n')
    expect(existsSync(join(jobs.dirOf(PROJECT, job.id), 'snap'))).toBe(false)
    expect(existsSync(join(jobs.dirOf(PROJECT, job.id), 'conversation.json'))).toBe(false)
    expect(service.status().review).toBe(0)
  })

  it('rechazar con conflicto: avisa y no lo pisa sin confirmar', async () => {
    scripts.push(
      write(['src/producto.ts', 'nuevo\n'], ['src/cliente.ts', 'export const cliente = 2\n'])
    )
    const job = await create()
    await service.idle()
    writeFileSync(join(root, 'src', 'cliente.ts'), 'retocado a mano\n')

    const first = await service.reject(PROJECT, job.id)
    expect(first).toMatchObject({ conflicts: ['src/cliente.ts'] })
    // El que no choca ya se ha deshecho; el otro sigue como estaba.
    expect(existsSync(join(root, 'src', 'producto.ts'))).toBe(false)
    expect(read('src/cliente.ts')).toBe('retocado a mano\n')

    const forced = await service.reject(PROJECT, job.id, ['src/cliente.ts'], true)
    expect((forced as JobSummary).status).toBe('rejected')
    expect(read('src/cliente.ts')).toBe('export const cliente = 1\n')
  })

  it('diff entre la copia y lo que hay ahora', async () => {
    scripts.push(write(['src/cliente.ts', 'export const cliente = 2\n']))
    const job = await create()
    await service.idle()
    expect(await service.diff(PROJECT, job.id, 'src/cliente.ts')).toEqual({
      kind: 'text',
      path: 'src/cliente.ts',
      before: 'export const cliente = 1\n',
      after: 'export const cliente = 2\n'
    })
    await service.accept(PROJECT, job.id)
    expect((await service.diff(PROJECT, job.id, 'src/cliente.ts')).kind).toBe('no-copy')
    await expect(service.diff(PROJECT, job.id, 'src/otro.ts')).rejects.toBeInstanceOf(
      DelineanteError
    )
  })

  it('avisa del solape con un encargo pendiente salvo con force', async () => {
    scripts.push(write(['src/cliente.ts', 'export const cliente = 2\n']))
    await create()
    await service.idle()
    expect(await service.create(input())).toEqual({ overlap: ['src/cliente.ts'] })
    scripts.push(async () => ({}))
    const forced = await service.create(input({ force: true }))
    expect('overlap' in forced).toBe(false)
  })

  it('sin cerebros, en «Mi PC» o en incógnito no se crea', async () => {
    await expect(service.create(input({ projectId: MY_PC }))).rejects.toMatchObject({
      code: 'FORBIDDEN'
    })
    await expect(service.create(input({ sessionId: 'incognito' }))).rejects.toMatchObject({
      code: 'FORBIDDEN'
    })
    await expect(service.create(input({ template: 'nope' }))).rejects.toMatchObject({
      code: 'NOT_FOUND'
    })
    await expect(service.create(input({ brainId: randomUUID() }))).rejects.toMatchObject({
      code: 'NOT_FOUND'
    })
    state.localAi.brains[1]!.tools = 'failed'
    await expect(service.create(input({ brainId: KALI }))).rejects.toMatchObject({
      code: 'INVALID_ARGS',
      message: expect.stringContaining('no sirve para Paula')
    })
    state.localAi.brains = []
    await expect(service.create(input())).rejects.toMatchObject({ code: 'NO_BRAIN' })
    expect(service.status().state).toBe('unconfigured')
    expect(await jobs.list(PROJECT)).toEqual([])
  })

  it('con Paula desactivada no se crea ni se corrige', async () => {
    scripts.push(write(['src/producto.ts', 'export const Producto = 1\n']))
    const job = await create()
    await service.idle()
    state.paula = { enabled: false }
    await expect(service.create(input())).rejects.toMatchObject({ code: 'PAULA_DISABLED' })
    await expect(service.correct(PROJECT, job.id, 'Otra vez')).rejects.toMatchObject({
      code: 'PAULA_DISABLED'
    })
    expect((await service.get(PROJECT, job.id)).status).toBe('review')
    expect(conversations).toHaveLength(1)
  })

  it('stopAll vacía la cola y para el encargo en marcha sin borrar nada', async () => {
    scripts.push(write(['src/producto.ts', 'export const Producto = 1\n']))
    const reviewed = await create()
    await service.idle()
    const blocker = blocking([['src/a.ts', 'a\n']])
    scripts.push(blocker.script)
    const running = await create({ mentions: [], request: 'A' })
    await blocker.started
    const queued = await create({ mentions: [], request: 'B' })
    await service.correct(PROJECT, reviewed.id, 'Usa camelCase')
    expect(service.status().queue).toHaveLength(2)

    await service.stopAll()
    await service.idle()
    expect(service.running()).toBe(false)
    expect(service.status().queue).toEqual([])
    expect(conversations).toHaveLength(2)
    expect((await service.get(PROJECT, running.id)).status).toBe('review')
    expect((await service.get(PROJECT, queued.id)).status).toBe('stopped')
    const corrected = await service.get(PROJECT, reviewed.id)
    expect(corrected.status).toBe('review')
    expect(corrected.files).toHaveLength(1)
    expect(read('src/producto.ts')).toBe('export const Producto = 1\n')
  })

  it('al arrancar recupera los encargos interrumpidos y cuenta los pendientes', async () => {
    const first = blocking([['src/a.ts', 'a\n']])
    scripts.push(first.script)
    const job = await create({ mentions: [] })
    await first.started
    // La app se cierra con el encargo en marcha.
    service.dispose()
    await service.idle()
    const reopened = createDelineanteService({
      store: { get: () => state, set: () => state },
      jobs: createJobStore({ dir: join(tmp, 'userdata'), log: { warn: () => {} } }),
      runtime,
      servers: () => null,
      claudeDir: () => join(tmp, 'claude'),
      projectContext: async () => '',
      listFiles: async () => [],
      locale: () => 'es',
      emit: () => {},
      notify,
      isIncognito: () => false,
      log: { info: () => {}, warn: () => {}, error: errors }
    })
    await reopened.init()
    const done = await reopened.get(PROJECT, job.id)
    expect(done.status).toBe('review')
    expect(done.outcome).toEqual({ reason: 'interrupted' })
    expect(reopened.status()).toEqual({
      state: 'review',
      queued: 0,
      review: 1,
      running: null,
      queue: []
    })
    expect(notify).not.toHaveBeenCalled()
  })

  it('el estado de la píldora sigue al servidor sin encargos', async () => {
    const idle = { state: 'idle', queued: 0, review: 0, running: null, queue: [] }
    expect(service.status()).toEqual(idle)
    const lmstudio: ServerInfo = {
      id: 'lmstudio',
      kind: 'lmstudio',
      label: 'LM Studio',
      installed: true,
      running: false,
      outdated: false,
      loaded: null,
      foreign: []
    }
    // Apagado pero se puede encender: lista.
    servers = [lmstudio]
    expect(service.status()).toEqual(idle)
    servers = [{ ...lmstudio, installed: false }]
    expect(service.status().state).toBe('unavailable')
    servers = [{ ...lmstudio, outdated: true }]
    expect(service.status().state).toBe('unavailable')
    expect(errors).not.toHaveBeenCalled()
  })

  it('el cerebro elegido se usa con su memoria real y queda como último usado', async () => {
    let options: AgentOptions | null = null
    scripts.push(async (opts) => {
      options = opts
      return write(['src/producto.ts', 'x\n'])(opts, [])
    })
    prepares.push(async () => ready(16384))
    const job = await create({ brainId: KALI })
    expect(job).toMatchObject({ brainId: KALI, brainLabel: 'Kali', model: 'qwen3-14b' })
    expect(state.localAi.lastBrainId).toBe(KALI)
    await service.idle()
    expect(prepared).toEqual([{ brain: KALI, allowFreeForeign: false }])
    expect(options!.connection).toMatchObject({
      model: 'openclod/qwen/qwen3-coder-30b',
      contextTokens: 16384,
      maxOutputTokens: 8192
    })
    expect(options!.endpoint.baseUrl).toBe('http://127.0.0.1:1234')
    // Sin `brainId`, el último usado.
    scripts.push(async () => ({}))
    expect((await create({ mentions: [] })).brainId).toBe(KALI)
  })

  it('pasa por «Encendiendo» y «Cargando» antes de trabajar', async () => {
    const statuses: DelineanteStatus[] = []
    prepares.push(async (_brain, { onProgress }) => {
      onProgress({ phase: 'starting', server: 'lmstudio', label: 'LM Studio' })
      statuses.push(service.status())
      onProgress({ phase: 'loading', brainId: CODER, label: 'Coder' })
      statuses.push(service.status())
      onProgress({ phase: 'ready' })
      return ready()
    })
    scripts.push(write(['src/producto.ts', 'x\n']))
    const job = await create()
    await service.idle()
    expect(statuses.map((s) => [s.state, s.label])).toEqual([
      ['starting', 'LM Studio'],
      ['loading', 'Coder']
    ])
    const phases = events
      .filter((e) => e.channel === 'delineante:step')
      .map((e) => (e.payload as JobStepEvent).phase)
    expect(phases).toEqual(expect.arrayContaining(['starting', 'loading', 'working']))
    expect((await service.get(PROJECT, job.id)).status).toBe('review')
  })

  it('un modelo ajeno estorba: espera la respuesta y, si se libera, sigue', async () => {
    prepares.push(async () => ({ ok: false, blocked: ['Qwen3 Coder 30B'] }))
    scripts.push(write(['src/producto.ts', 'x\n']))
    const job = await create()
    await vi.waitFor(() => expect(service.status().running).toBe(job.id))
    await vi.waitFor(() => {
      const step = events.findLast((e) => e.channel === 'delineante:step')
      expect(step?.payload).toMatchObject({
        phase: 'blocked',
        blocked: { foreign: ['Qwen3 Coder 30B'] }
      })
    })
    expect((await service.get(PROJECT, job.id)).status).toBe('preparing')
    service.freeMemory(job.id, true)
    await service.idle()
    expect(prepared).toEqual([
      { brain: CODER, allowFreeForeign: false },
      { brain: CODER, allowFreeForeign: true }
    ])
    expect((await service.get(PROJECT, job.id)).status).toBe('review')
  })

  it('si no se deja liberar, el encargo falla sin tocar nada', async () => {
    prepares.push(async () => ({ ok: false, blocked: ['Qwen3 Coder 30B'] }))
    const job = await create()
    await vi.waitFor(() =>
      expect(
        events.some(
          (e) => e.channel === 'delineante:step' && (e.payload as JobStepEvent).phase === 'blocked'
        )
      ).toBe(true)
    )
    service.freeMemory(job.id, false)
    await service.idle()
    const done = await service.get(PROJECT, job.id)
    expect(done.status).toBe('failed')
    expect(done.outcome).toEqual({ reason: 'server', detail: 'No se liberó la gráfica.' })
    expect(prepared).toHaveLength(1)
    expect(conversations).toHaveLength(0)
  })

  it('un error al preparar el cerebro deja el encargo fallido con el motivo', async () => {
    prepares.push(async () => ({ ok: false, error: 'No cabe en este equipo' }))
    const job = await create()
    await service.idle()
    expect((await service.get(PROJECT, job.id)).outcome).toEqual({
      reason: 'server',
      detail: 'No cabe en este equipo'
    })
  })

  it('si el cerebro se borra con el encargo en cola, falla al empezar', async () => {
    const first = blocking([['src/a.ts', 'a\n']])
    scripts.push(first.script)
    await create({ mentions: [] })
    await first.started
    const later = await create({ mentions: [], request: 'B', brainId: KALI })
    state.localAi.brains = state.localAi.brains.filter((b) => b.id !== KALI)
    first.release()
    await service.idle()
    const done = await service.get(PROJECT, later.id)
    expect(done.status).toBe('failed')
    expect(done.outcome?.detail).toBe('El cerebro ya no existe.')
    expect(done.brainLabel).toBe('Kali')
  })
})

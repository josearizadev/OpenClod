import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ServerResponse } from 'node:http'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { JobFile, JobStep } from '../../../src/shared/local-ai'
import type { GitRun } from '../../../src/main/services/git'
import { listProjectFiles } from '../../../src/main/services/file-mentions'
import { createGuard } from '../../../src/main/services/local-ai/path-guard'
import { createSnapshots } from '../../../src/main/services/local-ai/snapshots'
import type { ChatMessage } from '../../../src/main/services/local-ai/openai-client'
import {
  conversationTokens,
  pruneConversation,
  resumeConversation,
  runAgent,
  startConversation,
  type AgentOptions
} from '../../../src/main/services/local-ai/agent-loop'
import {
  fixture,
  sendSse,
  sse,
  startFakeServer,
  textChunk,
  type FakeServer,
  type RecordedRequest
} from './fake-server'

const noGit: GitRun = async () => ({ ok: false, missing: true, message: '' })

/** Respuesta del guion: texto final o llamadas a herramientas (argumentos en JSON o tal cual). */
type Reply =
  | { text: string }
  | { calls: { name: string; args: unknown }[] }
  | ((req: RecordedRequest, res: ServerResponse) => unknown)

/** SSE con las llamadas troceadas como las manda LM Studio. */
function toolCallsSse(calls: { name: string; args: unknown }[]): string {
  const chunks: unknown[] = []
  calls.forEach((call, index) => {
    const args = typeof call.args === 'string' ? call.args : JSON.stringify(call.args)
    const half = Math.floor(args.length / 2)
    chunks.push({
      choices: [
        {
          index: 0,
          delta: {
            tool_calls: [
              {
                index,
                id: `srv_${index}`,
                type: 'function',
                function: { name: call.name, arguments: args.slice(0, half) }
              }
            ]
          },
          finish_reason: null
        }
      ]
    })
    chunks.push({
      choices: [
        {
          index: 0,
          delta: { tool_calls: [{ index, function: { arguments: args.slice(half) } }] },
          finish_reason: null
        }
      ]
    })
  })
  chunks.push({ choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] })
  chunks.push({ choices: [], usage: { prompt_tokens: 100, completion_tokens: 10 } })
  return sse(chunks)
}

let server: FakeServer
let script: Reply[]
const bodies: { messages: ChatMessage[]; max_tokens?: number }[] = []

beforeEach(async () => {
  script = []
  bodies.length = 0
  server = await startFakeServer(async (req, res) => {
    const body = JSON.parse(req.body) as (typeof bodies)[number]
    bodies.push(body)
    const reply = script.shift() ?? { text: 'Sin guion.' }
    if (typeof reply === 'function') return reply(req, res)
    if ('text' in reply) return sendSse(res, sse([textChunk(reply.text, 'stop')]))
    return sendSse(res, toolCallsSse(reply.calls))
  })
})

const dirs: string[] = []
afterEach(async () => {
  await server.close()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function setup(overrides: Partial<AgentOptions> = {}): {
  project: string
  options: AgentOptions
  steps: JobStep[]
  files: JobFile[]
} {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'openclod-agent-')))
  dirs.push(base)
  const project = join(base, 'proyecto')
  const claude = join(base, '.claude')
  mkdirSync(join(project, 'src'), { recursive: true })
  mkdirSync(claude)
  writeFileSync(join(project, 'src/Cliente.ts'), 'export interface Cliente {\n  id: string\n}\n')
  const files: JobFile[] = []
  const tools: AgentOptions['tools'] = {
    guard: createGuard({ root: project, allowedDirs: ['src'], claudeDir: claude }),
    snapshots: createSnapshots({ dir: join(base, 'encargo'), root: project }),
    files,
    maxFiles: 20,
    listFiles: () => listProjectFiles(project, claude, noGit)
  }
  const steps: JobStep[] = []
  const options: AgentOptions = {
    endpoint: { baseUrl: server.baseUrl },
    connection: {
      model: 'qwen/qwen3-coder-30b',
      temperature: 0.2,
      maxOutputTokens: 1024,
      responseTimeoutS: 10,
      contextTokens: 32_768
    },
    maxSteps: 10,
    tools,
    onStep: (step) => steps.push(step),
    retryDelayMs: 10,
    ...overrides
  }
  return { project, options, steps, files }
}

const start = (): ChatMessage[] => startConversation('Eres el Delineante.', 'Crea Producto.ts.')

describe('runAgent', () => {
  it('camino feliz: lee, crea un archivo y termina con el resumen', async () => {
    const { project, options, steps, files } = setup()
    script = [
      { calls: [{ name: 'read_file', args: { path: 'src/Cliente.ts' } }] },
      {
        calls: [
          {
            name: 'write_file',
            args: {
              path: 'src/Producto.ts',
              content: 'export interface Producto {\n  id: string\n}\n'
            }
          }
        ]
      },
      { text: 'He creado src/Producto.ts.' }
    ]
    const result = await runAgent(start(), options)
    expect(result.status).toBe('done')
    expect(result.summary).toBe('He creado src/Producto.ts.')
    expect(readFileSync(join(project, 'src/Producto.ts'), 'utf8')).toContain('Producto')
    expect(files.map((f) => [f.path, f.change])).toEqual([['src/Producto.ts', 'created']])
    expect(steps.map((s) => [s.tool, s.target, s.ok])).toEqual([
      ['read_file', 'src/Cliente.ts', true],
      ['write_file', 'src/Producto.ts', true],
      ['message', undefined, true]
    ])
    expect(result.usage).toEqual({ promptTokens: 200, completionTokens: 20 })
    // Lleva las herramientas y el resultado de cada llamada vuelve con su id.
    const request = JSON.parse(server.requests[0]!.body) as Record<string, unknown>
    expect((request.tools as unknown[]).length).toBe(5)
    expect(request.model).toBe('qwen/qwen3-coder-30b')
    const second = bodies[1]!.messages
    expect(second[2]).toMatchObject({ role: 'assistant', tool_calls: [{ id: 'srv_0' }] })
    expect(second[3]).toMatchObject({ role: 'tool', tool_call_id: 'srv_0' })
    expect((second[3] as { content: string }).content).toContain('export interface Cliente')
    // Los ids repetidos por el servidor se renombran.
    expect(bodies[2]!.messages[4]).toMatchObject({ tool_calls: [{ id: 'call_2_0' }] })
  })

  it('JSON roto y herramienta desconocida vuelven al modelo y cuentan como paso', async () => {
    const { options, steps } = setup()
    script = [
      { calls: [{ name: 'read_file', args: '{"path": "src/Cliente.ts"' }] },
      { calls: [{ name: 'run_command', args: { cmd: 'npm test' } }] },
      { calls: [{ name: 'read_file', args: { path: 'src/Cliente.ts' } }] },
      { text: 'Hecho.' }
    ]
    const result = await runAgent(start(), options)
    expect(result.status).toBe('done')
    expect(steps.map((s) => [s.tool, s.ok])).toEqual([
      ['error', false],
      ['error', false],
      ['read_file', true],
      ['message', true]
    ])
    const toolResults = result.messages.filter((m) => m.role === 'tool')
    expect(toolResults[0]!.content).toContain('no son JSON válido')
    expect(toolResults[1]!.content).toContain('run_command no existe')
    expect(steps[1]!.target).toBe('run_command')
  })

  it('límite de pasos → failed con el motivo', async () => {
    const { options } = setup({ maxSteps: 3 })
    script = [
      { calls: [{ name: 'list_files', args: {} }] },
      { calls: [{ name: 'read_file', args: { path: 'src/Cliente.ts' } }] },
      { calls: [{ name: 'search', args: { pattern: 'id' } }] },
      { text: 'No llega.' }
    ]
    const result = await runAgent(start(), options)
    expect(result.status).toBe('failed')
    expect(result.outcome).toEqual({
      reason: 'steps',
      detail: 'Se ha llegado al límite de 3 pasos.'
    })
    expect(server.requests).toHaveLength(3)
  })

  it('la misma llamada seguida: aviso a la tercera y failed a la quinta', async () => {
    const { options } = setup()
    const same = { calls: [{ name: 'read_file', args: { path: 'src/Cliente.ts' } }] }
    script = [same, same, same, same, same, { text: 'no llega' }]
    const result = await runAgent(start(), options)
    expect(result.status).toBe('failed')
    expect(result.outcome?.reason).toBe('steps')
    const toolResults = result.messages.filter((m) => m.role === 'tool').map((m) => m.content)
    expect(toolResults[1]).toContain('export interface Cliente')
    expect(toolResults[2]).toContain('3 veces seguidas')
    expect(toolResults[3]).toContain('4 veces seguidas')
    expect(toolResults[4]).toContain('repite la misma llamada')
  })

  it('Parar a mitad de una respuesta → stopped, con lo escrito hasta entonces', async () => {
    const controller = new AbortController()
    const { project, options, files } = setup({ signal: controller.signal })
    script = [
      {
        calls: [{ name: 'write_file', args: { path: 'src/A.ts', content: 'export const a = 1\n' } }]
      },
      (_req, res) => {
        // Empieza a responder y se queda callado.
        res.writeHead(200, { 'Content-Type': 'text/event-stream' })
        res.write(`data: ${JSON.stringify(textChunk('Pensando'))}\n\n`)
        setTimeout(() => controller.abort(), 50)
      }
    ]
    const result = await runAgent(start(), options)
    expect(result.status).toBe('stopped')
    expect(result.outcome).toEqual({ reason: 'stopped' })
    expect(files.map((f) => f.path)).toEqual(['src/A.ts'])
    expect(readFileSync(join(project, 'src/A.ts'), 'utf8')).toBe('export const a = 1\n')
  })

  it('Parar entre herramientas: no ejecuta las que quedan y deja la conversación completa', async () => {
    const controller = new AbortController()
    const { project, options } = setup({
      signal: controller.signal,
      onStep: () => controller.abort()
    })
    script = [
      {
        calls: [
          { name: 'write_file', args: { path: 'src/A.ts', content: 'a\n' } },
          { name: 'write_file', args: { path: 'src/B.ts', content: 'b\n' } }
        ]
      }
    ]
    const result = await runAgent(start(), options)
    expect(result.status).toBe('stopped')
    expect(() => readFileSync(join(project, 'src/B.ts'))).toThrow()
    const last = result.messages.at(-1)!
    expect(last).toMatchObject({ role: 'tool', tool_call_id: 'srv_1' })
    expect(last.content).toContain('parado el encargo')
  })

  it('servidor que no responde y error HTTP → failed sin excepción', async () => {
    const { options } = setup()
    script = [
      (_req, res) => {
        res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'Model crashed' }))
      }
    ]
    const http = await runAgent(start(), options)
    expect(http.status).toBe('failed')
    expect(http.outcome).toEqual({
      reason: 'server',
      detail: 'El servidor ha respondido con un error 500: Model crashed'
    })

    script = [
      (_req, res) => {
        res.writeHead(400, { 'Content-Type': 'application/json' })
        res.end(
          JSON.stringify({ error: 'The number of tokens to keep exceeds the context length' })
        )
      }
    ]
    const full = await runAgent(start(), options)
    expect(full.outcome?.detail).toBe('El encargo no cabe en el contexto del modelo.')

    // LM Studio contesta 200 y manda el error dentro del flujo, con el contexto cargado.
    script = [(_req, res) => sendSse(res, fixture('lmstudio-context-error.sse'))]
    const loaded = await runAgent(start(), options)
    expect(loaded.outcome?.reason).toBe('server')
    expect(loaded.outcome?.detail).toBe(
      'La memoria de trabajo cargada (8192 tokens) se ha quedado corta.'
    )

    script = [
      (_req, res) => sendSse(res, `event: error\ndata: ${JSON.stringify({ error: 'Boom' })}\n\n`)
    ]
    const other = await runAgent(start(), options)
    expect(other.outcome?.detail).toBe('El servidor ha devuelto un error: Boom')

    const { options: down } = setup({ endpoint: { baseUrl: 'http://127.0.0.1:1' } })
    const unreachable = await runAgent(start(), down)
    expect(unreachable.outcome).toEqual({ reason: 'server', detail: 'Servidor no accesible.' })
  })

  it('reanudar con feedback sigue la misma conversación', async () => {
    const { options } = setup()
    script = [{ text: 'Primera ronda.' }]
    const first = await runAgent(start(), options)
    script = [{ text: 'Corregido.' }]
    const second = await runAgent(
      resumeConversation(first.messages, 'src/Producto.ts(2,3): error TS2322'),
      options
    )
    expect(second.summary).toBe('Corregido.')
    const sent = bodies[1]!.messages
    expect(sent.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'user'])
    expect(sent[3]!.content).toContain('TS2322')
    expect(second.messages).toHaveLength(5)
  })

  it('poda los resultados viejos de lectura al pasar del límite de trabajo', async () => {
    const { project, options } = setup({
      connection: {
        model: 'm',
        temperature: 0.2,
        maxOutputTokens: 1024,
        responseTimeoutS: 10,
        contextTokens: 4096
      }
    })
    const big = Array.from({ length: 400 }, (_, i) => `export const v${i} = ${i}`).join('\n')
    writeFileSync(join(project, 'src/grande.ts'), big)
    script = [
      { calls: [{ name: 'read_file', args: { path: 'src/grande.ts' } }] },
      {
        calls: [{ name: 'write_file', args: { path: 'src/largo.ts', content: 'x'.repeat(5000) } }]
      },
      { calls: [{ name: 'read_file', args: { path: 'src/Cliente.ts' } }] },
      { text: 'Hecho.' }
    ]
    const result = await runAgent(start(), options)
    expect(result.status).toBe('done')
    // La escritura larga pasa del límite: en la tercera petición la lectura de grande.ts ya está
    // omitida, y la escritura no se toca.
    const third = bodies[2]!.messages.filter((m) => m.role === 'tool')
    expect(third[0]!.content).toContain('omitido para ahorrar contexto')
    expect(third[1]!.content).toContain('src/largo.ts')
    const fourth = bodies[3]!.messages.filter((m) => m.role === 'tool')
    expect(fourth[2]!.content).toContain('export interface Cliente')
  })

  it('un archivo largo se lee entero por partes: la poda deja sitio para la siguiente', async () => {
    const { project, options } = setup({
      connection: {
        model: 'm',
        temperature: 0.2,
        maxOutputTokens: 1024,
        responseTimeoutS: 10,
        contextTokens: 8192
      },
      maxSteps: 60
    })
    const long = Array.from({ length: 1200 }, (_, i) => `- Tarea ${i + 1}: repasar la sección`)
    writeFileSync(join(project, 'src/tasks.md'), long.join('\n'))
    // El modelo pide siempre la parte que le indica el resultado anterior.
    const follow: Reply = (req, res) => {
      const body = JSON.parse(req.body) as { messages: ChatMessage[] }
      const last = body.messages.at(-1)!
      const next = last.role === 'tool' ? /offset=(\d+)\)$/.exec(last.content ?? '') : null
      if (last.role === 'tool' && !next) return sendSse(res, sse([textChunk('Hecho.', 'stop')]))
      const args = { path: 'src/tasks.md', ...(next ? { offset: Number(next[1]) } : {}) }
      return sendSse(res, toolCallsSse([{ name: 'read_file', args }]))
    }
    script = Array.from({ length: 60 }, () => follow)
    const result = await runAgent(start(), options)
    expect(result.status).toBe('done')
    const reads = result.messages.filter((m) => m.role === 'tool').map((m) => m.content ?? '')
    expect(reads.some((r) => r.includes('No queda memoria'))).toBe(false)
    expect(result.messages.at(-2)!.content).toMatch(/^\[Líneas \d+–1200 de 1200\]/)
    // Las partes no se encogen hasta unas pocas líneas.
    expect(result.steps.length).toBeLessThan(20)
  })

  it('ajusta maxTokens a lo que queda de la memoria de trabajo y poda antes de fallar', async () => {
    const { options } = setup({
      connection: {
        model: 'm',
        temperature: 0.2,
        maxOutputTokens: 4096,
        responseTimeoutS: 10,
        contextTokens: 8192
      }
    })
    script = [{ text: 'Hecho.' }]
    const done = await runAgent(startConversation('Eres Paula.', 'x'.repeat(18_000)), options)
    expect(done.status).toBe('done')
    const tokens = conversationTokens(bodies[0]!.messages)
    expect(bodies[0]!.max_tokens).toBe(8192 - tokens - 256)
    expect(tokens + bodies[0]!.max_tokens!).toBeLessThanOrEqual(8192)

    // Una lectura vieja que no deja sitio para la respuesta se poda y el encargo sigue.
    const old: ChatMessage[] = [
      ...startConversation('Eres Paula.', 'Lee y resume.'),
      {
        role: 'assistant',
        content: null,
        tool_calls: [
          { id: 'a', type: 'function', function: { name: 'read_file', arguments: '{}' } }
        ]
      },
      { role: 'tool', tool_call_id: 'a', content: 'y'.repeat(26_000) },
      {
        role: 'assistant',
        content: null,
        tool_calls: [
          { id: 'b', type: 'function', function: { name: 'list_files', arguments: '{}' } }
        ]
      },
      { role: 'tool', tool_call_id: 'b', content: 'src/Cliente.ts' }
    ]
    script = [{ text: 'Resumido.' }]
    expect((await runAgent(old, options)).status).toBe('done')
    expect(bodies[1]!.messages[3]!.content).toContain('omitido para ahorrar contexto')
    expect(bodies[1]!.max_tokens).toBe(4096)

    // Si ni podando queda sitio para responder, termina con el motivo y no pregunta al servidor.
    const full = await runAgent(startConversation('Eres Paula.', 'x'.repeat(27_000)), options)
    expect(full.outcome).toEqual({
      reason: 'server',
      detail: 'El encargo no cabe en el contexto del modelo.'
    })
    expect(bodies).toHaveLength(2)
  })
})

describe('pruneConversation', () => {
  it('no toca los resultados de escritura ni los de la última respuesta', () => {
    const big = 'x'.repeat(4000)
    const messages: ChatMessage[] = [
      { role: 'system', content: 's' },
      { role: 'user', content: 'u' },
      {
        role: 'assistant',
        content: null,
        tool_calls: [
          { id: 'a', type: 'function', function: { name: 'read_file', arguments: '{}' } },
          { id: 'b', type: 'function', function: { name: 'write_file', arguments: '{}' } }
        ]
      },
      { role: 'tool', tool_call_id: 'a', content: big },
      { role: 'tool', tool_call_id: 'b', content: big },
      {
        role: 'assistant',
        content: null,
        tool_calls: [{ id: 'c', type: 'function', function: { name: 'search', arguments: '{}' } }]
      },
      { role: 'tool', tool_call_id: 'c', content: big }
    ]
    expect(pruneConversation(messages, 100_000)).toBe(0)
    expect(pruneConversation(messages, 100)).toBe(1)
    expect(messages[3]!.content).toContain('omitido')
    expect(messages[4]!.content).toBe(big)
    expect(messages[6]!.content).toBe(big)
  })
})

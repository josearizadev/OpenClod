import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  ChatService,
  ChatServiceError,
  IDLE_CLOSE_MS,
  type ChatServiceDeps,
  type NewSessionInfo,
  type ResumeTarget
} from '../../src/main/services/chat/chat-service'
import type { SddRole } from '../../src/shared/spec'
import {
  checkCwd,
  resolveClaudeExecutable,
  baseOptions
} from '../../src/main/services/chat/claude-runtime'
import type { ChatCatalog, ChatEvent, ChatPluginError } from '../../src/shared/chat'
import { emitUntil, fakeFactory, flush, isResult, pushes, replay } from './chat-fake-query'

const quiet = { info: (): void => {}, warn: (): void => {}, error: (): void => {} }
const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'bitacora-chat-'))
  dirs.push(dir)
  return dir
}

function setup(
  targets: Record<string, ResumeTarget> = {},
  extra: Partial<ChatServiceDeps> = {}
): {
  service: ChatService
  queries: ReturnType<typeof fakeFactory>['queries']
  log: ChatEvent[]
  root: string
  clock: { now: number }
  turnEnds: { n: number }
} {
  const root = tempDir()
  mkdirSync(join(root, 'proyecto'))
  mkdirSync(join(root, '.claude'))
  const { factory, queries } = fakeFactory()
  const log: ChatEvent[] = []
  const clock = { now: 1_000_000 }
  const turnEnds = { n: 0 }
  const deps: ChatServiceDeps = {
    query: factory,
    base: () => ({ includePartialMessages: true }),
    claudeDir: () => join(root, '.claude'),
    resumeTarget: (id) => targets[id] ?? null,
    emit: (e) => log.push(e),
    onTurnEnd: () => {
      turnEnds.n += 1
    },
    knownModels: () => ['haiku', 'sonnet', 'claude-haiku-5-5'],
    log: quiet,
    now: () => clock.now,
    closeGraceMs: 0,
    ...extra
  }
  return { service: new ChatService(deps), queries, log, root, clock, turnEnds }
}

describe('ChatService', () => {
  it('sesión nueva: avisa una vez con su id y su carpeta; reanudar o incógnito no avisa', async () => {
    const calls: [string, NewSessionInfo][] = []
    const id = '23a86f7b-e53a-4322-9146-2d28cfab6b81'
    const { service, root, queries } = setup(
      { [id]: { sessionId: id, cwd: '' } },
      { onNewSession: (sessionId, info) => calls.push([sessionId, info]) }
    )
    const folderId = '6f1c2b4e-8d3a-4f5b-9c7e-1a2b3c4d5e6f'
    const [a] = pushes('pregunta')
    await service.start({ cwd: join(root, 'proyecto'), text: a!.text, uuid: a!.uuid, folderId })
    await flush()
    await emitUntil(
      queries[0]!,
      replay('pregunta'),
      (m) => isResult(m),
      () => {
        const req = service.snapshot(id)!.permissions[0]!
        service.respond({ sessionId: id, requestId: req.requestId, decision: 'deny' })
      }
    )
    expect(calls).toEqual([[id, { cwd: join(root, 'proyecto'), folderId, context: '' }]])

    const [b] = pushes('pregunta')
    await service.start({
      cwd: join(root, 'proyecto'),
      text: b!.text,
      uuid: b!.uuid,
      incognito: true,
      folderId
    })
    await flush()
    await emitUntil(
      queries[1]!,
      replay('pregunta'),
      (m) => isResult(m),
      () => {
        const req = service.active().find((e) => e.incognito)
        const snap = req?.sessionId ? service.snapshot(req.sessionId) : null
        const perm = snap?.permissions[0]
        if (snap && perm)
          service.respond({
            sessionId: snap.sessionId!,
            requestId: perm.requestId,
            decision: 'deny'
          })
      }
    )
    expect(calls).toHaveLength(1)
  })

  it('start comprueba la carpeta', async () => {
    const { service, root, queries } = setup()
    await expect(
      service.start({ cwd: join(root, 'no-existe'), text: 'hola' })
    ).rejects.toMatchObject({
      code: 'INVALID_CWD'
    })
    await expect(
      service.start({ cwd: join(root, '.claude'), text: 'hola' })
    ).rejects.toBeInstanceOf(ChatServiceError)
    expect(queries).toHaveLength(0)
    const { chatId, uuid } = await service.start({
      cwd: join(root, 'proyecto'),
      text: 'hola',
      mode: 'plan'
    })
    await flush()
    expect(chatId).toMatch(/^[0-9a-f-]{36}$/)
    expect(queries[0]!.received.map((m) => m.uuid)).toEqual([uuid])
    expect(queries[0]!.options.permissionMode).toBe('plan')
    expect(service.active()).toEqual([
      { chatId, sessionId: null, status: 'starting', incognito: false }
    ])
  })

  it('al conocer el id, la sesión se encuentra por él; fin de turno avisa', async () => {
    const { service, root, queries, turnEnds } = setup()
    const [a] = pushes('pregunta')
    await service.start({ cwd: join(root, 'proyecto'), text: a!.text, uuid: a!.uuid })
    await flush()
    await emitUntil(queries[0]!, replay('pregunta'), isResult, () => {
      const id = '23a86f7b-e53a-4322-9146-2d28cfab6b81'
      const req = service.snapshot(id)!.permissions[0]!
      service.respond({ sessionId: id, requestId: req.requestId, decision: 'deny' })
    })
    await flush()
    const snap = service.snapshot('23a86f7b-e53a-4322-9146-2d28cfab6b81')
    expect(snap).toMatchObject({
      status: 'idle',
      sessionId: '23a86f7b-e53a-4322-9146-2d28cfab6b81'
    })
    expect(turnEnds.n).toBe(1)
  })

  it('send a una sesión no activa la reanuda en su carpeta y con su modelo', async () => {
    const root = tempDir()
    const cwd = join(root, 'p')
    mkdirSync(cwd)
    const { service, queries } = setup({
      origen: { sessionId: 'ultima', cwd, model: 'claude-haiku-5-5' },
      ultima: { sessionId: 'ultima', cwd, model: 'claude-haiku-5-5' }
    })
    const { chatId } = await service.send({ sessionId: 'origen', text: 'sigue' })
    await flush()
    expect(queries[0]!.options).toMatchObject({ resume: 'ultima', model: 'claude-haiku-5-5' })
    // Se llega por los dos ids, y un segundo mensaje no crea otro proceso.
    expect(service.get('origen')?.chatId).toBe(chatId)
    expect(service.get('ultima')?.chatId).toBe(chatId)
    await service.send({ sessionId: 'ultima', text: 'más' })
    expect(queries).toHaveLength(1)
  })

  it('contexto: sesión nueva con preset + append; sin contexto o con `context: false`, sin systemPrompt', async () => {
    const asked: [string, string | undefined][] = []
    const { service, root, queries } = setup(
      {},
      {
        contextFor: async (cwd, folderId) => {
          asked.push([cwd, folderId])
          return folderId ? 'CONTEXTO' : ''
        }
      }
    )
    const cwd = join(root, 'proyecto')
    const folderId = '6f1c2b4e-8d3a-4f5b-9c7e-1a2b3c4d5e6f'
    await service.start({ cwd, text: 'a', folderId })
    await service.start({ cwd, text: 'b' })
    await service.start({ cwd, text: 'c', folderId, context: false })
    await service.start({ cwd, text: 'd', folderId, incognito: true })
    await flush()
    expect(queries[0]!.options.systemPrompt).toEqual({
      type: 'preset',
      preset: 'claude_code',
      append: 'CONTEXTO'
    })
    expect(queries[1]!.options.systemPrompt).toBeUndefined()
    expect(queries[2]!.options.systemPrompt).toBeUndefined()
    // De incógnito también recibe el contexto.
    expect(queries[3]!.options.systemPrompt).toMatchObject({ append: 'CONTEXTO' })
    // Con `context: false` ni se calcula.
    expect(asked).toHaveLength(3)
  })

  it('contexto: al reanudar se envía el que se fijó, no el actual; un fallo no impide la sesión', async () => {
    const root = tempDir()
    const cwd = join(root, 'p')
    mkdirSync(cwd)
    const { service, queries } = setup(
      {
        a: { sessionId: 'a', cwd },
        b: { sessionId: 'b', cwd }
      },
      {
        contextFor: async () => 'ACTUAL',
        appliedContext: async (id) => {
          if (id === 'b') throw new Error('disco')
          return id === 'a' ? 'FIJADO' : null
        }
      }
    )
    await service.send({ sessionId: 'a', text: 'sigue' })
    await service.send({ sessionId: 'b', text: 'sigue' })
    await flush()
    expect(queries[0]!.options).toMatchObject({
      resume: 'a',
      systemPrompt: { type: 'preset', preset: 'claude_code', append: 'FIJADO' }
    })
    expect(queries[1]!.options).toMatchObject({ resume: 'b' })
    expect(queries[1]!.options.systemPrompt).toBeUndefined()
  })

  it('SDD: pautas en el contexto (también con `context: false`) y papel en onNewSession', async () => {
    const asked: [string | undefined, { sdd?: SddRole; base?: boolean } | undefined][] = []
    const calls: [string, NewSessionInfo][] = []
    const id = '23a86f7b-e53a-4322-9146-2d28cfab6b81'
    const { service, root, queries } = setup(
      {},
      {
        contextFor: async (_cwd, folderId, options) => {
          asked.push([folderId, options])
          return options?.sdd ? `CONTEXTO+${options.sdd.role}` : 'CONTEXTO'
        },
        onNewSession: (sessionId, info) => calls.push([sessionId, info])
      }
    )
    const cwd = join(root, 'proyecto')
    const folderId = '6f1c2b4e-8d3a-4f5b-9c7e-1a2b3c4d5e6f'
    const task: SddRole = { role: 'task', n: '4', title: 'Lector' }
    const [a] = pushes('pregunta')
    await service.start({ cwd, text: a!.text, uuid: a!.uuid, folderId, sdd: task })
    await service.start({ cwd, text: 'b', sdd: { role: 'plan' }, context: false })
    await flush()
    expect(asked).toEqual([
      [folderId, { sdd: task }],
      [undefined, { sdd: { role: 'plan' }, base: false }]
    ])
    expect(queries[0]!.options.systemPrompt).toMatchObject({ append: 'CONTEXTO+task' })
    expect(queries[1]!.options.systemPrompt).toMatchObject({ append: 'CONTEXTO+plan' })
    await emitUntil(queries[0]!, replay('pregunta'), isResult, () => {
      const req = service.snapshot(id)!.permissions[0]!
      service.respond({ sessionId: id, requestId: req.requestId, decision: 'deny' })
    })
    expect(calls).toEqual([[id, { cwd, folderId, context: 'CONTEXTO+task', sdd: task }]])
  })

  it('carpetas extra: additionalDirectories al empezar y al reanudar; nunca en incógnito', async () => {
    const root = tempDir()
    const cwd = join(root, 'p')
    mkdirSync(cwd)
    const asked: unknown[] = []
    const { service, queries } = setup(
      { a: { sessionId: 'a', cwd } },
      {
        extraDirs: async (_cwd, info) => {
          asked.push(info)
          if (info.sessionId === 'a') return ['/almacen/a']
          return info.sdd ? ['/almacen/plan'] : []
        }
      }
    )
    await service.start({ cwd, text: 'x', sdd: { role: 'plan' } })
    await service.start({ cwd, text: 'y' })
    await service.start({ cwd, text: 'z', incognito: true })
    await service.send({ sessionId: 'a', text: 'sigue' })
    await flush()
    expect(queries[0]!.options.additionalDirectories).toEqual(['/almacen/plan'])
    expect(queries[1]!.options.additionalDirectories).toBeUndefined()
    expect(queries[2]!.options.additionalDirectories).toBeUndefined()
    expect(queries[3]!.options).toMatchObject({
      resume: 'a',
      additionalDirectories: ['/almacen/a']
    })
    expect(asked).toEqual([{ sdd: { role: 'plan' } }, {}, { sessionId: 'a' }])
  })

  it('SDD con incógnito se rechaza sin abrir proceso', async () => {
    const { service, root, queries } = setup()
    await expect(
      service.start({
        cwd: join(root, 'proyecto'),
        text: 'hola',
        incognito: true,
        sdd: { role: 'plan' }
      })
    ).rejects.toMatchObject({ code: 'INVALID_ARGS' })
    expect(queries).toHaveLength(0)
  })

  it('avisa al reanudar una sesión y al cerrarla, con todos sus ids', async () => {
    const root = tempDir()
    const cwd = join(root, 'p')
    mkdirSync(cwd)
    const opened: [string, string][] = []
    const ended: string[][] = []
    const { service } = setup(
      {
        origen: { sessionId: 'ultima', cwd },
        ultima: { sessionId: 'ultima', cwd }
      },
      {
        onSessionOpened: (id, at) => opened.push([id, at]),
        onSessionEnded: (ids) => ended.push(ids)
      }
    )
    await service.send({ sessionId: 'origen', text: 'sigue' })
    await service.send({ sessionId: 'ultima', text: 'más' })
    await flush()
    // El segundo mensaje va a la sesión ya abierta: no vuelve a avisar.
    expect(opened).toHaveLength(1)
    expect(opened[0]![0]).toBe('ultima')
    await service.close('origen')
    await flush()
    expect(ended[0]!.sort()).toEqual(['origen', 'ultima'])
  })

  it('un modelo guardado que ya no existe no se pasa', async () => {
    const root = tempDir()
    const { service, queries } = setup({ s: { sessionId: 's', cwd: root, model: 'claude-viejo' } })
    await service.send({ sessionId: 's', text: 'hola' })
    await flush()
    expect(queries[0]!.options.model).toBeUndefined()
    await expect(service.setModel('s', 'inventado')).rejects.toMatchObject({ code: 'INVALID_ARGS' })
    await service.setModel('s', 'sonnet')
    expect(queries[0]!.calls).toEqual(['setModel:sonnet'])
  })

  it('carpeta de la sesión desaparecida o sesión desconocida', async () => {
    const gone = join(tempDir(), 'borrada')
    const { service } = setup({ s: { sessionId: 's', cwd: gone } })
    await expect(service.send({ sessionId: 's', text: 'x' })).rejects.toMatchObject({
      code: 'INVALID_CWD',
      message: 'La carpeta de esta sesión ya no existe.'
    })
    await expect(service.send({ sessionId: 'nadie', text: 'x' })).rejects.toMatchObject({
      code: 'NOT_FOUND'
    })
    expect(() => service.require('nadie')).toThrow(ChatServiceError)
    expect(service.snapshot('nadie')).toBeNull()
  })

  it('inactividad: cierra la sesión en reposo pasados 10 min', async () => {
    const { service, root, queries, clock } = setup()
    const [a] = pushes('saltar')
    await service.start({ cwd: join(root, 'proyecto'), text: a!.text, uuid: a!.uuid })
    await flush()
    await emitUntil(queries[0]!, replay('saltar'), isResult)
    await flush()
    clock.now += IDLE_CLOSE_MS - 1
    service.sweepIdle()
    expect(service.size).toBe(1)
    clock.now += 2
    service.sweepIdle()
    expect(service.size).toBe(0)
    await flush()
    expect(queries[0]!.inputClosed).toBe(true)
  })

  it('trabajando no se cierra por inactividad; busy y closeAll', async () => {
    const { service, root, queries, clock } = setup()
    await service.start({ cwd: join(root, 'proyecto'), text: 'uno' })
    await service.start({ cwd: join(root, 'proyecto'), text: 'dos' })
    await flush()
    expect(service.busy()).toEqual({ working: 2, waiting: 0 })
    clock.now += IDLE_CLOSE_MS * 2
    service.sweepIdle()
    expect(service.size).toBe(2)
    await service.closeAll()
    expect(service.size).toBe(0)
    expect(queries.every((q) => q.inputClosed && q.closed)).toBe(true)
    expect(queries.every((q) => q.calls.includes('interrupt'))).toBe(true)
  })

  it('incógnito: sin guardar en disco, sin cierre por inactividad ni relanzamientos (Saltar permisos lo aprueba la app); cerrar la borra', async () => {
    const { service, root, queries, clock } = setup()
    const [a] = pushes('saltar')
    await service.start({
      cwd: join(root, 'proyecto'),
      text: a!.text,
      uuid: a!.uuid,
      incognito: true
    })
    await flush()
    expect(queries[0]!.options.persistSession).toBe(false)
    await emitUntil(queries[0]!, replay('saltar'), isResult)
    await flush()
    const [entry] = service.active()
    expect(entry).toMatchObject({ incognito: true, status: 'idle' })
    const id = entry!.sessionId!
    expect(service.snapshot(id)?.incognito).toBe(true)

    clock.now += IDLE_CLOSE_MS * 2
    service.sweepIdle()
    expect(service.size).toBe(1)

    await expect(service.setChrome(id, true)).rejects.toMatchObject({ code: 'INVALID_ARGS' })
    expect(service.snapshot(id)).toMatchObject({ mode: 'default', chrome: { enabled: false } })
    // «Saltar permisos» sí: la app aprueba por su cuenta, sin relanzar el proceso.
    await service.setMode(id, 'bypassPermissions')
    expect(service.snapshot(id)).toMatchObject({ mode: 'bypassPermissions' })
    expect(queries[0]!.closed).toBe(false)
    expect(queries[0]!.inputClosed).toBe(false)

    await service.close(id)
    expect(service.snapshot(id)).toBeNull()
    await expect(service.send({ sessionId: id, text: 'sigue' })).rejects.toMatchObject({
      code: 'NOT_FOUND'
    })
    expect(queries).toHaveLength(1)
  })
})

describe('ChatService: plugins', () => {
  const isInit = (l: Record<string, unknown>): boolean =>
    l['type'] === 'system' && l['subtype'] === 'init'
  const reloads = (calls: string[]): string[] => calls.filter((c) => c.startsWith('reloadPlugins'))

  /** Sesión de `saltar` hasta el final del turno: parada, con proceso. */
  async function idleSession(
    extra: Partial<ChatServiceDeps> = {}
  ): Promise<ReturnType<typeof setup> & { id: string }> {
    const ctx = setup({}, extra)
    const [a] = pushes('saltar')
    await ctx.service.start({ cwd: join(ctx.root, 'proyecto'), text: a!.text, uuid: a!.uuid })
    await flush()
    await emitUntil(ctx.queries[0]!, replay('saltar'), isResult)
    await flush()
    const id = ctx.service.active()[0]!.sessionId!
    return { ...ctx, id }
  }

  it('parada: recarga ya (reteniéndola si cambia las herramientas) y actualiza el menú «/»', async () => {
    const catalogs: ChatCatalog[] = []
    const { service, queries, log, id } = await idleSession({ onCatalog: (c) => catalogs.push(c) })
    log.length = 0
    service.reloadPluginsAll()
    await flush()
    expect(reloads(queries[0]!.calls)).toEqual(['reloadPlugins:hold'])
    expect(log.filter((e) => e.kind === 'commands').at(-1)).toMatchObject({
      commands: [{ name: 'hookify:hookify', description: 'Crea hooks' }]
    })
    expect(service.snapshot(id)!.commands).toEqual([
      { name: 'hookify:hookify', description: 'Crea hooks' }
    ])
    expect(catalogs.at(-1)).toMatchObject({
      models: [{ value: 'haiku' }],
      commands: [{ name: 'hookify:hookify' }]
    })
    // Sin recarga retenida no hay aviso.
    expect(log.some((e) => e.kind === 'plugins')).toBe(false)
  })

  it('trabajando: recarga al terminar el turno, no antes', async () => {
    const { service, root, queries } = setup()
    const [a] = pushes('saltar')
    await service.start({ cwd: join(root, 'proyecto'), text: a!.text, uuid: a!.uuid })
    await flush()
    const r = replay('saltar')
    await emitUntil(queries[0]!, r, isInit)
    await flush()
    expect(service.active()[0]!.status).toBe('working')
    service.reloadPluginsAll()
    await flush()
    expect(reloads(queries[0]!.calls)).toEqual([])
    await emitUntil(queries[0]!, r, isResult)
    await flush()
    expect(reloads(queries[0]!.calls)).toEqual(['reloadPlugins:hold'])
  })

  it('retenida: evento y estado `reloadHeld`; «Recargar plugins» la fuerza', async () => {
    const { service, queries, log, id } = await idleSession()
    queries[0]!.reloadResponse = { commands: [], held: true }
    const before = service.snapshot(id)!.commands
    service.reloadPluginsAll()
    await flush()
    expect(log.filter((e) => e.kind === 'plugins').at(-1)).toMatchObject({
      reloadHeld: true,
      loadErrors: []
    })
    expect(service.snapshot(id)!.plugins.reloadHeld).toBe(true)
    // Retenida: el menú no cambia.
    expect(service.snapshot(id)!.commands).toEqual(before)

    queries[0]!.reloadResponse = { commands: [{ name: 'nuevo', description: '' }] }
    await service.reloadPlugins(id)
    expect(reloads(queries[0]!.calls)).toEqual(['reloadPlugins:hold', 'reloadPlugins:force'])
    expect(service.snapshot(id)!.plugins.reloadHeld).toBe(false)
    expect(log.filter((e) => e.kind === 'plugins').at(-1)).toMatchObject({ reloadHeld: false })
    expect(service.snapshot(id)!.commands).toEqual([{ name: 'nuevo', description: '' }])
  })

  it('proceso cerrado: no recarga ni lo relanza; otro proyecto (`local`): no le afecta', async () => {
    const { service, queries, root } = await idleSession()
    service.reloadPluginsAll(join(root, 'otro'))
    await flush()
    expect(reloads(queries[0]!.calls)).toEqual([])
    service.reloadPluginsAll(join(root, 'proyecto'))
    await flush()
    expect(reloads(queries[0]!.calls)).toEqual(['reloadPlugins:hold'])

    queries[0]!.crash()
    await flush()
    expect(service.active()[0]!.status).toBe('closed')
    service.reloadPluginsAll()
    await flush()
    expect(reloads(queries[0]!.calls)).toEqual(['reloadPlugins:hold'])
    expect(queries).toHaveLength(1)
  })

  it('errores de carga del `init`: evento en la sesión y aviso al servicio de plugins', async () => {
    const seen: ChatPluginError[][] = []
    const { service, root, queries, log } = setup({}, { onPluginErrors: (e) => seen.push(e) })
    const [a] = pushes('saltar')
    await service.start({ cwd: join(root, 'proyecto'), text: a!.text, uuid: a!.uuid })
    await flush()
    const init = replay('saltar').lines.find(isInit)!
    const error = {
      plugin: 'hookify@claude-plugins-official',
      type: 'hook-load-failed',
      message: 'x'
    }
    queries[0]!.emit({ ...init, plugin_errors: [error] })
    await flush()
    expect(seen).toEqual([[error]])
    expect(log.filter((e) => e.kind === 'plugins').at(-1)).toMatchObject({
      loadErrors: [error],
      reloadHeld: false
    })
    const id = service.active()[0]!.sessionId!
    expect(service.snapshot(id)!.plugins.loadErrors).toEqual([error])
  })
})

describe('claude-runtime', () => {
  it('checkCwd: carpeta válida, inexistente, relativa, archivo y dentro de la de Claude Code', async () => {
    const root = tempDir()
    const claude = join(root, '.claude')
    mkdirSync(join(claude, 'projects'), { recursive: true })
    mkdirSync(join(root, 'p'))
    writeFileSync(join(root, 'a.txt'), 'x')
    expect((await checkCwd(join(root, 'p'), claude)).ok).toBe(true)
    for (const cwd of [join(root, 'no'), 'relativa', join(root, 'a.txt')])
      expect(await checkCwd(cwd, claude)).toEqual({ ok: false, reason: 'missing' })
    expect(await checkCwd(join(claude, 'projects'), claude)).toEqual({
      ok: false,
      reason: 'claude-dir'
    })
    mkdirSync(join(root, '.claude-otra'))
    expect((await checkCwd(join(root, '.claude-otra'), claude)).ok).toBe(true)
  })

  it('resolveClaudeExecutable cambia app.asar por app.asar.unpacked', () => {
    const resolve = (): string => 'C:\\app\\resources\\app.asar\\node_modules\\x\\claude.exe'
    expect(resolveClaudeExecutable(resolve, 'win32', 'x64')).toBe(
      'C:\\app\\resources\\app.asar.unpacked\\node_modules\\x\\claude.exe'
    )
    expect(
      resolveClaudeExecutable(() => {
        throw new Error('no')
      })
    ).toBeUndefined()
  })

  it('baseOptions: todos los ajustes, sin restricciones; CLAUDE_CONFIG_DIR si es propia', () => {
    const plain = baseOptions({
      claudeDir: 'C:\\c',
      customClaudeDir: false,
      claudePath: 'C:\\claude.exe'
    })
    expect(plain).toEqual({
      pathToClaudeCodeExecutable: 'C:\\claude.exe',
      includePartialMessages: true,
      settingSources: ['user', 'project', 'local']
    })
    expect(plain).not.toHaveProperty('tools')
    expect(plain).not.toHaveProperty('strictMcpConfig')
    const custom = baseOptions({ claudeDir: 'D:\\otra', customClaudeDir: true, env: { A: '1' } })
    expect(custom.env).toEqual({ A: '1', CLAUDE_CONFIG_DIR: 'D:\\otra' })
  })
})

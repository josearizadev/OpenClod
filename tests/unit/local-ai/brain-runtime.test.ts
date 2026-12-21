import { describe, expect, it, vi } from 'vitest'
import type { Brain, FitInfo, PaulaProgress, ServerId } from '../../../src/shared/local-ai'
import {
  createBrainRuntime,
  suggestNickname,
  type BrainRuntimeDeps
} from '../../../src/main/services/local-ai/brain-runtime'
import type { MachineMemory } from '../../../src/main/services/local-ai/machine'
import type {
  ChatFn,
  LoadedModel,
  ServerAdapter,
  ServerModel
} from '../../../src/main/services/local-ai/servers/types'

const GIB = 1024 ** 3
const MIB = 1024 ** 2
/** El equipo del usuario: RTX 4070 (12 282 MiB) y 64 GB de RAM. */
const MACHINE: MachineMemory = { vramBytes: 12_282 * MIB, ramBytes: 64 * GIB }

const CODER: ServerModel = {
  key: 'qwen/qwen3-coder-30b',
  name: 'Qwen3 Coder 30B',
  bytes: 17.4 * GIB,
  maxContext: 262_144,
  toolsHint: true
}
const KALI: ServerModel = {
  key: 'huihui-ai_qwen3-14b-abliterated',
  name: 'Huihui Ai Qwen3 14B Abliterated',
  bytes: 8.4 * GIB,
  maxContext: 40_960,
  toolsHint: false
}
const SMALL: ServerModel = {
  key: 'llama-3.2-3b',
  name: 'Llama 3.2 3B',
  bytes: 2 * GIB,
  maxContext: 131_072,
  toolsHint: true
}
const BIG: ServerModel = {
  key: 'gpt-oss-120b',
  name: 'GPT OSS 120B',
  bytes: 30 * GIB,
  maxContext: 131_072,
  toolsHint: true
}

/** Estimaciones de `lms` en este equipo (las del 30B y del 14B, reales). */
const ESTIMATES: Record<string, Record<number, number>> = {
  [CODER.key]: { 16_384: 18.71 * GIB, 32_768: 19.53 * GIB, 65_536: 21.18 * GIB },
  [KALI.key]: { 16_384: 10.41 * GIB, 32_768: 12.9 * GIB, 65_536: 15.5 * GIB },
  [SMALL.key]: { 16_384: 2.5 * GIB, 32_768: 3 * GIB, 65_536: 4 * GIB },
  [BIG.key]: { 16_384: 60 * GIB, 32_768: 62 * GIB, 65_536: 64 * GIB }
}

const fakeChat: ChatFn = async () => ({
  ok: true,
  text: 'OK',
  toolCalls: [],
  fallback: false,
  usage: null,
  finish: 'stop'
})

interface FakeOptions {
  id?: ServerId
  kind?: ServerAdapter['kind']
  installed?: boolean
  running?: boolean
  outdated?: boolean
  models?: ServerModel[]
  loaded?: LoadedModel[]
  /** Motivo con el que falla la carga. */
  loadFails?: string
  /** Lo ajeno no se deja liberar. */
  stuckForeign?: boolean
  /** Para hacer esperar a `load`. */
  loadGate?: () => Promise<void>
  fixed?: number | null
}

type Fake = ServerAdapter & {
  state: { running: boolean; loaded: LoadedModel[] }
  calls: string[]
}

function fakeAdapter(options: FakeOptions = {}): Fake {
  const models = options.models ?? [CODER, KALI, SMALL, BIG]
  const state = { running: options.running ?? true, loaded: [...(options.loaded ?? [])] }
  const calls: string[] = []
  const bytesOf = (key: string): number | null => models.find((m) => m.key === key)?.bytes ?? null
  return {
    id: options.id ?? 'lmstudio',
    kind: options.kind ?? 'lmstudio',
    state,
    calls,
    async detect() {
      calls.push('detect')
      return {
        installed: options.installed ?? true,
        running: state.running,
        outdated: options.outdated ?? false
      }
    },
    async start() {
      calls.push('start')
      state.running = true
      return { ok: true }
    },
    async listModels() {
      calls.push('listModels')
      return models
    },
    async loaded() {
      calls.push('loaded')
      return state.loaded.map((m) => ({ ...m }))
    },
    async estimate(model, n) {
      calls.push(`estimate ${model.key} ${n}`)
      return ESTIMATES[model.key]?.[n] ?? null
    },
    async load(key, n, idleS) {
      calls.push(`load ${key} ${n} ${idleS}`)
      await options.loadGate?.()
      if (options.loadFails) return { ok: false, reason: options.loadFails }
      state.loaded = state.loaded.filter((m) => !(m.owned && m.key === key))
      state.loaded.push(own(key, n, bytesOf(key)))
      return { ok: true }
    },
    async unload(key, which) {
      calls.push(`unload ${key} ${which}`)
      if (which === 'foreign' && options.stuckForeign) return
      state.loaded = state.loaded.filter((m) => !(m.key === key && m.owned === (which === 'owned')))
    },
    chat(key) {
      return { endpoint: { baseUrl: 'http://fake' }, chat: fakeChat, model: `openclod/${key}` }
    },
    fixedContext: () => options.fixed ?? null
  }
}

function own(key: string, contextTokens: number, bytes: number | null = null): LoadedModel {
  return { key, instanceId: `openclod/${key}`, contextTokens, owned: true, bytes }
}

function foreign(model: ServerModel, contextTokens: number): LoadedModel {
  return { key: model.key, instanceId: model.key, contextTokens, owned: false, bytes: model.bytes }
}

function brain(model: ServerModel, overrides: Partial<Brain> = {}): Brain {
  return {
    id:
      model === CODER
        ? '11111111-1111-4111-8111-111111111111'
        : '22222222-2222-4222-8222-222222222222',
    nickname: model === CODER ? 'Coder' : 'Kali',
    tag: '',
    server: 'lmstudio',
    model: model.key,
    temperature: 0.2,
    maxOutputTokens: 8192,
    responseTimeoutS: 300,
    ...overrides
  }
}

function runtime(
  adapters: ServerAdapter[],
  overrides: Partial<BrainRuntimeDeps> = {}
): ReturnType<typeof createBrainRuntime> {
  return createBrainRuntime({
    adapters: () => adapters,
    machine: async () => MACHINE,
    idleMinutes: () => 10,
    brains: () => [brain(CODER), brain(KALI)],
    log: { warn: () => undefined },
    ...overrides
  })
}

function progress(): { events: PaulaProgress[]; onProgress: (p: PaulaProgress) => void } {
  const events: PaulaProgress[] = []
  return { events, onProgress: (p) => events.push(p) }
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

describe('suggestNickname', () => {
  it('quita publicador, tamaño y variante', () => {
    expect(suggestNickname('Qwen3 Coder 30B')).toBe('Qwen3 Coder')
    expect(suggestNickname('qwen/qwen3-coder-30b')).toBe('qwen3 coder')
    expect(suggestNickname('Qwen3 Coder 30B A3B Instruct')).toBe('Qwen3 Coder')
    expect(suggestNickname('qwen3:14b')).toBe('qwen3')
    expect(suggestNickname('Huihui Ai Qwen3 14B Abliterated')).toBe('Huihui Ai Qwen3')
    expect(suggestNickname('Mistral Small Q4_K_M')).toBe('Mistral Small')
  })

  it('si todo es tamaño, el nombre entero; como mucho 30 caracteres', () => {
    expect(suggestNickname('30B')).toBe('30B')
    expect(suggestNickname('Un nombre de modelo larguísimo sin tamaño alguno')).toHaveLength(30)
  })
})

describe('prepare', () => {
  it('camino rápido: ya cargado como propio, una sola llamada a loaded()', async () => {
    const lm = fakeAdapter({ loaded: [own(CODER.key, 32_768, CODER.bytes)] })
    const { events, onProgress } = progress()
    const result = await runtime([lm]).prepare(brain(CODER), { onProgress })
    expect(result).toMatchObject({
      ok: true,
      model: 'openclod/qwen/qwen3-coder-30b',
      contextTokens: 32_768
    })
    expect(lm.calls.filter((c) => c === 'loaded')).toHaveLength(1)
    expect(lm.calls.some((c) => c.startsWith('load '))).toBe(false)
    expect(events).toEqual([{ phase: 'ready' }])
  })

  it('servidor apagado: lo enciende (starting), carga (loading) y queda listo', async () => {
    const lm = fakeAdapter({ running: false })
    const { events, onProgress } = progress()
    const result = await runtime([lm]).prepare(brain(CODER), { onProgress })
    expect(result).toMatchObject({ ok: true, contextTokens: 32_768 })
    expect(events).toEqual([
      { phase: 'starting', server: 'lmstudio', label: 'LM Studio' },
      { phase: 'loading', brainId: brain(CODER).id, label: 'Coder' },
      { phase: 'ready' }
    ])
    // 32k repartido entre gráfica y RAM, con liberación a los 10 min.
    expect(lm.calls).toContain('load qwen/qwen3-coder-30b 32768 600')
  })

  it('el 14B cabe bien con 16k', async () => {
    const lm = fakeAdapter()
    const result = await runtime([lm]).prepare(brain(KALI), { onProgress: () => undefined })
    expect(result).toMatchObject({ ok: true, contextTokens: 16_384 })
  })

  it('mismo modelo ajeno con 8 192 → pregunta; con permiso lo libera y carga 32 768', async () => {
    const lm = fakeAdapter({ loaded: [foreign(CODER, 8192)] })
    const rt = runtime([lm])
    const blocked = await rt.prepare(brain(CODER), { onProgress: () => undefined })
    expect(blocked).toEqual({ ok: false, blocked: ['Qwen3 Coder 30B'] })
    expect(lm.calls.some((c) => c.startsWith('unload') || c.startsWith('load '))).toBe(false)

    const freed = await rt.prepare(brain(CODER), {
      onProgress: () => undefined,
      allowFreeForeign: true
    })
    expect(freed).toMatchObject({ ok: true, contextTokens: 32_768 })
    expect(lm.calls).toContain('unload qwen/qwen3-coder-30b foreign')
    expect(lm.calls).toContain('load qwen/qwen3-coder-30b 32768 600')
  })

  it('mismo modelo ajeno con memoria de sobra: se usa tal cual, sin tocarlo', async () => {
    const lm = fakeAdapter({ loaded: [foreign(CODER, 65_536)] })
    const result = await runtime([lm]).prepare(brain(CODER), { onProgress: () => undefined })
    expect(result).toMatchObject({ ok: true, model: CODER.key, contextTokens: 65_536 })
    expect(lm.calls.some((c) => c.startsWith('unload') || c.startsWith('load '))).toBe(false)
  })

  it('un ajeno pequeño que cabe no se toca; uno grande que no deja sitio, sí estorba', async () => {
    const small = fakeAdapter({ loaded: [foreign(SMALL, 4096)] })
    const ok = await runtime([small]).prepare(brain(CODER), { onProgress: () => undefined })
    expect(ok).toMatchObject({ ok: true })
    expect(small.calls.filter((c) => c.startsWith('unload'))).toEqual([])
    expect(small.state.loaded.map((m) => m.key)).toContain(SMALL.key)

    const big = fakeAdapter({ loaded: [foreign(SMALL, 4096), foreign(BIG, 4096)] })
    const blocked = await runtime([big]).prepare(brain(CODER), { onProgress: () => undefined })
    expect(blocked).toEqual({ ok: false, blocked: ['GPT OSS 120B'] })
  })

  it('cambiar de cerebro libera el propio anterior antes de cargar', async () => {
    const lm = fakeAdapter({ loaded: [own(CODER.key, 32_768, CODER.bytes)] })
    const result = await runtime([lm]).prepare(brain(KALI), { onProgress: () => undefined })
    expect(result).toMatchObject({ ok: true, contextTokens: 16_384 })
    const unload = lm.calls.indexOf('unload qwen/qwen3-coder-30b owned')
    const load = lm.calls.indexOf('load huihui-ai_qwen3-14b-abliterated 16384 600')
    expect(unload).toBeGreaterThan(-1)
    expect(load).toBeGreaterThan(unload)
    expect(lm.state.loaded.map((m) => m.key)).toEqual([KALI.key])
  })

  it('carga que falla con la estimación por encima del presupuesto → «No cabe en este equipo»', async () => {
    // El ajeno grande no se deja liberar y la carga falla por memoria.
    const lm = fakeAdapter({
      loaded: [foreign(BIG, 4096)],
      stuckForeign: true,
      loadFails: 'LM Studio no ha podido cargar el modelo: out of memory'
    })
    const { events, onProgress } = progress()
    const result = await runtime([lm]).prepare(brain(CODER), {
      onProgress,
      allowFreeForeign: true
    })
    expect(result).toEqual({ ok: false, error: 'No cabe en este equipo' })
    expect(events.at(-1)).toEqual({ phase: 'error', message: 'No cabe en este equipo' })
  })

  it('carga que falla con sitio de sobra: el error del servidor en claro', async () => {
    const lm = fakeAdapter({ loadFails: 'LM Studio ha tardado demasiado en cargar el modelo.' })
    const result = await runtime([lm]).prepare(brain(CODER), { onProgress: () => undefined })
    expect(result).toEqual({
      ok: false,
      error: 'LM Studio ha tardado demasiado en cargar el modelo.'
    })
  })

  it('modelo que no cabe ni con 16k o con un máximo por debajo: no se intenta cargar', async () => {
    const lm = fakeAdapter({ models: [{ ...CODER, maxContext: 8192 }, BIG] })
    const rt = runtime([lm])
    expect(await rt.prepare(brain(CODER), { onProgress: () => undefined })).toEqual({
      ok: false,
      error: 'No cabe en este equipo'
    })
    expect(
      await rt.prepare(brain(CODER, { model: BIG.key }), { onProgress: () => undefined })
    ).toEqual({ ok: false, error: 'No cabe en este equipo' })
    expect(lm.calls.some((c) => c.startsWith('load '))).toBe(false)
  })

  it('servidor no instalado, desactualizado o modelo que ya no está', async () => {
    const off = (): void => undefined
    expect(
      await runtime([fakeAdapter({ installed: false, running: false })]).prepare(brain(CODER), {
        onProgress: off
      })
    ).toEqual({ ok: false, error: 'LM Studio no está instalado en este equipo.' })
    expect(
      await runtime([fakeAdapter({ outdated: true })]).prepare(brain(CODER), { onProgress: off })
    ).toMatchObject({ ok: false, error: expect.stringMatching(/^Hay que actualizar LM Studio/) })
    expect(
      await runtime([fakeAdapter({ models: [KALI] })]).prepare(brain(CODER), { onProgress: off })
    ).toEqual({ ok: false, error: 'El modelo qwen/qwen3-coder-30b ya no está en LM Studio.' })
    expect(await runtime([]).prepare(brain(CODER), { onProgress: off })).toEqual({
      ok: false,
      error: 'El servidor de este cerebro ya no existe.'
    })
  })

  it('«otro» servidor: ni enciende ni carga; usa la memoria escrita a mano', async () => {
    const id = '33333333-3333-4333-8333-333333333333'
    const other = fakeAdapter({ id, kind: 'other', fixed: 16_384 })
    const result = await runtime([other]).prepare(brain(CODER, { server: id }), {
      onProgress: () => undefined
    })
    expect(result).toMatchObject({ ok: true, contextTokens: 16_384 })
    expect(other.calls).toEqual([])
  })

  it('dos preparaciones a la vez se hacen en serie', async () => {
    let active = 0
    let most = 0
    const lm = fakeAdapter({
      loadGate: async () => {
        active++
        most = Math.max(most, active)
        await new Promise((resolve) => setTimeout(resolve, 10))
        active--
      }
    })
    const rt = runtime([lm])
    const order: string[] = []
    const a = rt.prepare(brain(CODER), { onProgress: () => undefined }).then(() => order.push('a'))
    const b = rt.prepare(brain(KALI), { onProgress: () => undefined }).then(() => order.push('b'))
    await Promise.all([a, b])
    expect(most).toBe(1)
    expect(order).toEqual(['a', 'b'])
    expect(lm.state.loaded.map((m) => m.key)).toEqual([KALI.key])
  })
})

describe('models', () => {
  it('lista enseguida y manda cada «¿cabe?» después, como mucho 2 a la vez', async () => {
    let active = 0
    let most = 0
    const lm = fakeAdapter({ running: false })
    const estimate = lm.estimate.bind(lm)
    lm.estimate = async (model, n) => {
      active++
      most = Math.max(most, active)
      await new Promise((resolve) => setTimeout(resolve, 5))
      active--
      return estimate(model, n)
    }
    const fits = new Map<string, FitInfo>()
    const { events, onProgress } = progress()
    const options = await runtime([lm]).models(
      'lmstudio',
      (key, fit) => fits.set(key, fit),
      onProgress
    )
    expect(events[0]).toEqual({ phase: 'starting', server: 'lmstudio', label: 'LM Studio' })
    expect(options.map((o) => [o.key, o.suggestedNickname, o.toolsHint])).toEqual([
      [CODER.key, 'Qwen3 Coder', true],
      [KALI.key, 'Huihui Ai Qwen3', false],
      [SMALL.key, 'Llama 3.2', true],
      [BIG.key, 'GPT OSS', true]
    ])
    await vi.waitFor(() => expect(fits.size).toBe(4))
    expect(fits.get(CODER.key)).toEqual({ fit: 'slow', contextTokens: 32_768 })
    expect(fits.get(KALI.key)).toEqual({ fit: 'good', contextTokens: 16_384 })
    expect(fits.get(BIG.key)).toEqual({ fit: 'none', contextTokens: null })
    expect(most).toBe(2)
  })

  it('si el servidor no arranca, lista vacía y el motivo por onProgress', async () => {
    const lm = fakeAdapter({ installed: false, running: false })
    const { events, onProgress } = progress()
    expect(await runtime([lm]).models('lmstudio', () => undefined, onProgress)).toEqual([])
    expect(events).toEqual([
      { phase: 'error', message: 'LM Studio no está instalado en este equipo.' }
    ])
  })
})

describe('servers y sondeo', () => {
  it('estado con el cerebro propio cargado y los ajenos por nombre', async () => {
    const lm = fakeAdapter({
      loaded: [own(CODER.key, 32_768, CODER.bytes), foreign(SMALL, 4096)]
    })
    const ollama = fakeAdapter({ id: 'ollama', kind: 'ollama', installed: false, running: false })
    const [lmInfo, ollamaInfo] = await runtime([lm, ollama]).servers()
    expect(lmInfo).toEqual({
      id: 'lmstudio',
      kind: 'lmstudio',
      label: 'LM Studio',
      installed: true,
      running: true,
      outdated: false,
      loaded: { brainId: brain(CODER).id, model: CODER.key, contextTokens: 32_768 },
      foreign: ['Llama 3.2 3B']
    })
    expect(ollamaInfo).toMatchObject({ installed: false, running: false, loaded: null })
  })

  it('sondea cada 30 s solo con el foco y solo los servidores con cerebros', async () => {
    const lm = fakeAdapter()
    const ollama = fakeAdapter({ id: 'ollama', kind: 'ollama' })
    let tick: () => void = () => undefined
    const cancel = vi.fn()
    let focused = true
    const onServers = vi.fn()
    const rt = runtime([lm, ollama], {
      focused: () => focused,
      onServers,
      schedule: (fn, ms) => {
        expect(ms).toBe(30_000)
        tick = fn
        return cancel
      }
    })
    rt.start()
    await flush()
    expect(lm.calls.filter((c) => c === 'detect')).toHaveLength(1)
    expect(ollama.calls).toEqual([])
    expect(onServers).toHaveBeenCalledTimes(1)

    focused = false
    tick()
    await flush()
    expect(lm.calls.filter((c) => c === 'detect')).toHaveLength(1)

    focused = true
    tick()
    await flush()
    expect(lm.calls.filter((c) => c === 'detect')).toHaveLength(2)
    // Sin cambios, no se vuelve a avisar.
    expect(onServers).toHaveBeenCalledTimes(1)

    lm.state.running = false
    tick()
    await flush()
    expect(onServers).toHaveBeenCalledTimes(2)
    expect(onServers.mock.lastCall?.[0][0]).toMatchObject({ id: 'lmstudio', running: false })
  })

  it('dispose deja de sondear y no libera nada', async () => {
    const lm = fakeAdapter({ loaded: [own(CODER.key, 32_768)] })
    const cancel = vi.fn()
    const rt = runtime([lm], { schedule: () => cancel })
    rt.start()
    await flush()
    rt.dispose()
    expect(cancel).toHaveBeenCalled()
    expect(lm.calls.some((c) => c.startsWith('unload'))).toBe(false)
    expect(lm.state.loaded).toHaveLength(1)
  })

  it('unloadOwned libera solo lo propio, salvo la excepción', async () => {
    const lm = fakeAdapter({
      loaded: [own(CODER.key, 32_768), own(KALI.key, 16_384), foreign(SMALL, 4096)]
    })
    const rt = runtime([lm])
    await rt.unloadOwned(KALI.key)
    expect(lm.state.loaded.map((m) => m.key)).toEqual([KALI.key, SMALL.key])
    await rt.unloadOwned()
    expect(lm.state.loaded.map((m) => m.key)).toEqual([SMALL.key])
    expect(rt.idleSeconds()).toBe(600)
  })
})

describe('Paula desactivada', () => {
  it('no sondea, no enciende ni carga; al activarla vuelve a hablar con el servidor', async () => {
    const lm = fakeAdapter({ running: false })
    let tick: () => void = () => undefined
    let on = false
    const rt = runtime([lm], {
      enabled: () => on,
      schedule: (fn) => {
        tick = fn
        return () => undefined
      }
    })
    rt.start()
    tick()
    await flush()
    expect(await rt.servers(true)).toEqual([])
    expect(await rt.ensureServer('lmstudio')).toEqual({
      ok: false,
      error: 'Paula está desactivada.'
    })
    const { events, onProgress } = progress()
    expect(await rt.prepare(brain(CODER), { onProgress })).toEqual({
      ok: false,
      error: 'Paula está desactivada.'
    })
    expect(events.at(-1)).toEqual({ phase: 'error', message: 'Paula está desactivada.' })
    expect(await rt.models('lmstudio', () => undefined)).toEqual([])
    expect(lm.calls).toEqual([])

    on = true
    const [info] = await rt.servers(true)
    expect(info).toMatchObject({ id: 'lmstudio', running: false })
    expect(lm.calls).toContain('detect')
    expect(lm.state.running).toBe(false)
  })
})

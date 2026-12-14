import { describe, expect, it, vi } from 'vitest'
import type { Endpoint } from '../../../src/main/services/local-ai/openai-client'
import {
  createServerStatus,
  type ServerStatus
} from '../../../src/main/services/local-ai/server-status'
import { startFakeServer, json } from './fake-server'

interface Harness {
  state: { endpoint: Endpoint | null; up: boolean; focused: boolean }
  status: ServerStatus
  changes: string[]
  probe: ReturnType<typeof vi.fn>
  cancel: ReturnType<typeof vi.fn>
  tick: () => void
}

function harness(initial: Harness['state']): Harness {
  const state = { ...initial }
  let tick: (() => void) | null = null
  const cancel = vi.fn()
  const changes: string[] = []
  const probe = vi.fn(async () => state.up)
  const status = createServerStatus({
    target: () => state.endpoint,
    focused: () => state.focused,
    onChange: (s) => changes.push(s),
    probe,
    schedule: (fn, ms) => {
      expect(ms).toBe(30_000)
      tick = fn
      return cancel
    }
  })
  return { state, status, changes, probe, cancel, tick: () => tick?.() }
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

describe('createServerStatus', () => {
  it('sin perfil: unconfigured y no sondea', async () => {
    const h = harness({ endpoint: null, up: true, focused: true })
    h.status.start()
    await flush()
    expect(h.status.current()).toBe('unconfigured')
    expect(h.probe).not.toHaveBeenCalled()
    expect(h.changes).toEqual([])
  })

  it('sondea al empezar y en cada tic solo con el foco; avisa solo de los cambios', async () => {
    const h = harness({ endpoint: { baseUrl: 'http://localhost:1234' }, up: true, focused: true })
    h.status.start()
    await flush()
    expect(h.changes).toEqual(['online'])

    h.tick()
    await flush()
    expect(h.probe).toHaveBeenCalledTimes(2)
    expect(h.changes).toEqual(['online'])

    h.state.up = false
    h.state.focused = false
    h.tick()
    await flush()
    expect(h.probe).toHaveBeenCalledTimes(2)

    // Al recuperar el foco o tras un error, quien lo usa pide refrescar.
    expect(await h.status.refresh()).toBe('offline')
    expect(h.changes).toEqual(['online', 'offline'])

    h.status.stop()
    expect(h.cancel).toHaveBeenCalled()
  })

  it('al guardar el perfil gana la última comprobación', async () => {
    let release: (up: boolean) => void = () => undefined
    const changes: string[] = []
    let endpoint: Endpoint | null = { baseUrl: 'http://viejo' }
    const status = createServerStatus({
      target: () => endpoint,
      focused: () => true,
      onChange: (s) => changes.push(s),
      probe: (e) =>
        e.baseUrl === 'http://viejo'
          ? new Promise<boolean>((resolve) => (release = resolve))
          : Promise.resolve(true),
      schedule: () => () => undefined
    })
    const slow = status.refresh()
    endpoint = { baseUrl: 'http://nuevo' }
    await status.refresh()
    release(false)
    await slow
    expect(status.current()).toBe('online')
    expect(changes).toEqual(['online'])
  })

  it('con el sondeo por defecto, contra un servidor de verdad', async () => {
    const server = await startFakeServer((_req, res) => json(res, 200, { data: [] }))
    const status = createServerStatus({
      target: () => ({ baseUrl: server.baseUrl }),
      focused: () => true,
      onChange: () => undefined,
      schedule: () => () => undefined
    })
    expect(await status.refresh()).toBe('online')
    await server.close()
    expect(await status.refresh()).toBe('offline')
  })
})

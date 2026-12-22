import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { Api } from '../../src/shared/ipc-contract'
import type { UpdateStatus } from '../../src/shared/update'
import { useUpdateStore } from '../../src/renderer/src/stores/update'

// El store usa `window.api` (preload); aquí se sustituye por un doble.
declare global {
  interface Window {
    api: Api
  }
}

let push: (s: UpdateStatus) => void
const api = {
  onStatus: vi.fn((cb: (s: UpdateStatus) => void) => {
    push = cb
    return () => {}
  }),
  status: vi.fn(async () => ({ ok: true, data: { state: 'idle' } as UpdateStatus })),
  check: vi.fn(async () => ({ ok: true })),
  install: vi.fn(async () => ({ ok: true })),
  skip: vi.fn(async () => ({ ok: true }))
}

async function setup(): Promise<ReturnType<typeof useUpdateStore>> {
  setActivePinia(createPinia())
  ;(globalThis as { window?: unknown }).window = { api: { update: api } }
  const store = useUpdateStore()
  await store.init()
  return store
}

const downloading = (version: string, extra: object = {}): UpdateStatus => ({
  state: 'downloading',
  version,
  percent: 10,
  ...extra
})

describe('store update: ventana «Hay una versión nueva»', () => {
  beforeEach(() => vi.clearAllMocks())

  it('se abre una vez al detectar una versión y no con un error', async () => {
    const store = await setup()
    push({ state: 'error', message: 'x' })
    expect(store.dialogOpen).toBe(false)
    push(downloading('2.0.0'))
    expect(store.dialogOpen).toBe(true)
    expect(store.dialogVersion).toBe('2.0.0')
  })

  it('«Más tarde» no la repite hasta buscar a mano; la búsqueda al entrar en Ajustes tampoco', async () => {
    const store = await setup()
    push(downloading('2.0.0'))
    store.later()
    push({ state: 'ready', version: '2.0.0' })
    expect(store.dialogOpen).toBe(false)
    store.check(false)
    expect(store.dialogOpen).toBe(false)
    store.check()
    expect(store.dialogOpen).toBe(true)
  })

  it('no se abre con la versión omitida, sí con una posterior', async () => {
    const store = await setup()
    push(downloading('2.0.0', { skipped: true }))
    expect(store.dialogOpen).toBe(false)
    push(downloading('2.1.0'))
    expect(store.dialogOpen).toBe(true)
  })

  it('«Omitir» la cierra y lo guarda en el main', async () => {
    const store = await setup()
    push(downloading('2.0.0'))
    store.skip('2.0.0')
    expect(store.dialogOpen).toBe(false)
    expect(api.skip).toHaveBeenCalledWith('2.0.0')
    push(downloading('2.0.0'))
    expect(store.dialogOpen).toBe(false)
  })

  it('«Actualizar ahora» durante la descarga instala al quedar lista', async () => {
    const store = await setup()
    push(downloading('2.0.0'))
    store.installNow()
    expect(store.installPending).toBe(true)
    expect(api.install).not.toHaveBeenCalled()
    push({ state: 'ready', version: '2.0.0' })
    expect(api.install).toHaveBeenCalledOnce()
    expect(store.installPending).toBe(false)
  })

  it('si la descarga falla, la ventana sigue abierta y no instala', async () => {
    const store = await setup()
    push(downloading('2.0.0'))
    store.installNow()
    push({ state: 'error', message: 'sin red' })
    expect(store.dialogOpen).toBe(true)
    expect(store.installPending).toBe(false)
    expect(store.dialogVersion).toBe('2.0.0')
  })
})

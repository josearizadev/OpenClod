import { describe, expect, it } from 'vitest'
import {
  nextSelection,
  parseKey,
  rangeBetween,
  visibleOrder,
  type RowKey
} from '../../src/renderer/src/lib/list-order'
import type { ListContent, StatusContent } from '../../src/renderer/src/lib/sessions-groups'
import type { SessionListItem } from '../../src/shared/projects'
import type { SessionFolder } from '../../src/shared/types'

const usage = { input: 0, output: 0, cacheCreation: 0, cacheRead: 0 }
const item = (sessionId: string): SessionListItem => ({
  sessionId,
  title: sessionId,
  updatedAt: '2026-10-14T00:00:00.000Z',
  usage,
  chainLength: 1,
  favorite: false,
  hidden: false
})
const folder = (id: string, collapsed = false): SessionFolder => ({
  id,
  projectId: '6f1c2b4e-8d3a-4f5b-9c7e-1a2b3c4d5e6f',
  name: id,
  context: '',
  createdAt: '2026-10-01T00:00:00.000Z',
  ...(collapsed ? { collapsed: true } : {})
})

const content = (aCollapsed = false): ListContent => ({
  favorites: {
    folders: [{ folder: folder('fa'), items: [item('fa1')], activity: '' }],
    sessions: [item('f1')]
  },
  folders: [
    { folder: folder('a', aCollapsed), items: [item('a1'), item('a2')], activity: '' },
    { folder: folder('b'), items: [], activity: '' }
  ],
  sessions: [item('r1'), item('r2')]
})

const open = { favorites: false, folders: false, sessions: false }

describe('visibleOrder', () => {
  it('favoritas (carpetas y sesiones), carpetas con sus sesiones y sesiones', () => {
    expect(visibleOrder(content(), open)).toEqual([
      'f:fa',
      's:fa1',
      's:f1',
      'f:a',
      's:a1',
      's:a2',
      'f:b',
      's:r1',
      's:r2'
    ])
  })

  it('una carpeta plegada solo aporta su cabecera; una sección plegada, nada', () => {
    expect(
      visibleOrder(content(true), { favorites: true, folders: false, sessions: true })
    ).toEqual(['f:a', 'f:b'])
    expect(visibleOrder(content(), { favorites: false, folders: true, sessions: true })).toEqual([
      'f:fa',
      's:fa1',
      's:f1'
    ])
  })
})

describe('rangeBetween', () => {
  const order: RowKey[] = ['f:a', 's:a1', 's:a2', 'f:b', 's:r1']
  it('en los dos sentidos, ambos extremos incluidos', () => {
    expect(rangeBetween(order, 's:a1', 'f:b')).toEqual(['s:a1', 's:a2', 'f:b'])
    expect(rangeBetween(order, 's:r1', 's:a2')).toEqual(['s:a2', 'f:b', 's:r1'])
  })
  it('sin ancla visible, solo la fila pulsada', () => {
    expect(rangeBetween(order, null, 's:a2')).toEqual(['s:a2'])
    expect(rangeBetween(order, 's:zz', 's:a2')).toEqual(['s:a2'])
  })
})

describe('nextSelection', () => {
  const order: RowKey[] = ['f:a', 's:a1', 's:a2', 'f:b', 's:r1']
  const none = { ctrl: false, shift: false }
  const ctrl = { ctrl: true, shift: false }
  const shift = { ctrl: false, shift: true }

  it('clic sin teclas: vacía, deja ancla y no se gasta el clic', () => {
    expect(nextSelection({ keys: ['f:a'], anchor: 'f:a' }, 's:r1', none, order)).toEqual({
      keys: [],
      anchor: 's:r1',
      handled: false
    })
  })

  it('Ctrl añade y quita', () => {
    const one = nextSelection({ keys: [], anchor: null }, 'f:a', ctrl, order)
    expect(one).toEqual({ keys: ['f:a'], anchor: 'f:a', handled: true })
    const two = nextSelection(one, 's:r1', ctrl, order)
    expect(two.keys).toEqual(['f:a', 's:r1'])
    expect(nextSelection(two, 'f:a', ctrl, order).keys).toEqual(['s:r1'])
  })

  it('Mayús sustituye por el rango desde el ancla, que se conserva', () => {
    const state = { keys: ['s:r1'] as RowKey[], anchor: 's:a1' as RowKey }
    expect(nextSelection(state, 'f:b', shift, order)).toEqual({
      keys: ['s:a1', 's:a2', 'f:b'],
      anchor: 's:a1',
      handled: true
    })
  })

  it('Ctrl+Mayús añade el rango', () => {
    const state = { keys: ['s:r1'] as RowKey[], anchor: 'f:a' as RowKey }
    expect(nextSelection(state, 's:a1', { ctrl: true, shift: true }, order).keys).toEqual([
      's:r1',
      'f:a',
      's:a1'
    ])
  })

  it('Mayús sin ancla usa la de reserva (la sesión abierta) o solo la fila', () => {
    const empty = { keys: [] as RowKey[], anchor: null }
    expect(nextSelection(empty, 'f:b', shift, order, 's:a2').keys).toEqual(['s:a2', 'f:b'])
    expect(nextSelection(empty, 'f:b', shift, order)).toEqual({
      keys: ['f:b'],
      anchor: 'f:b',
      handled: true
    })
  })
})

describe('parseKey', () => {
  it('tipo e id', () => {
    expect(parseKey('f:abc')).toEqual({ kind: 'folder', id: 'abc' })
    expect(parseKey('s:x:y')).toEqual({ kind: 'session', id: 'x:y' })
  })
})

describe('visibleOrder con estados', () => {
  const grouped: StatusContent = {
    favorites: { folders: [], sessions: [item('f1')] },
    groups: [
      {
        statusId: 'dev',
        folders: [{ folder: folder('a'), items: [item('a1')], activity: '' }],
        sessions: [item('d1')]
      },
      { statusId: 'test', folders: [], sessions: [item('t1')] },
      {
        statusId: null,
        folders: [{ folder: folder('b', true), items: [item('b1')], activity: '' }],
        sessions: [item('n1')]
      }
    ]
  }

  it('recorre las secciones de estado en orden, tras «Favoritas»', () => {
    expect(visibleOrder(grouped, open)).toEqual([
      's:f1',
      'f:a',
      's:a1',
      's:d1',
      's:t1',
      'f:b',
      's:n1'
    ])
  })

  it('una sección de estado plegada no aporta filas; «Carpetas» y «Sesiones» no cuentan', () => {
    expect(
      visibleOrder(grouped, {
        favorites: true,
        folders: true,
        sessions: true,
        status: (id) => id === 'dev' || id === null
      })
    ).toEqual(['s:t1'])
  })
})

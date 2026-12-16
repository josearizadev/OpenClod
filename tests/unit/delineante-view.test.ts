import { describe, expect, it } from 'vitest'
import type { DelineanteStatus, JobStatus, JobSummary } from '../../src/shared/local-ai'
import {
  extractMentions,
  groupJobs,
  jobDuration,
  moveBefore,
  parseLocal,
  phaseLabel,
  pillView,
  stepLabel,
  undecidedFiles
} from '../../src/renderer/src/lib/delineante'

function job(id: string, status: JobStatus, createdAt = '2026-12-14T10:00:00.000Z'): JobSummary {
  return {
    id,
    projectId: 'p',
    sessionId: null,
    brainId: 'b',
    brainLabel: 'Coder',
    model: 'm',
    template: null,
    request: id,
    mentions: [],
    attachments: [],
    title: id,
    status,
    createdAt,
    files: [],
    usage: null,
    rounds: 0,
    checks: []
  }
}

function status(patch: Partial<DelineanteStatus> = {}): DelineanteStatus {
  return { state: 'idle', queued: 0, review: 0, running: null, queue: [], ...patch }
}

describe('pillView', () => {
  it('los estados de Paula', () => {
    expect(pillView(status({ state: 'unconfigured' }))).toMatchObject({
      text: 'Paula sin cerebro',
      muted: true,
      dot: null
    })
    expect(pillView(status({ state: 'unavailable' }))).toMatchObject({
      text: 'Sin servidor',
      dot: 'offline'
    })
    expect(pillView(status())).toMatchObject({ text: 'Paula · Lista', dot: null, badge: null })
    expect(pillView(status({ state: 'starting', label: 'LM Studio' }))).toMatchObject({
      text: 'Encendiendo LM Studio…',
      dot: 'working'
    })
    expect(pillView(status({ state: 'loading', label: 'Coder' })).text).toBe('Cargando Coder…')
    expect(pillView(status({ state: 'working', queued: 2 }))).toMatchObject({
      text: 'Paula trabajando · 2 en cola',
      dot: 'working'
    })
    expect(pillView(status({ state: 'working' })).text).toBe('Paula trabajando')
    expect(pillView(status({ state: 'review', review: 3 }))).toMatchObject({
      text: '3 por revisar',
      badge: 3
    })
  })

  it('trabajando con encargos por revisar lleva la insignia', () => {
    const view = pillView(status({ state: 'working', review: 1 }))
    expect(view.badge).toBe(1)
    expect(view.aria).toContain('1 por revisar')
  })
})

describe('textos de los pasos', () => {
  it('fase y ronda', () => {
    expect(phaseLabel({ phase: 'working', round: { kind: 'initial', n: 0, retries: 2 } })).toBe(
      'Trabajando'
    )
    expect(phaseLabel({ phase: 'checking', round: { kind: 'retry', n: 1, retries: 2 } })).toBe(
      'Comprobando · reintento 1/2'
    )
    expect(phaseLabel({ phase: 'working', round: { kind: 'correction', n: 1, retries: 2 } })).toBe(
      'Trabajando · corrección 1'
    )
  })

  it('encender y cargar, con el servidor o el cerebro', () => {
    const round = { kind: 'initial', n: 0, retries: 2 } as const
    expect(phaseLabel({ phase: 'starting', round }, 'LM Studio')).toBe('Encendiendo LM Studio…')
    expect(phaseLabel({ phase: 'loading', round }, 'Coder')).toBe('Cargando Coder…')
    expect(phaseLabel({ phase: 'blocked', round })).toBe('Preparando')
  })

  it('último paso', () => {
    const at = '2026-12-14T10:00:00.000Z'
    expect(stepLabel({ at, tool: 'edit_file', target: 'src/x.ts', ok: true })).toBe(
      'Editando src/x.ts'
    )
    expect(stepLabel({ at, tool: 'list_files', ok: true })).toBe('Listando archivos')
    expect(stepLabel({ at, tool: 'error', ok: false, note: 'JSON roto' })).toBe('Error: JSON roto')
  })

  it('duración: hasta el final o hasta ahora', () => {
    const start = '2026-12-14T10:00:00.000Z'
    expect(jobDuration({}, 0)).toBeNull()
    expect(jobDuration({ startedAt: start, endedAt: '2026-12-14T10:01:05.000Z' }, 0)).toBe(
      '1 min 5 s'
    )
    expect(jobDuration({ startedAt: start }, Date.parse(start) + 42_000)).toBe('42 s')
  })
})

describe('groupJobs', () => {
  const jobs = [
    job('r1', 'review', '2026-12-14T10:05:00.000Z'),
    job('q2', 'queued', '2026-12-14T10:04:00.000Z'),
    job('q1', 'queued', '2026-12-14T10:03:00.000Z'),
    job('w', 'working', '2026-12-14T10:02:00.000Z'),
    job('a', 'accepted', '2026-12-14T10:01:00.000Z'),
    job('f', 'failed', '2026-12-14T10:00:00.000Z')
  ]

  it('separa en curso, cola en su orden, por revisar e historial', () => {
    const groups = groupJobs(jobs, status({ running: 'w', queue: ['q2', 'q1'] }))
    expect(groups.running?.id).toBe('w')
    expect(groups.queue.map((j) => j.id)).toEqual(['q2', 'q1'])
    expect(groups.review.map((j) => j.id)).toEqual(['r1'])
    expect(groups.history.map((j) => j.id)).toEqual(['a', 'f'])
  })

  it('sin orden del main, la cola va por fecha', () => {
    expect(groupJobs(jobs, null).queue.map((j) => j.id)).toEqual(['q1', 'q2'])
  })

  it('filtra el historial por estado', () => {
    expect(groupJobs(jobs, null, 'failed').history.map((j) => j.id)).toEqual(['f'])
    expect(groupJobs(jobs, null, 'accepted').history.map((j) => j.id)).toEqual(['a'])
  })
})

describe('moveBefore', () => {
  it('mueve delante de otro o al final', () => {
    expect(moveBefore(['a', 'b', 'c'], 'c', 'a')).toEqual(['c', 'a', 'b'])
    expect(moveBefore(['a', 'b', 'c'], 'a', null)).toEqual(['b', 'c', 'a'])
    expect(moveBefore(['a', 'b', 'c'], 'b', 'b')).toEqual(['a', 'b', 'c'])
  })
})

it('undecidedFiles: solo los que no tienen decisión', () => {
  const files = [
    { path: 'a', change: 'created' as const, snapshot: 'absent', afterHash: 'x' },
    {
      path: 'b',
      change: 'modified' as const,
      snapshot: 'h',
      afterHash: 'y',
      decision: 'accepted' as const
    }
  ]
  expect(undecidedFiles({ files })).toEqual(['a'])
})

describe('parseLocal', () => {
  const templates = ['crud', 'tests', 'mi-plantilla']

  it('reconoce @local con y sin plantilla', () => {
    expect(parseLocal('@local crud crea Producto.ts', templates)).toEqual({
      template: 'crud',
      request: 'crea Producto.ts'
    })
    expect(parseLocal('@local mi-plantilla\nhaz esto', templates)).toEqual({
      template: 'mi-plantilla',
      request: 'haz esto'
    })
    expect(parseLocal('@local crea Producto.ts', templates)).toEqual({
      template: null,
      request: 'crea Producto.ts'
    })
    expect(parseLocal('@local', templates)).toEqual({ template: null, request: '' })
    expect(parseLocal('@local crud', templates)).toEqual({ template: 'crud', request: '' })
  })

  it('solo si @local va al principio y es la palabra entera', () => {
    expect(parseLocal(' @local crud x', templates)).toBeNull()
    expect(parseLocal('hola @local crud x', templates)).toBeNull()
    expect(parseLocal('@localhost x', templates)).toBeNull()
    expect(parseLocal('@local/x.ts', templates)).toEqual({ template: null, request: '/x.ts' })
  })

  it('en el compositor de encargos todo el texto es encargo', () => {
    expect(parseLocal('tests para @src/a.ts', templates, true)).toEqual({
      template: 'tests',
      request: 'para @src/a.ts'
    })
    expect(parseLocal('arregla esto', templates, true)).toEqual({
      template: null,
      request: 'arregla esto'
    })
    expect(parseLocal('@local crud x', templates, true)).toEqual({ template: 'crud', request: 'x' })
  })
})

describe('extractMentions', () => {
  it('saca las rutas relativas como las escribe el compositor', () => {
    expect(
      extractMentions(
        '@local crud crea @src/Producto.ts como @src/Cliente.ts y @"docs/con espacio.md" en @src/'
      )
    ).toEqual(['src/Producto.ts', 'src/Cliente.ts', 'docs/con espacio.md', 'src'])
  })

  it('sin repetir, sin rutas raras ni correos', () => {
    expect(
      extractMentions('@a.ts @a.ts @../fuera.ts @C:/abs.ts @/etc/passwd yo@correo.es')
    ).toEqual(['a.ts'])
    expect(extractMentions('@a @b @c', 2)).toEqual(['a', 'b'])
  })
})

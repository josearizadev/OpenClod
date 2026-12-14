import { describe, expect, it } from 'vitest'
import type { DelineanteStatus, JobStatus, JobSummary } from '../../src/shared/local-ai'
import {
  groupJobs,
  jobDuration,
  moveBefore,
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
    agentId: 'a',
    connectionId: 'c',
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
  it('los cinco estados', () => {
    expect(pillView(status({ state: 'unconfigured' }), 'Delineante')).toMatchObject({
      text: 'Delineante',
      muted: true,
      dot: null
    })
    expect(pillView(status({ state: 'offline' }), 'D')).toMatchObject({
      text: 'Sin servidor',
      dot: 'offline'
    })
    expect(pillView(status(), 'D')).toMatchObject({ text: null, dot: null, badge: null })
    expect(pillView(status({ state: 'working', queued: 2 }), 'D')).toMatchObject({
      text: 'Trabajando · 2 en cola',
      dot: 'working'
    })
    expect(pillView(status({ state: 'working' }), 'D').text).toBe('Trabajando')
    expect(pillView(status({ state: 'review', review: 3 }), 'D')).toMatchObject({
      text: '3 por revisar',
      badge: 3
    })
  })

  it('trabajando con encargos por revisar lleva la insignia', () => {
    const view = pillView(status({ state: 'working', review: 1 }), 'D')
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

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { Job, JobStatus } from '../../../src/shared/local-ai'
import { createJobStore, toSummary } from '../../../src/main/services/local-ai/job-store'

const PROJECT = '6f1c2b4e-8d3a-4f5b-9c7e-1a2b3c4d5e6f'

let dir: string
let warn: Mock<(scope: string, message: string) => void>

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'oc-jobs-'))
  warn = vi.fn<(scope: string, message: string) => void>()
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

let clock = Date.parse('2026-12-01T10:00:00Z')

function job(status: JobStatus, patch: Partial<Job> = {}): Job {
  clock += 1000
  return {
    id: randomUUID(),
    projectId: PROJECT,
    sessionId: null,
    brainId: randomUUID(),
    brainLabel: 'Coder · Código',
    model: 'qwen',
    template: null,
    request: 'Haz algo',
    mentions: [],
    attachments: [],
    title: 'Haz algo',
    status,
    createdAt: new Date(clock).toISOString(),
    rounds: [
      {
        kind: 'initial',
        steps: [{ at: new Date(clock).toISOString(), tool: 'message', ok: true }],
        checks: [
          {
            checkId: randomUUID(),
            name: 'typecheck',
            ok: true,
            durationMs: 10,
            newErrors: 0,
            preexisting: 1,
            output: 'salida'
          }
        ]
      }
    ],
    files: [],
    summary: 'Resumen',
    usage: null,
    ...patch
  }
}

const file = { path: 'src/a.ts', change: 'created', snapshot: 'absent', afterHash: 'x' } as const

describe('job-store', () => {
  it('guarda, lee y lista del más reciente al más antiguo, con filtros', async () => {
    const store = createJobStore({ dir, log: { warn } })
    const a = job('accepted', { sessionId: 's1' })
    const b = job('review')
    await store.create(a)
    await store.create(b)
    expect(await store.get(PROJECT, a.id)).toEqual(a)
    expect((await store.list(PROJECT)).map((s) => s.id)).toEqual([b.id, a.id])
    expect((await store.list(PROJECT, { status: ['review'] })).map((s) => s.id)).toEqual([b.id])
    expect((await store.list(PROJECT, { sessionId: 's1' })).map((s) => s.id)).toEqual([a.id])
    expect(await store.list(PROJECT, { limit: 1 })).toHaveLength(1)

    b.status = 'accepted'
    await store.update(b)
    // Otra instancia lee el índice del disco.
    const again = createJobStore({ dir, log: { warn } })
    expect((await again.list(PROJECT, { status: ['accepted'] })).length).toBe(2)
  })

  it('el resumen no lleva pasos, resumen ni salidas', () => {
    const summary = toSummary(job('review'))
    expect(summary.rounds).toBe(1)
    expect(summary).not.toHaveProperty('summary')
    expect(summary.checks[0]).not.toHaveProperty('output')
    expect(summary.checks[0]!.preexisting).toBe(1)
  })

  it('poda los cerrados más viejos sin tocar los activos ni los de revisión', async () => {
    const store = createJobStore({ dir, log: { warn }, keep: 3 })
    const review = job('review')
    const queued = job('queued')
    await store.create(review)
    await store.create(queued)
    const closed: Job[] = []
    for (let i = 0; i < 5; i++) {
      const j = job(i % 2 ? 'rejected' : 'failed')
      closed.push(j)
      await store.create(j)
    }
    const ids = (await store.list(PROJECT)).map((s) => s.id)
    expect(ids).toHaveLength(5)
    expect(ids).toContain(review.id)
    expect(ids).toContain(queued.id)
    expect(ids).toEqual(expect.arrayContaining(closed.slice(2).map((j) => j.id)))
    // Los dos más viejos ya no están en disco.
    expect(existsSync(store.dirOf(PROJECT, closed[0]!.id))).toBe(false)
    expect(existsSync(store.dirOf(PROJECT, closed[1]!.id))).toBe(false)
    expect(existsSync(store.dirOf(PROJECT, review.id))).toBe(true)
  })

  it('al arrancar, los activos pasan a interrumpidos: a revisión si tienen archivos', async () => {
    const store = createJobStore({ dir, log: { warn } })
    const withFiles = job('working', { files: [{ ...file }] })
    const empty = job('queued')
    const done = job('accepted')
    for (const j of [withFiles, empty, done]) await store.create(j)

    const fresh = createJobStore({ dir, log: { warn } })
    const changed = await fresh.recover(new Date('2026-12-02T00:00:00Z'))
    expect(changed.map((j) => j.id).sort()).toEqual([withFiles.id, empty.id].sort())
    const a = await fresh.get(PROJECT, withFiles.id)
    expect(a?.status).toBe('review')
    expect(a?.outcome).toEqual({ reason: 'interrupted' })
    expect(a?.endedAt).toBe('2026-12-02T00:00:00.000Z')
    expect((await fresh.get(PROJECT, empty.id))?.status).toBe('interrupted')
    expect((await fresh.get(PROJECT, done.id))?.status).toBe('accepted')
    const listed = await fresh.list(PROJECT, { status: ['review'] })
    expect(listed.map((s) => s.id)).toEqual([withFiles.id])
  })

  it('ignora un job.json corrupto con un aviso y rehace el índice si falta', async () => {
    const store = createJobStore({ dir, log: { warn } })
    const good = job('review')
    await store.create(good)
    const badId = randomUUID()
    mkdirSync(join(dir, PROJECT, badId), { recursive: true })
    writeFileSync(join(dir, PROJECT, badId, 'job.json'), '{ esto no es json')
    rmSync(join(dir, PROJECT, 'index.json'))

    const fresh = createJobStore({ dir, log: { warn } })
    expect((await fresh.list(PROJECT)).map((s) => s.id)).toEqual([good.id])
    expect(await fresh.get(PROJECT, badId)).toBeNull()
    expect(warn).toHaveBeenCalledWith('delineante', expect.stringContaining('job.json no válido'))
    expect(existsSync(join(dir, PROJECT, 'index.json'))).toBe(true)
  })

  it('un índice que no es válido se rehace desde los job.json', async () => {
    const store = createJobStore({ dir, log: { warn } })
    const good = job('accepted')
    await store.create(good)
    writeFileSync(join(dir, PROJECT, 'index.json'), '{"no": "es una lista"}')
    const fresh = createJobStore({ dir, log: { warn } })
    expect((await fresh.list(PROJECT)).map((s) => s.id)).toEqual([good.id])
  })

  it('un encargo de antes de los cerebros muestra el cerebro de su perfil o el modelo', async () => {
    const converted = randomUUID()
    const store = createJobStore({ dir, log: { warn } })
    const old = (connectionId: string): Job => {
      const legacy: Partial<Job> = { ...job('accepted', { connectionId }), agentId: randomUUID() }
      delete legacy.brainId
      delete legacy.brainLabel
      return legacy as Job
    }
    const kept = old(converted)
    const gone = old(randomUUID())
    await store.create(kept)
    await store.create(gone)

    const fresh = createJobStore({
      dir,
      log: { warn },
      brainLabel: (id) => (id === converted ? 'Coder · Código' : null)
    })
    expect(await fresh.get(PROJECT, kept.id)).toMatchObject({
      brainId: converted,
      brainLabel: 'Coder · Código'
    })
    expect((await fresh.get(PROJECT, gone.id))?.brainLabel).toBe('qwen')
    const listed = await fresh.list(PROJECT)
    expect(listed.find((s) => s.id === kept.id)?.brainLabel).toBe('Coder · Código')
    expect(listed.find((s) => s.id === gone.id)?.brainLabel).toBe('qwen')
  })

  it('archivos auxiliares del encargo', async () => {
    const store = createJobStore({ dir, log: { warn } })
    const j = job('review')
    await store.create(j)
    expect(await store.readExtra(PROJECT, j.id, 'conversation')).toBeNull()
    await store.writeExtra(PROJECT, j.id, 'conversation', [{ role: 'user', content: 'hola' }])
    expect(await store.readExtra(PROJECT, j.id, 'conversation')).toEqual([
      { role: 'user', content: 'hola' }
    ])
    await store.removeExtra(PROJECT, j.id, 'conversation')
    expect(await store.readExtra(PROJECT, j.id, 'conversation')).toBeNull()
  })
})

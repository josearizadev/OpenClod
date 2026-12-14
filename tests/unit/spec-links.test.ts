import { describe, expect, it } from 'vitest'
import {
  linkChats,
  normalizeTitle,
  progressOf,
  taskFor,
  type LinkableSession
} from '../../src/renderer/src/lib/spec-links'
import type { SpecTask } from '../../src/shared/spec'

const task = (n: string, title: string, done = false): SpecTask => ({
  n,
  title,
  done,
  block: -1,
  line: 1
})

const plan: SpecTask[] = [
  task('1', 'Tipos y esquemas', true),
  task('2', 'Lector de la spec'),
  task('3', 'Servicio y vigilancia')
]

const chat = (
  sessionId: string,
  sdd: LinkableSession['sdd'],
  updatedAt = '2026-12-14T10:00:00Z'
): LinkableSession => ({ sessionId, sdd, updatedAt })

describe('normalizeTitle', () => {
  it('ignora mayúsculas, acentos, negritas, espacios y la puntuación final', () => {
    expect(normalizeTitle('  **Lector  de la Spec**. ')).toBe('lector de la spec')
    expect(normalizeTitle('Configuración')).toBe(normalizeTitle('configuracion'))
  })
})

describe('taskFor', () => {
  it('enlaza por número y título', () => {
    expect(taskFor(plan, { n: '2', title: 'Lector de la spec' })?.n).toBe('2')
  })

  it('sigue a la tarea renumerada por su título', () => {
    const renumbered = [
      task('1', 'Tipos y esquemas'),
      task('2', 'Otra'),
      task('3', 'Lector de la spec')
    ]
    expect(taskFor(renumbered, { n: '2', title: 'Lector de la spec' })?.n).toBe('3')
  })

  it('con el título cambiado se queda con el mismo número', () => {
    const renamed = [task('1', 'Tipos'), task('2', 'Lector de specs (v2)')]
    expect(taskFor(renamed, { n: '2', title: 'Lector de la spec' })?.n).toBe('2')
  })

  it('sin número ni título que cuadren no hay tarea', () => {
    expect(taskFor([task('1', 'Tipos')], { n: '2', title: 'Lector de la spec' })).toBeNull()
  })
})

describe('linkChats', () => {
  it('reparte planificación, tareas y quitadas, la más reciente primero', () => {
    const old = chat(
      'a',
      { role: 'task', n: '2', title: 'Lector de la spec' },
      '2026-12-01T00:00:00Z'
    )
    const recent = chat(
      'b',
      { role: 'task', n: '2', title: 'Lector de la spec' },
      '2026-12-10T00:00:00Z'
    )
    const planner = chat('p', { role: 'plan' })
    const gone = chat('g', { role: 'task', n: '9', title: 'Algo que ya no está' })
    const plain = chat('x', undefined)
    const links = linkChats(plan, [old, planner, recent, gone, plain])
    expect(links.plan.map((s) => s.sessionId)).toEqual(['p'])
    expect(links.byTask.get('2')?.map((s) => s.sessionId)).toEqual(['b', 'a'])
    expect(links.orphans.map((s) => s.sessionId)).toEqual(['g'])
    expect(links.byTask.has('1')).toBe(false)
  })

  it('renumerar, quitar y deshacer: el enlace se resuelve cada vez', () => {
    const sessions = [chat('a', { role: 'task', n: '3', title: 'Servicio y vigilancia' })]
    // Se inserta una tarea antes: la 3 pasa a ser la 4.
    const renumbered = [...plan.slice(0, 2), task('3', 'Nueva'), task('4', 'Servicio y vigilancia')]
    expect(linkChats(renumbered, sessions).byTask.get('4')?.[0]?.sessionId).toBe('a')
    // Se quita la tarea: el chat va a «quitadas del plan».
    expect(linkChats(plan.slice(0, 2), sessions).orphans).toHaveLength(1)
    // Se deshace el cambio: vuelve a su tarea.
    expect(linkChats(plan, sessions).byTask.get('3')?.[0]?.sessionId).toBe('a')
  })
})

describe('progressOf', () => {
  it('cuenta las hechas y el total', () => {
    expect(progressOf(plan)).toEqual({ done: 1, total: 3 })
    expect(progressOf([])).toEqual({ done: 0, total: 0 })
  })
})

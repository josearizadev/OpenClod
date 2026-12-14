import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  readSpec,
  stateOf,
  tasksOf,
  titleOf,
  type SpecFiles
} from '../../src/main/services/spec-reader'

const FIXTURES = join(__dirname, '../fixtures/specs')

/** Documentos de una spec de los fixtures; los que no existen quedan sin campo. */
function load(name: string): SpecFiles {
  const files: SpecFiles = {}
  for (const key of ['requirements', 'design', 'tasks'] as const) {
    const path = join(FIXTURES, name, `${key}.md`)
    if (existsSync(path)) files[key] = readFileSync(path, 'utf8')
  }
  return files
}

describe('lector de specs', () => {
  it('spec con bloques, tareas en negrita y viñetas de detalle', () => {
    const view = readSpec('docs/specs/07-exportar-notas', load('07-exportar-notas'))
    expect(view.title).toBe('Exportar notas')
    expect(view.stages).toEqual([
      {
        key: 'requirements',
        state: 'approved',
        label: 'Aprobado (2026-11-27, decisión delegada: se aceptan las propuestas)',
        file: 'docs/specs/07-exportar-notas/requirements.md'
      },
      {
        key: 'design',
        state: 'draft',
        label: 'Borrador — pendiente de aprobación',
        file: 'docs/specs/07-exportar-notas/design.md'
      },
      {
        key: 'tasks',
        state: 'approved',
        label: 'Aprobado (2026-11-27) · 🟣 Implementando',
        file: 'docs/specs/07-exportar-notas/tasks.md'
      },
      { key: 'implementation', state: 'in-progress' }
    ])
    expect(view.blocks).toEqual(['Bloque A — Datos y main', 'Bloque B — Interfaz'])
    expect(view.tasks).toEqual([
      { n: '1', title: 'Modelo y contrato', done: true, block: 0, line: 14 },
      { n: '2', title: 'Servicio `exporter.ts`', done: true, block: 0, line: 20 },
      { n: '3', title: 'Botón «Exportar» (antes 3–4)', done: false, block: 1, line: 27 },
      { n: '4', title: 'Elegir PDF', done: false, block: 1, line: 30 }
    ])
    expect(view.tasksUnreadable).toBe(false)
    expect(view.missing).toBe(false)
  })

  it('formato simple con requisitos entre paréntesis y líneas de continuación', () => {
    const view = readSpec('docs/specs/08-menu-contextual', load('08-menu-contextual'))
    expect(view.title).toBe('Menú contextual: copiar, pegar y citar')
    expect(view.tasks).toHaveLength(7)
    expect(view.tasks.every((t) => t.done && t.block === -1)).toBe(true)
    expect(view.tasks.map((t) => t.title).slice(0, 2)).toEqual([
      '`lib/quotes.ts` + tests',
      'IPC `system:edit` y `system:clipboardHasData` (contrato, preload, main)'
    ])
    expect(view.blocks).toEqual([])
    expect(view.stages.map((s) => s.state)).toEqual(['done', 'pending', 'done', 'done'])
    expect(view.stages[1]).toEqual({ key: 'design', state: 'pending' })
  })

  it('en inglés, con «Status», números compuestos y viñetas con asterisco', () => {
    const view = readSpec('specs/09-offline-mode', load('09-offline-mode'))
    expect(view.title).toBe('Offline mode')
    expect(view.stages.map((s) => s.state)).toEqual(['approved', 'draft', 'done', 'done'])
    expect(view.blocks).toEqual(['Block A — Storage'])
    expect(view.tasks.map((t) => [t.n, t.title])).toEqual([
      ['2.1', 'Local cache'],
      ['2.2', 'Sync queue']
    ])
  })

  it('sin título ni estado ni tareas reconocibles', () => {
    const view = readSpec('docs/specs/10-sin-tareas', load('10-sin-tareas'))
    expect(view.title).toBe('Sin tareas')
    expect(view.stages.map((s) => s.state)).toEqual(['written', 'pending', 'written', 'pending'])
    expect(view.tasks).toEqual([])
    expect(view.tasksUnreadable).toBe(true)
  })

  it('casos raros: antes del primer bloque, repetidas, sangradas, mal escritas', () => {
    const { blocks, tasks } = tasksOf(readFileSync(join(FIXTURES, '11-raros/tasks.md'), 'utf8'))
    expect(blocks).toEqual(['Bloque con tareas'])
    expect(tasks.map((t) => [t.n, t.title, t.done, t.block])).toEqual([
      ['1', 'Antes del primer bloque', false, -1],
      ['2', 'Primera aparición', false, 0],
      ['5', 'Con requisitos al final', false, 0],
      ['6', 'Pegado al número', true, 0]
    ])
  })

  it('carpeta sin documentos y carpeta que falta', () => {
    expect(readSpec('docs/specs/12-vacia', {})).toMatchObject({
      title: 'Vacia',
      tasks: [],
      tasksUnreadable: false,
      missing: false
    })
    expect(readSpec('docs/specs/13-borrada', {}, true).missing).toBe(true)
  })

  it('el título cae al nombre de la carpeta si no hay `#`', () => {
    expect(titleOf('docs/specs/33-modo-sdd', undefined)).toBe('Modo sdd')
    expect(titleOf('docs/specs/notas', '## Solo un subtítulo')).toBe('Notas')
    expect(titleOf('docs/specs/42', undefined)).toBe('42')
  })

  it('clasifica las variantes reales de la línea «Estado»', () => {
    const cases: [string, string][] = [
      ['> **Estado:** ✅ Hecha (2026-10-29) — tareas aprobadas por decisión delegada', 'done'],
      ['> **Estado:** ✅ Implementado (2026-12-03)', 'done'],
      ['> **Estado:** 🟡 Borrador — pendiente de aprobación', 'draft'],
      ['> **Estado:** ✅ Aprobados (2026-10-14, con las propuestas)', 'approved'],
      [
        '> **Estado:** ✅ Aprobado (2026-10-19) por decisión delegada · **Requisitos:** [x](y)',
        'approved'
      ],
      ['> **Estado:** En revisión', 'written'],
      ['Sin cabecera', 'written']
    ]
    for (const [line, state] of cases) expect(stateOf(`# T\n\n${line}`).state).toBe(state)
    expect(stateOf('> **Estado:** ✅ Aprobado (2026-10-19) · **Requisitos:** [x](y)').label).toBe(
      'Aprobado (2026-10-19)'
    )
  })

  it('lee 200 tareas en menos de 50 ms y no pasa de 5 000 líneas', () => {
    const many = Array.from(
      { length: 200 },
      (_, i) => `- [${i % 3 ? ' ' : 'x'}] **${i + 1}. Tarea ${i + 1}**\n  - detalle`
    ).join('\n')
    const started = performance.now()
    const view = readSpec('docs/specs/50-grande', { tasks: many })
    expect(performance.now() - started).toBeLessThan(50)
    expect(view.tasks).toHaveLength(200)
    const huge = Array.from({ length: 6000 }, (_, i) => `- [ ] ${i + 1}. T`).join('\n')
    expect(tasksOf(huge).tasks).toHaveLength(5000)
  })
})

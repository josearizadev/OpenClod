import { describe, expect, it } from 'vitest'
import { nextNumber, planGuidelines, taskGuidelines } from '../../src/main/services/spec-guidelines'

describe('nextNumber', () => {
  it('empieza en 01 sin carpetas numeradas', () => {
    expect(nextNumber([])).toBe('01')
    expect(nextNumber(['_plantillas', 'notas', 'README.md'])).toBe('01')
  })

  it('sigue al mayor aunque haya huecos o desorden', () => {
    expect(nextNumber(['01-a', '02-b', '06-algo'])).toBe('07')
    expect(nextNumber(['10-x', '03-y', '09-z'])).toBe('11')
  })

  it('conserva el ancho de ceros, con dos cifras como mínimo', () => {
    expect(nextNumber(['001-a', '002-b'])).toBe('003')
    expect(nextNumber(['7-uno'])).toBe('08')
    expect(nextNumber(['99-fin'])).toBe('100')
  })

  it('acepta separadores raros e ignora números que no van al principio', () => {
    expect(nextNumber(['04_guion-bajo', '05.punto', '06 espacio', '12'])).toBe('13')
    expect(nextNumber(['v2-algo', 'fase-30', '3d-modelos', 'a-01'])).toBe('01')
  })
})

describe('planGuidelines', () => {
  const es = planGuidelines({ specsDir: 'docs/specs', next: '07', locale: 'es' })

  it('va dentro de <openclod-sdd>', () => {
    expect(es.startsWith('<openclod-sdd>')).toBe(true)
    expect(es.endsWith('</openclod-sdd>')).toBe(true)
  })

  it('incluye la ruta, el número y los formatos', () => {
    expect(es).toContain('`docs/specs/07-<nombre>/`')
    expect(es).toContain('`R7.1`')
    expect(es).toContain('`- [ ] **1. Título de la tarea**`')
    expect(es).toContain('`> **Estado:** 🟡 Borrador — pendiente de aprobación`')
    expect(es).toContain('`> **Estado:** ✅ Aprobado (AAAA-MM-DD)`')
    expect(es).toMatch(/requirements\.md.*design\.md.*tasks\.md/s)
    expect(es).not.toMatch(/\{\w+\}/)
  })

  it('en inglés, con los mismos datos', () => {
    const en = planGuidelines({ specsDir: 'specs', next: '012', locale: 'en' })
    expect(en).toContain('## SDD mode: planning')
    expect(en).toContain('`specs/012-<name>/`')
    expect(en).toContain('`R12.1`')
    expect(en).toContain('`> **Status:** 🟡 Draft — pending approval`')
    expect(en).toContain('`- [ ] **1. Task title**`')
    expect(en).not.toMatch(/\{\w+\}/)
  })
})

describe('taskGuidelines', () => {
  it('nombra la tarea y la carpeta de la spec', () => {
    const es = taskGuidelines({
      dir: 'docs/specs/07-exportar-notas',
      n: '3',
      title: 'Exportar a PDF',
      locale: 'es'
    })
    expect(es.startsWith('<openclod-sdd>')).toBe(true)
    expect(es).toContain('## Modo SDD: tarea 3')
    expect(es).toContain('tarea 3 («Exportar a PDF»)')
    expect(es).toContain('`docs/specs/07-exportar-notas/requirements.md`')
    expect(es).toContain('`docs/specs/07-exportar-notas/tasks.md` (`- [x]`)')
    expect(es).not.toMatch(/\{\w+\}/)
  })

  it('en inglés', () => {
    const en = taskGuidelines({ dir: 'specs/02-x', n: '2.1', title: 'Parser', locale: 'en' })
    expect(en).toContain('## SDD mode: task 2.1')
    expect(en).toContain('task 2.1 (“Parser”) of the spec `specs/02-x/`')
    expect(en).toContain('`specs/02-x/design.md`')
    expect(en).not.toMatch(/\{\w+\}/)
  })
})

describe('spec-guidelines: almacén de OpenClod', () => {
  it('con la spec fuera del proyecto, ruta absoluta y aviso de no añadirla a git', () => {
    const plan = planGuidelines({
      specsDir: 'C:/Users/x/AppData/Roaming/OpenClod/specs/web-a1b2',
      next: '03',
      locale: 'es',
      outside: true
    })
    expect(plan).toContain('`C:/Users/x/AppData/Roaming/OpenClod/specs/web-a1b2/03-<nombre>/`')
    expect(plan).toContain('no la añadas a git')
    const task = taskGuidelines({
      dir: '/specs/web/03-x',
      n: '1',
      title: 'T',
      locale: 'en',
      outside: true
    })
    expect(task).toContain('`/specs/web/03-x/requirements.md`')
    expect(task).toContain("don't add it to git")
    expect(planGuidelines({ specsDir: 'docs/specs', next: '01', locale: 'es' })).not.toContain(
      'no la añadas a git'
    )
  })
})

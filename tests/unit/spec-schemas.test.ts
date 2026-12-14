import { describe, expect, it } from 'vitest'
import { ChatStartInputSchema } from '../../src/shared/chat'
import { SddRoleSchema, SpecDirSchema, isSafeRelativeDir } from '../../src/shared/spec'
import { DEFAULT_STATE, StateSchema } from '../../src/shared/types'
import { withChromePref } from '../../src/main/services/project-settings'

const PROJECT = '6f1c2b4e-8d3a-4f5b-9c7e-1a2b3c4d5e6f'
const FOLDER = '0b8a3c1d-2e4f-4a6b-8c9d-0e1f2a3b4c5d'

describe('ruta de una spec', () => {
  it.each(['docs/specs', 'docs/specs/33-modo-sdd', 'specs', '.kiro/specs/auth'])(
    'acepta %s',
    (dir) => expect(SpecDirSchema.safeParse(dir).success).toBe(true)
  )

  it.each([
    '',
    '..',
    'docs/../..',
    '../fuera',
    './docs',
    '/docs/specs',
    'C:/docs',
    'C:\\docs',
    'docs\\specs',
    'docs//specs',
    'docs/specs/',
    'docs/sp*cs',
    'a'.repeat(513)
  ])('rechaza %j', (dir) => {
    expect(isSafeRelativeDir(dir)).toBe(false)
    expect(SpecDirSchema.safeParse(dir).success).toBe(false)
  })
})

describe('papel SDD de una sesión', () => {
  it('acepta planificación y tarea con número simple o compuesto', () => {
    expect(SddRoleSchema.parse({ role: 'plan' })).toEqual({ role: 'plan' })
    expect(SddRoleSchema.parse({ role: 'task', n: '2.3', title: 'Lector' })).toEqual({
      role: 'task',
      n: '2.3',
      title: 'Lector'
    })
  })

  it.each([
    { role: 'task', n: 'T1', title: 'x' },
    { role: 'task', n: '1.', title: 'x' },
    { role: 'task', n: '1' },
    { role: 'plan', n: '1' },
    { role: 'otro' }
  ])('rechaza %j', (value) => expect(SddRoleSchema.safeParse(value).success).toBe(false))

  it('`chat:start` admite `sdd` y lo valida', () => {
    const base = { cwd: 'Z:\\web\\Nube', text: 'Hola', attachments: [] }
    expect(ChatStartInputSchema.safeParse({ ...base, sdd: { role: 'plan' } }).success).toBe(true)
    expect(
      ChatStartInputSchema.safeParse({ ...base, sdd: { role: 'task', n: 'x', title: '' } }).success
    ).toBe(false)
  })
})

describe('state.json con el modo SDD', () => {
  it('un state.json de la v1.15 (sin campos SDD) sigue siendo válido', () => {
    const v115 = {
      ...DEFAULT_STATE,
      projectPrefs: { [PROJECT]: { chrome: true } },
      sessionFolders: [
        {
          id: FOLDER,
          projectId: PROJECT,
          name: 'Autenticación',
          context: '',
          createdAt: '2026-12-01T10:00:00.000Z'
        }
      ],
      sessionMeta: { abc: { title: 'Sesión', updatedAt: '2026-12-01T10:00:00.000Z' } }
    }
    expect(StateSchema.safeParse(v115).success).toBe(true)
  })

  it('acepta carpeta SDD, papel de la sesión y carpeta de specs; rechaza rutas que salen', () => {
    const state = {
      ...DEFAULT_STATE,
      projectPrefs: { [PROJECT]: { specsDir: 'docs/specs' } },
      sessionFolders: [
        {
          id: FOLDER,
          projectId: PROJECT,
          name: 'Modo SDD',
          context: '',
          createdAt: '2026-12-14T10:00:00.000Z',
          spec: { dir: 'docs/specs/33-modo-sdd' }
        }
      ],
      sessionMeta: {
        plan: { sdd: { role: 'plan' }, updatedAt: '2026-12-14T10:00:00.000Z' },
        task: {
          sdd: { role: 'task', n: '1', title: 'Datos' },
          updatedAt: '2026-12-14T10:00:00.000Z'
        }
      }
    }
    expect(StateSchema.safeParse(state).success).toBe(true)
    const outside = { ...state, projectPrefs: { [PROJECT]: { specsDir: '../fuera' } } }
    expect(StateSchema.safeParse(outside).success).toBe(false)
  })
})

describe('preferencia «Claude en Chrome»', () => {
  it('cambia `chrome` sin perder la carpeta de specs', () => {
    const prefs = { [PROJECT]: { specsDir: 'specs' } }
    const on = withChromePref(prefs, PROJECT, true)
    expect(on).toEqual({ [PROJECT]: { specsDir: 'specs', chrome: true } })
    expect(withChromePref(on, PROJECT, false)).toEqual({ [PROJECT]: { specsDir: 'specs' } })
  })

  it('quita la entrada si se queda vacía y no toca otros proyectos', () => {
    const other = { chrome: true }
    const prefs = { [PROJECT]: { chrome: true }, otro: other }
    expect(withChromePref(prefs, PROJECT, false)).toEqual({ otro: other })
    expect(withChromePref({}, PROJECT, false)).toEqual({})
  })
})

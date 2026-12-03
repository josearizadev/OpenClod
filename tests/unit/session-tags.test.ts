import { describe, expect, it } from 'vitest'
import { applyTagEdit, commonTags } from '../../src/renderer/src/lib/session-tags'

describe('commonTags', () => {
  it('las que tienen todas, sin distinguir mayúsculas ni tildes', () => {
    expect(commonTags([['Backend', 'Login'], ['backend', 'otra'], ['BACKEND']])).toEqual([
      'Backend'
    ])
    expect(commonTags([['a'], undefined])).toEqual([])
    expect(commonTags([])).toEqual([])
    expect(commonTags([['Autenticación'], ['autenticacion']])).toEqual(['Autenticación'])
  })
})

describe('applyTagEdit', () => {
  it('añade a todas, quita las comunes quitadas y conserva las propias', () => {
    expect(applyTagEdit(['común', 'propia'], ['común'], ['nueva'])).toEqual({
      tags: ['propia', 'nueva'],
      trimmed: false
    })
    expect(applyTagEdit(undefined, [], ['nueva'])).toEqual({ tags: ['nueva'], trimmed: false })
  })

  it('una añadida que ya tenía (otras mayúsculas) no se duplica', () => {
    expect(applyTagEdit(['Backend'], [], ['backend']).tags).toEqual(['Backend'])
  })

  it('recorta a 10 y lo indica', () => {
    const current = Array.from({ length: 9 }, (_, i) => `t${i}`)
    expect(applyTagEdit(current, [], ['a', 'b'])).toEqual({
      tags: [...current, 'a'],
      trimmed: true
    })
    expect(applyTagEdit(current, [], ['a']).trimmed).toBe(false)
  })
})

import { describe, expect, it } from 'vitest'
import {
  FOLDER_TAG_COUNT,
  FOLDER_TAG_MAX,
  normalizeTags,
  tagKey
} from '../../src/shared/folder-tags'

describe('etiquetas de carpeta', () => {
  it('tagKey ignora mayúsculas, tildes y espacios de más', () => {
    expect(tagKey('  Migración   Urgente ')).toBe('migracion urgente')
    expect(tagKey('BACKEND')).toBe(tagKey('backend'))
  })

  it('recorta, colapsa espacios y quita vacías', () => {
    expect(normalizeTags(['  a  b ', '', '   ', 'c'])).toEqual(['a b', 'c'])
  })

  it('quita duplicados sin distinguir mayúsculas ni tildes; gana la primera', () => {
    expect(normalizeTags(['Diseño', 'diseno', 'DISEÑO', 'Otro'])).toEqual(['Diseño', 'Otro'])
  })

  it(`corta a ${FOLDER_TAG_MAX} caracteres sin partir un emoji`, () => {
    expect(normalizeTags(['x'.repeat(40)])).toEqual(['x'.repeat(FOLDER_TAG_MAX)])
    const [emoji] = normalizeTags(['a' + '🚀'.repeat(20)])
    expect(emoji?.length).toBeLessThanOrEqual(FOLDER_TAG_MAX)
    expect(emoji?.endsWith('🚀')).toBe(true)
    // El corte no deja un espacio al final.
    expect(normalizeTags(['x'.repeat(29) + ' y'])).toEqual(['x'.repeat(29)])
  })

  it(`se queda con las ${FOLDER_TAG_COUNT} primeras`, () => {
    const tags = normalizeTags(Array.from({ length: 15 }, (_, i) => `t${i}`))
    expect(tags).toHaveLength(FOLDER_TAG_COUNT)
    expect(tags[9]).toBe('t9')
  })
})

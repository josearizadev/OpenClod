import { describe, expect, it } from 'vitest'
import {
  cleanQuote,
  composeWithQuotes,
  formatQuote,
  QUOTE_MAX_CHARS,
  splitQuotes
} from '../../src/renderer/src/lib/quotes'

const labels = { user: 'Yo escribí:', assistant: 'Claude escribió:' }

describe('cleanQuote', () => {
  it('normaliza saltos, recorta bordes y comprime líneas en blanco', () => {
    expect(cleanQuote('  hola\r\n\r\n\r\n\r\nmundo \n')).toEqual({
      text: 'hola\n\nmundo',
      truncated: false
    })
  })

  it('recorta lo que pasa del máximo y lo avisa', () => {
    const result = cleanQuote('a'.repeat(QUOTE_MAX_CHARS + 5))
    expect(result.truncated).toBe(true)
    expect(result.text).toHaveLength(QUOTE_MAX_CHARS)
  })
})

describe('formatQuote', () => {
  it('pone el autor en negrita y marca cada línea, también las vacías', () => {
    expect(formatQuote({ author: 'assistant', text: 'uno\n\ndos' }, labels.assistant)).toBe(
      '> **Claude escribió:**\n> uno\n>\n> dos'
    )
  })
})

describe('composeWithQuotes', () => {
  it('pone las citas antes del texto, separadas por una línea en blanco', () => {
    const text = composeWithQuotes(
      [
        { author: 'assistant', text: 'A' },
        { author: 'user', text: 'B' }
      ],
      '¿Por qué?',
      labels
    )
    expect(text).toBe('> **Claude escribió:**\n> A\n\n> **Yo escribí:**\n> B\n\n¿Por qué?')
  })

  it('sin texto, solo las citas', () => {
    expect(composeWithQuotes([{ author: 'user', text: 'B' }], '  ', labels)).toBe(
      '> **Yo escribí:**\n> B'
    )
  })
})

describe('splitQuotes', () => {
  it('separa las citas del texto y saca su encabezado', () => {
    const text = composeWithQuotes([{ author: 'assistant', text: 'uno\n\ndos' }], 'Hola', labels)
    expect(splitQuotes(text)).toEqual([
      { kind: 'quote', label: 'Claude escribió:', text: 'uno\n\ndos' },
      { kind: 'text', text: 'Hola' }
    ])
  })

  it('un texto sin citas queda igual', () => {
    expect(splitQuotes('a\n\nb')).toEqual([{ kind: 'text', text: 'a\n\nb' }])
  })

  it('una cita sin encabezado no tiene etiqueta', () => {
    expect(splitQuotes('> x\ny')).toEqual([
      { kind: 'quote', label: null, text: 'x' },
      { kind: 'text', text: 'y' }
    ])
  })
})

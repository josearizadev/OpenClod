/**
 * Citas del compositor: trozos de la conversación que el usuario elige con «Citar» y que se
 * envían al principio del siguiente mensaje como bloques de cita Markdown.
 */
export type QuoteAuthor = 'user' | 'assistant'

export interface Quote {
  id: number
  author: QuoteAuthor
  text: string
}

/** Citas como máximo por mensaje. */
export const QUOTES_MAX = 10
/** Caracteres como máximo por cita. */
export const QUOTE_MAX_CHARS = 10_000

/** Texto de la selección listo para citar: sin `\r`, sin bordes en blanco y recortado. */
export function cleanQuote(raw: string): { text: string; truncated: boolean } {
  const text = raw
    .replace(/\r\n?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  if (text.length <= QUOTE_MAX_CHARS) return { text, truncated: false }
  return { text: text.slice(0, QUOTE_MAX_CHARS).trimEnd(), truncated: true }
}

/** Un bloque de cita con quién lo escribió en la primera línea. */
export function formatQuote(quote: Pick<Quote, 'author' | 'text'>, label: string): string {
  const lines = quote.text.split('\n').map((line) => (line.trim() === '' ? '>' : `> ${line}`))
  return [`> **${label}**`, ...lines].join('\n')
}

/** El mensaje que recibe Claude: primero las citas, después el texto del usuario. */
export function composeWithQuotes(
  quotes: readonly Pick<Quote, 'author' | 'text'>[],
  text: string,
  labels: Record<QuoteAuthor, string>
): string {
  const parts = quotes.map((q) => formatQuote(q, labels[q.author]))
  if (text.trim() !== '') parts.push(text)
  return parts.join('\n\n')
}

/** Trozo de un mensaje: texto normal o una cita (`> …`), con su encabezado si lo tiene. */
export type MessageSegment =
  { kind: 'text'; text: string } | { kind: 'quote'; label: string | null; text: string }

/**
 * Parte el texto de un mensaje del usuario en tramos normales y de cita, para pintar las
 * citas como bloques. El texto se conserva salvo los `>` y las líneas en blanco de los bordes.
 */
export function splitQuotes(text: string): MessageSegment[] {
  const segments: MessageSegment[] = []
  let current: { quote: boolean; lines: string[] } | null = null
  const flush = (): void => {
    if (!current) return
    const lines = current.lines
    while (lines.length > 0 && lines[0]?.trim() === '') lines.shift()
    while (lines.length > 0 && lines[lines.length - 1]?.trim() === '') lines.pop()
    if (lines.length > 0) {
      if (current.quote) {
        const head = /^\*\*(.+)\*\*$/.exec(lines[0]?.trim() ?? '')
        const body = head ? lines.slice(1) : lines
        segments.push({ kind: 'quote', label: head?.[1] ?? null, text: body.join('\n') })
      } else segments.push({ kind: 'text', text: lines.join('\n') })
    }
    current = null
  }
  for (const line of text.split('\n')) {
    const match = /^>\s?(.*)$/.exec(line)
    const quote = match !== null
    if (!current || current.quote !== quote) {
      flush()
      current = { quote, lines: [] }
    }
    current.lines.push(match ? (match[1] ?? '') : line)
  }
  flush()
  return segments
}

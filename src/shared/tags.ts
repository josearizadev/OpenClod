import { normalizeForSearch } from './search'

/** Etiquetas de carpetas y sesiones: límites y normalización compartidos main ↔ renderer. */

/** Caracteres por etiqueta. */
export const TAG_MAX = 30
/** Etiquetas por carpeta o sesión. */
export const TAG_COUNT = 10

/** Recorta y colapsa los espacios. */
function clean(tag: string): string {
  return tag.trim().replace(/\s+/g, ' ')
}

/** Corta a `TAG_MAX` unidades (como mide zod) sin partir un carácter. */
function cut(tag: string): string {
  let out = ''
  for (const ch of tag) {
    if (out.length + ch.length > TAG_MAX) break
    out += ch
  }
  return out
}

/** Clave de comparación: minúsculas, sin tildes y con los espacios colapsados. */
export function tagKey(tag: string): string {
  return normalizeForSearch(clean(tag))
}

/**
 * Recorta, colapsa espacios, corta a `TAG_MAX`, quita vacías y duplicados (por `tagKey`,
 * gana la primera) y se queda con las `TAG_COUNT` primeras.
 */
export function normalizeTags(raw: readonly string[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const value of raw) {
    const tag = cut(clean(value)).trimEnd()
    if (!tag) continue
    const key = tagKey(tag)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(tag)
    if (out.length === TAG_COUNT) break
  }
  return out
}

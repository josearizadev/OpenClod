import { normalizeTags, tagKey } from '../../../shared/tags'

/** Etiquetas que tienen todas las listas dadas, en el orden de la primera. */
export function commonTags(lists: readonly (readonly string[] | undefined)[]): string[] {
  const [first, ...rest] = lists
  if (!first) return []
  const others = rest.map((list) => new Set((list ?? []).map(tagKey)))
  return first.filter((tag) => others.every((keys) => keys.has(tagKey(tag))))
}

/**
 * Etiquetas de una sesión tras editar varias a la vez: quita las que estaban en `initial` (las
 * comunes) y ya no están en `edited`, y añade las nuevas de `edited`. Las que solo tenía esta
 * sesión no cambian. `trimmed`: pasaba del máximo y se guardan las primeras.
 */
export function applyTagEdit(
  current: readonly string[] | undefined,
  initial: readonly string[],
  edited: readonly string[]
): { tags: string[]; trimmed: boolean } {
  const before = new Set(initial.map(tagKey))
  const after = new Set(edited.map(tagKey))
  const kept = (current ?? []).filter((tag) => !before.has(tagKey(tag)) || after.has(tagKey(tag)))
  const added = edited.filter((tag) => !before.has(tagKey(tag)))
  const tags = normalizeTags([...kept, ...added])
  const wanted = new Set([...kept, ...added].map(tagKey)).size
  return { tags, trimmed: wanted > tags.length }
}

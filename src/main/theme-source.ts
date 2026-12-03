import type { Settings } from '../shared/types'

/**
 * Modo que se aplica a `nativeTheme`. Los dos temas (Clásico y Neón) tienen variante clara y
 * oscura, así que es el modo guardado; se deja como punto único por si un tema futuro lo fuerza.
 */
export function effectiveThemeSource({
  theme
}: Pick<Settings, 'theme' | 'skin'>): Settings['theme'] {
  return theme
}

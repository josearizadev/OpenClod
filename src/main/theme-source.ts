import type { Settings } from '../shared/types'

/** Modo que se aplica a `nativeTheme`: el tema Neón es siempre oscuro; el `theme` guardado se conserva. */
export function effectiveThemeSource({
  theme,
  skin
}: Pick<Settings, 'theme' | 'skin'>): Settings['theme'] {
  return skin === 'neon' ? 'dark' : theme
}

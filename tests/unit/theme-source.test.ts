import { describe, expect, it } from 'vitest'
import { effectiveThemeSource } from '../../src/main/theme-source'

describe('effectiveThemeSource', () => {
  it.each(['system', 'light', 'dark'] as const)(
    'con Neón siempre es oscuro (theme %s)',
    (theme) => {
      expect(effectiveThemeSource({ theme, skin: 'neon' })).toBe('dark')
    }
  )

  it.each(['system', 'light', 'dark'] as const)(
    'con Clásico respeta el modo guardado (%s)',
    (theme) => {
      expect(effectiveThemeSource({ theme, skin: 'classic' })).toBe(theme)
    }
  )
})

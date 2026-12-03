import { describe, expect, it } from 'vitest'
import { effectiveThemeSource } from '../../src/main/theme-source'

describe('effectiveThemeSource', () => {
  it.each(['classic', 'glass'] as const)('el tema %s respeta el modo guardado', (skin) => {
    for (const theme of ['system', 'light', 'dark'] as const)
      expect(effectiveThemeSource({ theme, skin })).toBe(theme)
  })
})

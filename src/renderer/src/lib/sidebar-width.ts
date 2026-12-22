/** Ancho por defecto de la barra lateral desplegada (px). */
export const DEFAULT_SIDEBAR_WIDTH = 288
/** Ancho mínimo de la barra: por debajo no caben ni los iconos con su texto. */
export const MIN_SIDEBAR_WIDTH = 160
/** Ancho máximo de la barra: más ancha ya no aporta y le quita sitio a la conversación. */
export const MAX_SIDEBAR_WIDTH = 520
/** Hueco que la barra deja siempre a la zona principal. */
export const MIN_MAIN_WIDTH = 320

/** Ancho elegido dentro de los topes; `NaN` o infinito dejan `fallback`. */
export function clampSidebarWidth(px: number, fallback = DEFAULT_SIDEBAR_WIDTH): number {
  if (!Number.isFinite(px)) return fallback
  return Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, Math.round(px)))
}

/**
 * Lee el ancho guardado: si no es un número finito ≥ el mínimo, el de por defecto; por encima del
 * máximo, el máximo.
 */
export function parseSidebarWidth(raw: string | null): number {
  const value = raw === null || raw.trim() === '' ? NaN : Number(raw)
  return Number.isFinite(value) && value >= MIN_SIDEBAR_WIDTH
    ? Math.min(MAX_SIDEBAR_WIDTH, value)
    : DEFAULT_SIDEBAR_WIDTH
}

/**
 * Ancho que se pinta: el guardado, sin pasar del máximo, sin dejar a la zona principal menos de
 * `MIN_MAIN_WIDTH` ni bajar del mínimo (en una ventana muy estrecha gana el mínimo). El guardado no
 * cambia.
 */
export function effectiveSidebarWidth(saved: number, windowWidth: number): number {
  return Math.max(
    MIN_SIDEBAR_WIDTH,
    Math.min(saved, MAX_SIDEBAR_WIDTH, windowWidth - MIN_MAIN_WIDTH)
  )
}

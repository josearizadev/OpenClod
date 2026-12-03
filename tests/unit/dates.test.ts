import { describe, expect, it } from 'vitest'
import {
  calendarDaysAgo,
  dayHeading,
  formatDuration,
  shortDateTime,
  timeOfDay,
  longDateTime,
  relativeTime
} from '../../src/renderer/src/lib/dates'

/** Fechas en hora local: los tests no dependen de la zona horaria del equipo. */
const at = (y: number, m: number, d: number, h = 12, min = 0): Date => new Date(y, m - 1, d, h, min)
const iso = (date: Date): string => date.toISOString()

describe('calendarDaysAgo', () => {
  it('cuenta días naturales, no 24 h', () => {
    const now = at(2026, 10, 14, 0, 5)
    expect(calendarDaysAgo(at(2026, 10, 13, 23, 59), now)).toBe(1)
    expect(calendarDaysAgo(at(2026, 10, 14, 0, 0), now)).toBe(0)
    expect(calendarDaysAgo(at(2026, 9, 30), at(2026, 10, 1))).toBe(1)
    expect(calendarDaysAgo(at(2025, 12, 31), at(2026, 1, 1))).toBe(1)
  })
})

describe('relativeTime', () => {
  const now = at(2026, 10, 14, 12, 0)
  it('minutos, horas, ayer, días y fecha corta', () => {
    expect(relativeTime(iso(at(2026, 10, 14, 11, 59)), now)).toBe('hace 1 min')
    expect(relativeTime(iso(new Date(now.getTime() - 20_000)), now)).toBe('ahora')
    expect(relativeTime(iso(at(2026, 10, 14, 11, 55)), now)).toBe('hace 5 min')
    expect(relativeTime(iso(at(2026, 10, 14, 9, 0)), now)).toBe('hace 3 h')
    expect(relativeTime(iso(at(2026, 10, 13, 23, 0)), now)).toBe('ayer')
    expect(relativeTime(iso(at(2026, 10, 11)), now)).toBe('hace 3 días')
    expect(relativeTime(iso(at(2026, 9, 15)), now)).toBe('hace 29 días')
    expect(relativeTime(iso(at(2026, 9, 12)), now)).toBe('12 sept')
    expect(relativeTime(iso(at(2025, 9, 12)), now)).toBe('12 sept 2025')
  })

  it('sin fecha o no válida → cadena vacía', () => {
    expect(relativeTime(undefined, now)).toBe('')
    expect(relativeTime('x', now)).toBe('')
    expect(longDateTime(undefined)).toBe('—')
  })

  it('formato largo de la ficha', () => {
    expect(longDateTime(iso(at(2026, 10, 14, 11, 30)))).toBe('14 de octubre de 2026 a las 11:30')
  })
})

describe('fechas del visor', () => {
  it('formatDuration', () => {
    expect(formatDuration(800)).toBe('1 s')
    expect(formatDuration(45_000)).toBe('45 s')
    expect(formatDuration(134_000)).toBe('2 min 14 s')
    expect(formatDuration(120_000)).toBe('2 min')
    expect(formatDuration(3_900_000)).toBe('1 h 5 min')
    expect(formatDuration(7_200_000)).toBe('2 h')
  })

  it('timeOfDay, dayHeading y shortDateTime', () => {
    const iso = new Date(2026, 9, 13, 18, 4).toISOString()
    expect(timeOfDay(iso)).toBe('18:04')
    expect(dayHeading(iso, new Date(2026, 9, 14))).toBe('martes, 13 de octubre')
    expect(dayHeading(iso, new Date(2027, 0, 2))).toBe('martes, 13 de octubre de 2026')
    expect(shortDateTime(iso)).toMatch(/^13 oct\.?, 18:04$/)
    expect(timeOfDay(undefined)).toBe('')
    expect(dayHeading('no', new Date())).toBe('')
  })
})

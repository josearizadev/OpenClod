import { z } from 'zod'

/**
 * Catálogos de aspecto (icono y color) de proyectos, carpetas, sesiones y estados. Aparte de
 * `types.ts` para que `statuses.ts` los use sin un import circular.
 */

/** Iconos que se pueden elegir para un proyecto (el renderer los traduce a lucide). */
export const PROJECT_ICONS = [
  'folder',
  'monitor',
  'code',
  'terminal',
  'globe',
  'smartphone',
  'server',
  'database',
  'cloud',
  'bot',
  'brain',
  'sparkles',
  'book',
  'file',
  'pen',
  'palette',
  'camera',
  'music',
  'gamepad',
  'flask',
  'chart',
  'briefcase',
  'cart',
  'graduation',
  'house',
  'heart',
  'rocket',
  'wrench',
  'shield',
  'leaf'
] as const
export const ProjectIconSchema = z.enum(PROJECT_ICONS)
export type ProjectIcon = z.infer<typeof ProjectIconSchema>

/** Colores de proyecto: cada uno es un token `--project-*` con variante clara y oscura. */
export const PROJECT_COLORS = [
  'red',
  'orange',
  'amber',
  'green',
  'teal',
  'blue',
  'violet',
  'pink',
  'gray'
] as const
export const ProjectColorSchema = z.enum(PROJECT_COLORS)
export type ProjectColor = z.infer<typeof ProjectColorSchema>

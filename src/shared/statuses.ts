import { z } from 'zod'
import type { MessageKey } from './i18n'
import { ProjectColorSchema, ProjectIconSchema, type ProjectColor, type ProjectIcon } from './look'

/** Estados de carpetas y sesiones de un proyecto: límites y esquemas compartidos main ↔ renderer. */

/** Estados por proyecto. */
export const STATUS_MAX = 10
/** Caracteres por nombre de estado. */
export const STATUS_NAME_MAX = 40

export const StatusSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string().trim().min(1).max(STATUS_NAME_MAX),
    color: ProjectColorSchema,
    icon: ProjectIconSchema
  })
  .strict()
export type Status = z.infer<typeof StatusSchema>

/** Clave para comparar nombres sin distinguir mayúsculas. */
export function statusNameKey(name: string): string {
  return name.trim().toLocaleLowerCase()
}

/** El orden de `items` es el de las secciones de la lista. */
export const ProjectStatusesSchema = z
  .object({
    enabled: z.boolean(),
    items: z.array(StatusSchema).max(STATUS_MAX)
  })
  .strict()
  .superRefine((value, ctx) => {
    const seen = new Set<string>()
    value.items.forEach((item, index) => {
      const key = statusNameKey(item.name)
      if (seen.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['items', index, 'name'],
          message: 'Nombre de estado repetido'
        })
      }
      seen.add(key)
    })
  })
export type ProjectStatuses = z.infer<typeof ProjectStatusesSchema>

const EXAMPLES: readonly { name: MessageKey; color: ProjectColor; icon: ProjectIcon }[] = [
  { name: 'Desarrollo', color: 'blue', icon: 'wrench' },
  { name: 'Pruebas', color: 'amber', icon: 'flask' },
  { name: 'Staging', color: 'violet', icon: 'rocket' },
  { name: 'Producción', color: 'green', icon: 'shield' }
]

/**
 * Estados de ejemplo de la primera activación, con ids nuevos cada vez. Los nombres se traducen al
 * crearlos; a partir de ahí son texto del usuario.
 */
export function exampleStatuses(newId: () => string, t: (key: MessageKey) => string): Status[] {
  return EXAMPLES.map((example) => ({
    id: newId(),
    name: t(example.name),
    color: example.color,
    icon: example.icon
  }))
}

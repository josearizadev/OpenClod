import type { Locale } from '../../../shared/i18n'
import type {
  BuiltinTemplate,
  CheckCommand,
  JobTemplate,
  ProjectDelineante
} from '../../../shared/local-ai'
import type { ErrorCode } from '../../../shared/result'
import type { State } from '../../../shared/types'
import { t } from '../../i18n'
import { confirmHash } from './checks'
import { builtinTemplate, defaultTemplates } from './default-templates'

/**
 * Configuración de Paula por proyecto en `state.json` (plantillas y comprobaciones). Funciones
 * puras sobre el estado: quien las usa guarda el resultado.
 */

/** Rechazo previsto, con su código para el renderer. */
export class DelineanteError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string
  ) {
    super(message)
    this.name = 'DelineanteError'
  }
}

/* ── Por proyecto ── */

export function projectDelineante(state: State, projectId: string): ProjectDelineante {
  return state.projectPrefs[projectId]?.delineante ?? {}
}

export function withProjectDelineante(
  prefs: State['projectPrefs'],
  projectId: string,
  delineante: ProjectDelineante
): State['projectPrefs'] {
  return { ...prefs, [projectId]: { ...prefs[projectId], delineante } }
}

/** Plantillas del proyecto; la primera vez, las de serie (`seeded`). */
export function seededTemplates(
  delineante: ProjectDelineante,
  locale: Locale
): { templates: JobTemplate[]; seeded: boolean } {
  if (delineante.templates) return { templates: delineante.templates, seeded: false }
  return { templates: defaultTemplates(locale), seeded: true }
}

/** Devuelve la plantilla de serie a su texto original (conserva su id) o la vuelve a añadir. */
export function restoreTemplate(
  templates: readonly JobTemplate[],
  builtin: BuiltinTemplate,
  locale: Locale
): JobTemplate[] {
  const index = templates.findIndex((tpl) => tpl.builtin === builtin)
  if (index >= 0) {
    const restored = builtinTemplate(builtin, locale, templates[index]!.id)
    // Si otra plantilla ha tomado su nombre, la de serie no puede recuperarlo.
    const clash = templates.some((tpl, i) => i !== index && tpl.name === restored.name)
    const next = [...templates]
    next[index] = clash ? { ...restored, name: templates[index]!.name } : restored
    return next
  }
  const fresh = builtinTemplate(builtin, locale)
  if (templates.some((tpl) => tpl.name === fresh.name)) {
    throw new DelineanteError(
      'INVALID_ARGS',
      t('Ya hay una plantilla llamada «{name}».', { name: fresh.name })
    )
  }
  return [...templates, fresh].slice(0, 30)
}

/**
 * Guarda los comandos. Con `confirm`, quedan confirmados tal cual; si no, la confirmación anterior
 * solo vale si no han cambiado.
 */
export function saveChecks(
  delineante: ProjectDelineante,
  checks: CheckCommand[],
  confirm: boolean
): ProjectDelineante {
  const next: ProjectDelineante = { ...delineante, checks }
  if (confirm) next.checksConfirmedHash = confirmHash(checks)
  return next
}

/** Los comandos habilitados coinciden con los confirmados. */
export function checksConfirmed(delineante: ProjectDelineante): boolean {
  return (
    !!delineante.checksConfirmedHash &&
    confirmHash(delineante.checks ?? []) === delineante.checksConfirmedHash
  )
}

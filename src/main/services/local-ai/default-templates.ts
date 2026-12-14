import { randomUUID } from 'node:crypto'
import type { Locale } from '../../../shared/i18n'
import type { BuiltinTemplate, JobTemplate } from '../../../shared/local-ai'

/**
 * Plantillas de encargo de serie, que se siembran la primera vez que se abren las de un proyecto y
 * se pueden restaurar: `tests`, `crud` y `docs`. Usan las carpetas permitidas del Delineante.
 */

type TemplateText = Pick<JobTemplate, 'description' | 'instructions'>

const TEXTS: Record<Locale, Record<BuiltinTemplate, TemplateText>> = {
  es: {
    tests: {
      description: 'Tests sencillos siguiendo los que ya hay',
      instructions: [
        '- Antes de escribir, busca y lee uno o dos tests existentes parecidos y copia su estructura: framework, imports, nombres, fixtures y estilo de las aserciones.',
        '- Pon el test junto a los demás, con la misma convención de nombre de archivo.',
        '- Prueba el comportamiento público: camino normal, casos límite y errores. Sin tests frágiles (horas, orden aleatorio, red).',
        '- No cambies el código que se prueba. Si crees que tiene un fallo, dilo en el resumen.'
      ].join('\n')
    },
    crud: {
      description: 'Calco de un patrón del proyecto (modelos, servicios, CRUD)',
      instructions: [
        '- Lee primero el archivo de ejemplo que indica el encargo (o búscalo) y calca su patrón: estructura, nombres, tipos, validaciones, errores y comentarios.',
        '- Cambia solo lo que corresponde a la entidad nueva; mantén el mismo orden de las secciones.',
        '- Si el ejemplo se registra en otro sitio (índices, rutas, exportaciones), haz lo mismo para el archivo nuevo.',
        '- No añadas funciones que el ejemplo no tenga.'
      ].join('\n')
    },
    docs: {
      description: 'Documentación y comentarios, sin cambiar el código',
      instructions: [
        '- Escribe o mejora documentación y comentarios: no cambies ninguna línea de código ejecutable, ni nombres, ni imports.',
        '- Sigue el estilo de documentación que ya usa el proyecto (JSDoc, Markdown, idioma y tono).',
        '- Explica el porqué y lo que no es obvio; no repitas lo que ya dice el código.'
      ].join('\n')
    }
  },
  en: {
    tests: {
      description: 'Simple tests following the existing ones',
      instructions: [
        '- Before writing, find and read one or two similar existing tests and copy their structure: framework, imports, names, fixtures and assertion style.',
        '- Put the test next to the others, with the same file naming convention.',
        '- Test the public behaviour: normal path, edge cases and errors. No brittle tests (time, random order, network).',
        '- Do not change the code under test. If you think it has a bug, say so in the summary.'
      ].join('\n')
    },
    crud: {
      description: 'Copy of a project pattern (models, services, CRUD)',
      instructions: [
        '- First read the example file given in the job (or find it) and copy its pattern: structure, names, types, validation, errors and comments.',
        '- Change only what belongs to the new entity; keep the same order of sections.',
        '- If the example is registered somewhere else (indexes, routes, exports), do the same for the new file.',
        '- Do not add functions the example does not have.'
      ].join('\n')
    },
    docs: {
      description: 'Documentation and comments, without changing code',
      instructions: [
        '- Write or improve documentation and comments: do not change any line of executable code, names or imports.',
        '- Follow the documentation style the project already uses (JSDoc, Markdown, language and tone).',
        "- Explain the why and what isn't obvious; don't repeat what the code already says."
      ].join('\n')
    }
  }
}

export const BUILTIN_TEMPLATES: readonly BuiltinTemplate[] = ['tests', 'crud', 'docs']

/** Las comprobaciones no aportan nada si solo cambian comentarios. */
const RUN_CHECKS: Record<BuiltinTemplate, boolean> = { tests: true, crud: true, docs: false }

/** Plantilla de serie `builtin` en el idioma `locale`. */
export function builtinTemplate(
  builtin: BuiltinTemplate,
  locale: Locale,
  id: string = randomUUID()
): JobTemplate {
  return {
    id,
    name: builtin,
    ...TEXTS[locale][builtin],
    allowedDirs: null,
    runChecks: RUN_CHECKS[builtin],
    builtin
  }
}

/** Las tres plantillas de serie. */
export function defaultTemplates(locale: Locale): JobTemplate[] {
  return BUILTIN_TEMPLATES.map((builtin) => builtinTemplate(builtin, locale))
}

import { translate, type Locale, type MessageKey, type MessageParams } from '../../shared/i18n'

/**
 * Pautas del modo SDD que se añaden al contexto de una sesión: las de planificar una spec nueva y
 * las de hacer una de sus tareas. Texto fijo traducido, dentro de `<openclod-sdd>`.
 */

/** Siguiente número libre en la carpeta de specs: `07` tras `06-algo`; al menos dos cifras. */
export function nextNumber(names: readonly string[]): string {
  let max = 0
  let width = 2
  for (const name of names) {
    const digits = /^(\d+)(?:[-_.\s]|$)/.exec(name)?.[1]
    if (!digits) continue
    max = Math.max(max, Number(digits))
    width = Math.max(width, digits.length)
  }
  return String(max + 1).padStart(width, '0')
}

function wrap(locale: Locale, lines: [MessageKey, MessageParams?][]): string {
  return [
    '<openclod-sdd>',
    ...lines.map(([key, params]) => translate(locale, key, params)),
    '</openclod-sdd>'
  ].join('\n\n')
}

/** Línea para las specs del almacén de OpenClod, fuera del proyecto. */
const OUTSIDE: [MessageKey] = [
  'Esa carpeta la guarda OpenClod fuera del proyecto, para que no dependa de la rama: no la añadas a git ni copies la spec al proyecto.'
]

export interface PlanGuidelinesInput {
  /** Carpeta de specs: relativa a la del proyecto (`docs/specs`) o absoluta en el almacén. */
  specsDir: string
  /** La carpeta de specs es la del almacén de OpenClod. */
  outside?: boolean
  /** Siguiente número libre (`nextNumber`). */
  next: string
  locale: Locale
}

/** Pautas para planificar una spec nueva con SDD. */
export function planGuidelines({ specsDir, next, locale, outside }: PlanGuidelinesInput): string {
  const id = String(Number(next))
  return wrap(locale, [
    ['## Modo SDD: planificación'],
    [
      'El usuario quiere planificar este trabajo con Spec-Driven Development (SDD). Sigue estas pautas, además de las del proyecto.'
    ],
    [
      '1. Crea la spec en una carpeta nueva `{root}/{next}-<nombre>/`: {next} es el siguiente número libre y el nombre, corto, va en minúsculas y con guiones.',
      { root: specsDir, next }
    ],
    ...(outside ? [OUTSIDE] : []),
    [
      '2. Redacta tres documentos, de uno en uno y en este orden: `requirements.md` (qué y por qué), `design.md` (cómo) y `tasks.md` (las tareas).'
    ],
    [
      '3. Al terminar cada documento, para y pide al usuario que lo apruebe. No empieces el siguiente ni programes nada sin su visto bueno.'
    ],
    [
      '4. Empieza cada documento con un título `# ` y, debajo, la línea `> **Estado:** 🟡 Borrador — pendiente de aprobación`. Cuando el usuario lo apruebe, cámbiala por `> **Estado:** ✅ Aprobado (AAAA-MM-DD)`.'
    ],
    [
      '5. En `requirements.md`, escribe historias de usuario con requisitos en formato EARS (CUANDO…, MIENTRAS…, SI… ENTONCES…, El sistema DEBERÁ…), cada uno con su ID (`R{id}.1`, `R{id}.2`…), y una sección «Fuera de alcance».',
      { id }
    ],
    [
      '6. En `tasks.md`, escribe tareas pequeñas, numeradas y con casilla, cada una en una línea sin sangría: `- [ ] **1. Título de la tarea**`. Debajo, con sangría, qué se hace, qué requisitos cubre (`_Req: R{id}.1, R{id}.2_`) y cómo se comprueba. Puedes agruparlas en bloques con títulos `## `.',
      { id }
    ],
    [
      '7. Cada tarea se hará después en una conversación nueva: escríbela para que se entienda sin leer esta conversación.'
    ]
  ])
}

export interface TaskGuidelinesInput {
  /** Carpeta de la spec: relativa a la del proyecto o absoluta en el almacén. */
  dir: string
  /** La spec está en el almacén de OpenClod. */
  outside?: boolean
  n: string
  title: string
  locale: Locale
}

/** Pautas para hacer la tarea `n` de la spec de `dir`. */
export function taskGuidelines({ dir, n, title, locale, outside }: TaskGuidelinesInput): string {
  return wrap(locale, [
    ['## Modo SDD: tarea {n}', { n }],
    ['Esta conversación es para la tarea {n} («{title}») de la spec `{dir}/`.', { n, title, dir }],
    ...(outside ? [OUTSIDE] : []),
    [
      '1. Antes de empezar, lee `{dir}/requirements.md`, `{dir}/design.md` y `{dir}/tasks.md`.',
      { dir }
    ],
    [
      '2. Haz solo esta tarea. Si falta otra o algo ha cambiado, díselo al usuario en vez de hacerla.'
    ],
    [
      '3. Si algo contradice la spec, actualiza primero la spec y avisa al usuario antes de seguir con el código.'
    ],
    [
      '4. Al terminar y comprobar la tarea, marca su casilla en `{dir}/tasks.md` (`- [x]`) sin cambiar su número ni su título.',
      { dir }
    ]
  ])
}

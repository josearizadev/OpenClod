import { z } from 'zod'
import type { SessionFolder } from './types'

/**
 * Modo SDD: una spec es una carpeta con `requirements.md`, `design.md` y `tasks.md` dentro de la
 * carpeta de specs del proyecto. La app solo la lee; estos tipos son lo que sale del lector.
 */

/** Carpeta de specs por defecto, relativa a la carpeta del proyecto. */
export const DEFAULT_SPECS_DIR = 'docs/specs'

/** Caracteres que Windows no admite en un nombre (más los de control). */
// eslint-disable-next-line no-control-regex
const BAD_CHARS = /[<>:"|?*\\\x00-\x1f]/

/** `true` si `dir` es una ruta relativa con `/`, sin `.`/`..`, sin unidad ni segmentos vacíos. */
export function isSafeRelativeDir(dir: string): boolean {
  if (dir.length === 0 || dir.length > 512 || BAD_CHARS.test(dir)) return false
  return dir.split('/').every((part) => part !== '' && part !== '.' && part !== '..')
}

/** Ruta relativa a la carpeta del proyecto: `docs/specs` o `docs/specs/33-modo-sdd`. */
export const SpecDirSchema = z
  .string()
  .max(512)
  .refine(isSafeRelativeDir, { message: 'Ruta no válida: relativa, con «/» y sin «..».' })

/** Sitio de las specs: la carpeta del proyecto o el almacén de OpenClod (fuera de los repos). */
export const SpecPlaceSchema = z.enum(['app', 'project'])
export type SpecPlace = z.infer<typeof SpecPlaceSchema>

/** Spec del almacén: `store: 'app'`; sin campo, la spec está en la carpeta del proyecto. */
export const SpecStoreFlagSchema = z.literal('app')

/** `true` si `name` es un único segmento de ruta seguro (nombre de una spec o subcarpeta). */
export function isSafeName(name: string): boolean {
  return name.length <= 200 && !name.includes('/') && isSafeRelativeDir(name)
}

/** Número de tarea tal cual en el archivo: `4` o `2.3`. */
export const TaskNumberSchema = z
  .string()
  .max(20)
  .regex(/^\d+(\.\d+)*$/)

/** Papel de una sesión en una carpeta SDD: la que planifica o la de una tarea. */
export const SddRoleSchema = z.discriminatedUnion('role', [
  z.object({ role: z.literal('plan') }).strict(),
  z
    .object({
      role: z.literal('task'),
      n: TaskNumberSchema,
      /** Título al empezar la tarea: sirve para volver a enlazarla si cambia de número. */
      title: z.string().max(300)
    })
    .strict()
])
export type SddRole = z.infer<typeof SddRoleSchema>

export type StageKey = 'requirements' | 'design' | 'tasks' | 'implementation'
export type StageState = 'pending' | 'draft' | 'written' | 'approved' | 'in-progress' | 'done'

export interface SpecStage {
  key: StageKey
  state: StageState
  /** Texto de la línea «Estado» sin el emoji (p. ej. «Aprobado (2026-12-04)»). */
  label?: string
  /** Relativa a la carpeta del proyecto; solo en las etapas de documento que existen. */
  file?: string
}

export interface SpecTask {
  /** `4` o `2.3`, tal cual en el archivo. */
  n: string
  title: string
  done: boolean
  /** Índice del bloque `##` en `SpecView.blocks`; −1 si va antes del primero. */
  block: number
  /** Línea en `tasks.md` (desde 1). */
  line: number
}

export interface SpecView {
  /** Relativa a la carpeta del proyecto (o, en el almacén, a la subcarpeta del proyecto), con `/`. */
  dir: string
  /** Ruta absoluta de la spec si está en el almacén de OpenClod. */
  absolute?: string
  title: string
  /** Siempre las cuatro, en orden. */
  stages: SpecStage[]
  blocks: string[]
  tasks: SpecTask[]
  /** `tasks.md` existe pero no tiene ninguna tarea reconocible. */
  tasksUnreadable: boolean
  /** La carpeta no existe o no se puede leer. */
  missing: boolean
}

/** Spec de la carpeta de specs del proyecto («Nueva carpeta SDD…»). */
export interface SpecCandidate {
  /** Relativa a la carpeta del proyecto, con `/` (en el almacén, el nombre de la spec). */
  dir: string
  /** Está en el almacén de OpenClod. */
  store?: 'app'
  title: string
  /** Ya hay una carpeta SDD del proyecto enlazada a ella. */
  hasFolder: boolean
}

const IdSchema = z.string().uuid()

export const SpecFolderInputSchema = z.object({ folderId: IdSchema }).strict()
export const SpecProjectInputSchema = z.object({ projectId: IdSchema }).strict()
export const SpecCreateFolderInputSchema = z
  .object({ projectId: IdSchema, dir: SpecDirSchema, store: SpecStoreFlagSchema.optional() })
  .strict()
/** `dir: null` convierte la carpeta SDD en una carpeta normal. */
export const SpecRelinkInputSchema = z
  .object({
    folderId: IdSchema,
    dir: SpecDirSchema.nullable(),
    store: SpecStoreFlagSchema.optional()
  })
  .strict()

// --- Almacén de specs de OpenClod ---

/** Subcarpeta del almacén de un proyecto que ya no está en OpenClod. */
export interface OrphanStore {
  /** Nombre de la subcarpeta. */
  name: string
  projectName: string
  projectPath: string
  specs: number
  bytes: number
}

export interface SpecStoreInfo {
  /** Raíz efectiva del almacén. */
  root: string
  isDefault: boolean
  /** La raíz existe y es una carpeta. */
  available: boolean
}

export const SpecStoreSetRootInputSchema = z
  .object({ root: z.string().trim().min(1).max(1024).nullable(), move: z.boolean() })
  .strict()
export const SpecStoreTrashInputSchema = z
  .object({ names: z.array(z.string().max(200).refine(isSafeName)).min(1).max(1000) })
  .strict()
export const SpecStoreOpenInputSchema = z.object({ projectId: IdSchema.optional() }).strict()

/** Algún `.md` de la spec de la carpeta SDD cambió, se creó o se borró. */
export interface SpecChangedEvent {
  folderId: string
}

/** Se creó sola una carpeta SDD porque una sesión de planificación escribió una spec nueva. */
export interface SpecCreatedEvent {
  folder: SessionFolder
  /** Conversación de la sesión de planificación. */
  sessionId: string
  undo: true
  /** La sesión se movió a la carpeta (no lo hace si ya estaba en la de otra spec suya). */
  moved: boolean
}

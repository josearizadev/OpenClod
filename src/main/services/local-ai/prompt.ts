import { readFile } from 'node:fs/promises'
import type { Locale } from '../../../shared/i18n'
import { PAULA_NAME } from '../../../shared/local-ai'
import { isSecretName } from '../file-access'
import type { PathGuard } from './path-guard'

/**
 * Lo que OpenClod le manda al Delineante: un prompt de sistema corto (identidad, reglas, carpetas
 * permitidas, idioma e instrucciones del usuario) y el mensaje del encargo (petición, contexto del
 * proyecto, árbol de las carpetas permitidas, archivos mencionados y adjuntos), recortado para que
 * quepa en el contexto del modelo.
 */

/** Estimación de tokens: no hay tokenizador del modelo local. */
export function estimateTokens(text: string): number {
  return tokensForChars(text.length)
}

export function tokensForChars(chars: number): number {
  return Math.ceil(chars / 3.5)
}

/** Caracteres que caben en `tokens`. */
export const charsFor = (tokens: number): number => Math.floor(Math.max(0, tokens) * 3.5)

/** Contexto del proyecto en el mensaje del encargo. */
export const PROJECT_CONTEXT_TOKENS = 4000
/** Entradas del árbol de las carpetas permitidas. */
export const TREE_MAX = 200
/** Líneas de cada archivo mencionado. */
export const MENTION_LINES = 400
/** Parte del contexto (menos media respuesta) a partir de la cual se omiten lecturas viejas. */
export const PRUNE_AT = 0.75

/** Hasta dónde pueden llegar la conversación y los resultados de las herramientas. */
export const workLimit = (contextTokens: number, maxOutputTokens: number): number =>
  contextTokens * PRUNE_AT - maxOutputTokens / 2

/**
 * Parte del límite de trabajo que puede ocupar el arranque (sistema + encargo). El arranque no se
 * poda: lo que ocupe no queda para leer.
 */
export const START_BUDGET = 0.5
/** Por encima de esto, el panel avisa de que el prompt base es largo. */
export const SYSTEM_PROMPT_TOKENS = 2000

interface Texts {
  identity: (name: string) => string
  rules: string[]
  dirs: (dirs: string) => string
  wholeProject: string
  finish: string
  language: string
  agentHeading: string
  templateHeading: (name: string) => string
  request: string
  projectContext: string
  tree: (dirs: string) => string
  treeEmpty: string
  more: (n: number) => string
  mentioned: string
  attachments: string
  file: (path: string) => string
  attachment: (name: string) => string
  partsCut: (path: string, next: number) => string
  budgetCut: string
  unreadable: (reason: string) => string
  contextCut: string
}

const TEXTS: Record<Locale, Texts> = {
  es: {
    identity: (name) =>
      `Eres ${name}, un asistente de programación que hace tareas mecánicas y acotadas en un proyecto, siguiendo sus patrones. Trabajas con herramientas de archivos; el usuario revisará tus cambios antes de aceptarlos.`,
    rules: [
      'Lee los archivos antes de editarlos y copia el estilo de los ejemplos del proyecto (nombres, formato, comentarios, imports).',
      'Haz solo lo que pide el encargo: no reformatees ni toques otro código.',
      'No inventes dependencias, archivos ni APIs: usa lo que ya existe en el proyecto.',
      'No puedes ejecutar comandos. Al terminar, la app pasará las comprobaciones (tipos, lint, tests) y te devolverá los errores si los hay.',
      'Para cambios pequeños usa edit_file con un old_string exacto y único; write_file para archivos nuevos o reescritos enteros.',
      'Si una herramienta devuelve un error, corrige la llamada en vez de repetirla igual.',
      'Si algo no está claro o no se puede hacer, dilo en el resumen en vez de adivinar.'
    ],
    dirs: (dirs) =>
      `Solo puedes crear o modificar archivos en estas carpetas: ${dirs}. Leer, puedes leer todo el proyecto.`,
    wholeProject: 'Puedes crear o modificar archivos en todo el proyecto.',
    finish:
      'Cuando termines, contesta sin llamar a herramientas con un resumen breve: qué has hecho y la lista de archivos creados o modificados.',
    language: 'Contesta siempre en español.',
    agentHeading: 'Instrucciones del usuario',
    templateHeading: (name) => `Instrucciones del tipo de encargo «${name}»`,
    request: 'Encargo',
    projectContext: 'Contexto del proyecto',
    tree: (dirs) => `Archivos en ${dirs}`,
    treeEmpty: '(sin archivos todavía)',
    more: (n) => `… y ${n} más`,
    mentioned: 'Archivos mencionados',
    attachments: 'Adjuntos',
    file: (path) => `Archivo ${path}`,
    attachment: (name) => `Adjunto ${name}`,
    partsCut: (path, next) =>
      `[Archivo recortado: léelo por partes con read_file(${path}, offset=${next}).]`,
    budgetCut: '[Recortado para que quepa en el contexto. Usa read_file si necesitas más.]',
    unreadable: (reason) => `[No se puede leer: ${reason}]`,
    contextCut: '[Contexto recortado.]'
  },
  en: {
    identity: (name) =>
      `You are ${name}, a coding assistant that does mechanical, well-scoped tasks in a project, following its patterns. You work with file tools; the user will review your changes before accepting them.`,
    rules: [
      "Read files before editing them and copy the style of the project's examples (names, formatting, comments, imports).",
      'Do only what the job asks: do not reformat or touch other code.',
      'Do not invent dependencies, files or APIs: use what already exists in the project.',
      'You cannot run commands. When you finish, the app will run the checks (types, lint, tests) and send you back any errors.',
      'For small changes use edit_file with an exact, unique old_string; use write_file for new files or full rewrites.',
      'If a tool returns an error, fix the call instead of repeating it unchanged.',
      'If something is unclear or cannot be done, say so in the summary instead of guessing.'
    ],
    dirs: (dirs) =>
      `You may only create or modify files in these folders: ${dirs}. You may read the whole project.`,
    wholeProject: 'You may create or modify files anywhere in the project.',
    finish:
      'When you are done, reply without calling tools with a short summary: what you did and the list of files created or modified.',
    language: 'Always answer in English.',
    agentHeading: "User's instructions",
    templateHeading: (name) => `Instructions for the “${name}” job type`,
    request: 'Job',
    projectContext: 'Project context',
    tree: (dirs) => `Files in ${dirs}`,
    treeEmpty: '(no files yet)',
    more: (n) => `… and ${n} more`,
    mentioned: 'Mentioned files',
    attachments: 'Attachments',
    file: (path) => `File ${path}`,
    attachment: (name) => `Attachment ${name}`,
    partsCut: (path, next) =>
      `[File cut: read it in parts with read_file(${path}, offset=${next}).]`,
    budgetCut: '[Cut to fit in the context. Use read_file if you need more.]',
    unreadable: (reason) => `[Cannot be read: ${reason}]`,
    contextCut: '[Context cut.]'
  }
}

const isWholeProject = (dirs: readonly string[]): boolean => dirs.includes('.')

const dirList = (dirs: readonly string[]): string => dirs.map((d) => `${d}/`).join(', ')

/** Nombre con el que se presenta al modelo. */
export const AGENT_NAME = PAULA_NAME

export interface SystemPromptInput {
  locale: Locale
  /** Instrucciones del Delineante (Markdown del usuario). */
  agentInstructions: string
  /** Plantilla del encargo, si la hay. */
  template: { name: string; instructions: string } | null
  /** Carpetas donde puede escribir este encargo. */
  allowedDirs: readonly string[]
}

export function buildSystemPrompt(input: SystemPromptInput): string {
  const tx = TEXTS[input.locale]
  const parts = [
    tx.identity(AGENT_NAME),
    tx.rules.map((rule) => `- ${rule}`).join('\n'),
    isWholeProject(input.allowedDirs) ? tx.wholeProject : tx.dirs(dirList(input.allowedDirs)),
    tx.finish,
    tx.language
  ]
  const agent = input.agentInstructions.trim()
  if (agent) parts.push(`## ${tx.agentHeading}\n\n${agent}`)
  const template = input.template?.instructions.trim()
  if (input.template && template) {
    parts.push(`## ${tx.templateHeading(input.template.name)}\n\n${template}`)
  }
  return parts.join('\n\n')
}

/** Archivos del proyecto dentro de las carpetas permitidas, sin secretos ni `.git`. */
export function allowedTree(files: readonly string[], allowedDirs: readonly string[]): string[] {
  const visible = files.filter(
    (path) => !isSecretName(path) && !path.split('/').some((part) => part.toLowerCase() === '.git')
  )
  if (isWholeProject(allowedDirs)) return visible
  const prefixes = allowedDirs.map((dir) => `${dir.replace(/\/+$/, '')}/`.toLowerCase())
  return visible.filter((path) => prefixes.some((prefix) => path.toLowerCase().startsWith(prefix)))
}

export interface JobFileText {
  /** Ruta relativa o nombre del adjunto. */
  name: string
  /** Contenido, o `null` si no se pudo leer. */
  text: string | null
  /** Por qué no se pudo leer. */
  reason?: string
}

/** Lee los archivos mencionados con el guardián; los que no se pueden leer llevan el motivo. */
export async function readMentions(
  guard: PathGuard,
  paths: readonly string[]
): Promise<JobFileText[]> {
  return Promise.all(
    paths.map(async (path): Promise<JobFileText> => {
      const checked = await guard.read(path)
      if (!checked.ok) return { name: path, text: null, reason: checked.reason }
      try {
        return { name: checked.rel, text: await readFile(checked.abs, 'utf8') }
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        return { name: checked.rel, text: null, reason }
      }
    })
  )
}

export interface JobMessageInput {
  locale: Locale
  request: string
  /** Contexto del proyecto ya compuesto (los `.md` activos), o vacío. */
  projectContext: string
  /** Archivos del proyecto (relativos, con `/`); se filtran a las carpetas permitidas. */
  files: readonly string[]
  allowedDirs: readonly string[]
  mentions: readonly JobFileText[]
  attachments: readonly JobFileText[]
  /** Tamaño del contexto del modelo. */
  contextTokens: number
  /** Límite de respuesta del cerebro: lo que se le reserva sale del límite de trabajo. */
  maxOutputTokens: number
  /** Tokens del prompt de sistema, que también cuentan en el presupuesto. */
  systemTokens: number
}

export interface JobMessage {
  text: string
  tokens: number
  /** Qué se ha recortado para que quepa. */
  cuts: { kind: 'context' | 'mention' | 'attachment'; name: string }[]
}

function numbered(text: string): { body: string; total: number; shown: number } {
  const all = text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n')
  const shown = Math.min(all.length, MENTION_LINES)
  const body = all
    .slice(0, shown)
    .map((line, i) => `${String(i + 1).padStart(6)}\t${line}`)
    .join('\n')
  return { body, total: all.length, shown }
}

/** Recorta por el final de una línea, para no dejar media. */
function cutAt(text: string, chars: number): string {
  if (text.length <= chars) return text
  const slice = text.slice(0, Math.max(0, chars))
  const newline = slice.lastIndexOf('\n')
  return newline > 0 ? slice.slice(0, newline) : slice
}

/** Primera línea de `body` (numerada desde 1) que no entra en `cut`. */
function firstMissing(body: string, cut: string): number {
  const kept = cut.split('\n').length
  return body[cut.length] === '\n' ? kept + 1 : kept
}

export function buildJobMessage(input: JobMessageInput): JobMessage {
  const tx = TEXTS[input.locale]
  const cuts: JobMessage['cuts'] = []

  const sections: string[] = [`## ${tx.request}\n\n${input.request.trim()}`]

  const context = input.projectContext.trim()
  if (context) {
    const max = charsFor(PROJECT_CONTEXT_TOKENS)
    const cut = context.length > max
    if (cut) cuts.push({ kind: 'context', name: tx.projectContext })
    const body = cut ? `${cutAt(context, max)}\n${tx.contextCut}` : context
    sections.push(`## ${tx.projectContext}\n\n${body}`)
  }

  const tree = allowedTree(input.files, input.allowedDirs)
  const treeDirs = isWholeProject(input.allowedDirs)
    ? './'
    : dirList(input.allowedDirs) || tx.treeEmpty
  const treeBody =
    tree.length === 0
      ? tx.treeEmpty
      : tree.slice(0, TREE_MAX).join('\n') +
        (tree.length > TREE_MAX ? `\n${tx.more(tree.length - TREE_MAX)}` : '')
  sections.push(`## ${tx.tree(treeDirs)}\n\n${treeBody}`)

  // Lo que queda del presupuesto se reparte entre los mencionados y después los adjuntos: si no
  // cabe todo, pierden primero los adjuntos.
  const fixed = sections.join('\n\n')
  const start = workLimit(input.contextTokens, input.maxOutputTokens) * START_BUDGET
  let room = charsFor(start - input.systemTokens) - fixed.length - 200

  const block = (
    kind: 'mention' | 'attachment',
    file: JobFileText,
    heading: string
  ): string | null => {
    if (file.text === null) return `### ${heading}\n\n${tx.unreadable(file.reason ?? '')}`
    let body: string
    let note = ''
    if (kind === 'mention') {
      const view = numbered(file.text)
      body = view.body
      if (view.shown < view.total) note = tx.partsCut(file.name, view.shown + 1)
    } else {
      body = file.text.trim()
    }
    const fence = body.includes('```') ? '````' : '```'
    const frame = `### ${heading}\n\n${fence}\n${fence}` + (note ? `\n${note}` : '')
    const reserve = Math.max(tx.budgetCut.length, tx.partsCut(file.name, 999_999).length) + 2
    const available = room - frame.length - reserve
    if (available < 200) {
      cuts.push({ kind, name: file.name })
      return null
    }
    if (body.length > available) {
      cuts.push({ kind, name: file.name })
      const cut = cutAt(body, available)
      note = kind === 'mention' ? tx.partsCut(file.name, firstMissing(body, cut)) : tx.budgetCut
      body = cut
    }
    const text = `### ${heading}\n\n${fence}\n${body}\n${fence}` + (note ? `\n${note}` : '')
    room -= text.length + 2
    return text
  }

  const mentioned = input.mentions
    .map((file) => block('mention', file, tx.file(file.name)))
    .filter((text): text is string => text !== null)
  if (mentioned.length > 0) sections.push(`## ${tx.mentioned}\n\n${mentioned.join('\n\n')}`)

  const attached = input.attachments
    .map((file) => block('attachment', file, tx.attachment(file.name)))
    .filter((text): text is string => text !== null)
  if (attached.length > 0) sections.push(`## ${tx.attachments}\n\n${attached.join('\n\n')}`)

  const text = sections.join('\n\n')
  return { text, tokens: estimateTokens(text), cuts }
}

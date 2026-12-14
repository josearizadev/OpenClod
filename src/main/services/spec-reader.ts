import type { SpecStage, SpecTask, SpecView, StageState } from '../../shared/spec'

/**
 * Lector de una spec del modo SDD. Puro: recibe el texto de los tres documentos (o nada si el
 * archivo no existe) y devuelve lo que se pinta. Nunca lanza: lo que no entiende lo ignora.
 */

export interface SpecFiles {
  requirements?: string
  design?: string
  tasks?: string
}

/** Líneas que se recorren como mucho de cada documento. */
const MAX_LINES = 5000
/** Líneas del principio donde se busca la línea «Estado». */
const STATE_LINES = 15

const STATE_LINE = /^>\s*\*\*(?:Estado|Status):?\*\*:?\s*(.+)$/i
const TASK_LINE = /^[-*]\s+\[( |x|X)\]\s+(?:\*\*)?(\d+(?:\.\d+)*)\.?(?:\*\*)?\s*(.*)$/
const BLOCK_LINE = /^##\s+(.+?)\s*#*\s*$/

const DONE =
  /\b(hech[oa]s?|implementad[oa]s?|terminad[oa]s?|completad[oa]s?|done|completed?|finished|implemented)\b/i
const DRAFT = /\b(borrador|draft|pendiente de aprobaci[oó]n|pending)\b/i
const APPROVED = /\b(aprobad[oa]s?|approved)\b|✅/i

function lines(text: string): string[] {
  return text.split(/\r?\n/, MAX_LINES)
}

/** Estado de un documento según su línea «Estado»; sin línea, `written`. */
export function stateOf(text: string): { state: StageState; label?: string } {
  for (const line of lines(text).slice(0, STATE_LINES)) {
    const match = STATE_LINE.exec(line.trim())
    if (!match?.[1]) continue
    // Lo que sigue a « · **Otro:**» ya no es el estado.
    const raw = match[1].split(/\s+·\s+\*\*/)[0] ?? ''
    const label = raw.replace(/^[^\p{L}\p{N}]+/u, '').trim()
    const state: StageState = DONE.test(raw)
      ? 'done'
      : DRAFT.test(raw)
        ? 'draft'
        : APPROVED.test(raw)
          ? 'approved'
          : 'written'
    return label ? { state, label } : { state }
  }
  return { state: 'written' }
}

/** Título: el primer `# ` de los requisitos sin «Fase N —» ni «· Requisitos»; si no, la carpeta. */
export function titleOf(dir: string, requirements: string | undefined): string {
  for (const line of requirements === undefined ? [] : lines(requirements)) {
    const match = /^#\s+(.+?)\s*#*\s*$/.exec(line)
    if (!match?.[1]) continue
    const title = match[1]
      .replace(/^(?:Fase|Phase)\s+\d+\s*[—–-]\s*/i, '')
      .replace(/\s*·\s*(?:Requisitos|Requirements)\s*$/i, '')
      .trim()
    if (title) return title
    break
  }
  const name = dir.split('/').pop() ?? dir
  const words = name
    .replace(/^\d+[-_]?/, '')
    .replace(/[-_]+/g, ' ')
    .trim()
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : name
}

/** Título de una tarea sin negritas ni la referencia a requisitos del final. */
function cleanTitle(raw: string): string {
  return raw
    .replace(/\*\*/g, '')
    .replace(/\s*_Req:[^_]*_\s*$/i, '')
    .replace(/\s*\(R\d[^)]*\)\s*$/, '')
    .trim()
}

/** Tareas de `tasks.md` (casillas de primer nivel con número) y sus bloques `##`. */
export function tasksOf(text: string): { blocks: string[]; tasks: SpecTask[] } {
  const headings: string[] = []
  const found: (SpecTask & { heading: number })[] = []
  const seen = new Set<string>()
  lines(text).forEach((line, index) => {
    const block = BLOCK_LINE.exec(line)
    if (block?.[1]) {
      headings.push(block[1])
      return
    }
    const task = TASK_LINE.exec(line)
    if (!task?.[2] || seen.has(task[2])) return
    seen.add(task[2])
    found.push({
      n: task[2],
      title: cleanTitle(task[3] ?? ''),
      done: task[1] !== ' ',
      block: -1,
      line: index + 1,
      heading: headings.length - 1
    })
  })
  // Solo cuentan los bloques que tienen tareas.
  const used = [...new Set(found.map((t) => t.heading).filter((h) => h >= 0))]
  const blocks = used.map((h) => headings[h] ?? '')
  const tasks = found.map(({ heading, ...task }) => ({ ...task, block: used.indexOf(heading) }))
  return { blocks, tasks }
}

function documentStage(
  key: 'requirements' | 'design' | 'tasks',
  dir: string,
  text: string | undefined
): SpecStage {
  if (text === undefined) return { key, state: 'pending' }
  return { key, ...stateOf(text), file: `${dir}/${key}.md` }
}

/** Vista de la spec de `dir` (relativa a la carpeta del proyecto) a partir de sus documentos. */
export function readSpec(dir: string, files: SpecFiles, missing = false): SpecView {
  const { blocks, tasks } =
    files.tasks === undefined ? { blocks: [], tasks: [] } : tasksOf(files.tasks)
  const done = tasks.filter((t) => t.done).length
  const implementation: StageState =
    done === 0 ? 'pending' : done === tasks.length ? 'done' : 'in-progress'
  return {
    dir,
    title: titleOf(dir, files.requirements),
    stages: [
      documentStage('requirements', dir, files.requirements),
      documentStage('design', dir, files.design),
      documentStage('tasks', dir, files.tasks),
      { key: 'implementation', state: implementation }
    ],
    blocks,
    tasks,
    tasksUnreadable: files.tasks !== undefined && tasks.length === 0,
    missing
  }
}

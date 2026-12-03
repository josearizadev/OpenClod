import type Database from 'better-sqlite3'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { openIndex } from '../../src/main/services/index-schema'
import { runPass } from '../../src/main/services/indexer'
import { compileQuery, search, snippetParts } from '../../src/main/services/search-query'
import { normalizeForSearch, splitMatches, type SearchQuery } from '../../src/shared/search'
import type { Project, SessionFolder, SessionMeta } from '../../src/shared/types'

const quiet = { info: (): void => {}, warn: (): void => {}, error: (): void => {} }

describe('compileQuery', () => {
  it.each([
    ['indice busqueda', '"indice" "busqueda"*', false],
    ['"modo oscuro" tema', '"modo oscuro" "tema"*', false],
    ['"modo oscuro"', '"modo oscuro"', false],
    ['fs.watch', '"fs.watch"*', false],
    ['`runPass()`', '"`runPass()`"*', false],
    ['"sin cerrar', '"sin cerrar"', true],
    ['hola -> mundo', '"hola" "mundo"*', true]
  ])('%s → %s', (text, match, literal) => {
    expect(compileQuery(text)).toMatchObject({ match, literal })
  })

  it('sin tokens o vacía → null', () => {
    expect(compileQuery('"..."')).toBeNull()
    expect(compileQuery('  ')).toBeNull()
    expect(compileQuery('-> ()')).toBeNull()
  })

  it('escapa comillas internas: nunca sintaxis FTS del usuario', () => {
    expect(compileQuery('a"b"c')?.match).toBe('"a""b""c"*')
    expect(compileQuery('NEAR(x y) OR z')?.match).toBe('"NEAR(x" "y)" "OR" "z"*')
  })
})

describe('fragmentos', () => {
  it('snippetParts parte por las marcas de uso privado', () => {
    expect(snippetParts('…la \uE000búsqueda\uE001 global')).toEqual([
      { text: '…la ', match: false },
      { text: 'búsqueda', match: true },
      { text: ' global', match: false }
    ])
  })

  it('splitMatches respeta tildes descompuestas', () => {
    const text = 'Indexación y busque\u0301da'
    expect(splitMatches(text, ['busqueda']).filter((p) => p.match)).toEqual([
      { text: 'busque\u0301da', match: true }
    ])
    expect(normalizeForSearch('ÍNDICE')).toBe('indice')
  })
})

// --- Búsqueda sobre un índice real de sesiones sintéticas -------------------------------------

const A = '00000000-0000-4000-8000-00000000000a'
const B = '00000000-0000-4000-8000-00000000000b'
const C = '00000000-0000-4000-8000-00000000000c'
const HIDDEN = '00000000-0000-4000-8000-00000000000d'

const user = (uuid: string, text: string, cwd: string, ts: string): Record<string, unknown> => ({
  type: 'user',
  uuid,
  timestamp: ts,
  cwd,
  message: { role: 'user', content: text }
})
const assistant = (
  uuid: string,
  text: string,
  cwd: string,
  ts: string
): Record<string, unknown> => ({
  type: 'assistant',
  uuid,
  timestamp: ts,
  cwd,
  requestId: `req-${uuid}`,
  message: {
    id: `msg-${uuid}`,
    role: 'assistant',
    model: 'claude-opus-5-5',
    content: [{ type: 'text', text }],
    usage: { input_tokens: 1, output_tokens: 1 }
  }
})

const projects: Project[] = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    path: 'Z:\\web\\uno',
    name: 'uno',
    addedAt: '',
    lastOpenedAt: ''
  },
  {
    id: '22222222-2222-4222-8222-222222222222',
    path: 'Z:\\web\\dos',
    name: 'dos',
    addedAt: '',
    lastOpenedAt: ''
  }
]
let db: Database.Database
let root: string

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'bitacora-search-'))
  const write = (folder: string, id: string, lines: Record<string, unknown>[]): void => {
    const dir = join(root, 'claude', 'projects', folder)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, `${id}.jsonl`), lines.map((l) => JSON.stringify(l) + '\n').join(''))
  }
  const uno = 'Z:\\web\\uno'
  const dos = 'Z:\\web\\dos'
  const first = [
    user('a1', 'Explícame la búsqueda del índice', uno, '2026-10-01T10:00:00Z'),
    assistant('a2', 'La búsqueda usa FTS5 con runPass()', uno, '2026-10-01T10:00:05Z')
  ]
  // A continúa en B: B copia las líneas de A (lo heredado se cuenta una vez).
  write('Z--web-uno', A, [
    ...first,
    {
      type: 'continued-in',
      timestamp: '2026-10-01T10:01:00Z',
      sessionId: A,
      continuedInSessionId: B
    }
  ])
  write('Z--web-uno', B, [
    ...first,
    user('b1', 'Ahora el modo oscuro', uno, '2026-10-02T10:00:00Z'),
    assistant('b2', 'Hecho: modo oscuro con tokens', uno, '2026-10-02T10:00:05Z')
  ])
  write('Z--web-dos', C, [
    user('c1', 'Configura fs.watch para la búsqueda', dos, '2026-10-03T10:00:00Z'),
    assistant('c2', 'Uso <b>chokidar</b> en lugar de fs.watch', dos, '2026-10-03T10:00:05Z')
  ])
  write('Z--web-dos', HIDDEN, [
    user('d1', 'Búsqueda secreta', dos, '2026-10-04T10:00:00Z'),
    assistant('d2', 'Vale', dos, '2026-10-04T10:00:05Z')
  ])
  const opened = openIndex(join(root, 'bitacora.db'), quiet)
  if (!opened.ok) throw new Error(opened.error)
  db = opened.db
  await runPass(db, join(root, 'claude'), quiet)
})

const meta: Record<string, SessionMeta> = {
  [HIDDEN]: { hidden: true, updatedAt: '' },
  [C]: { title: 'Vigilancia con chokidar', updatedAt: '' }
}

function run(text: string, extra: Partial<SearchQuery> = {}): ReturnType<typeof search> {
  return search(
    db,
    { projects, sessionMeta: meta },
    { text, scope: 'all', author: 'all', sort: 'relevance', includeHidden: false, ...extra }
  )
}

describe('search', () => {
  it('sin tildes encuentra con tildes; lo heredado se cuenta una vez', () => {
    const result = run('busqueda')
    const ids = result.groups.map((g) => g.entryId)
    expect(ids).toContain(B)
    expect(ids).not.toContain(A)
    const chain = result.groups.find((g) => g.entryId === B)
    expect(chain?.hitCount).toBe(2)
    expect(chain?.projectName).toBe('uno')
    // Oculta fuera; con includeHidden, dentro.
    expect(ids).not.toContain(HIDDEN)
    expect(run('busqueda', { includeHidden: true }).groups.map((g) => g.entryId)).toContain(HIDDEN)
  })

  it('autor y ámbito', () => {
    expect(run('fs.watch', { author: 'user' }).total).toBe(1)
    expect(run('fs.watch', { author: 'assistant' }).groups[0]?.hits[0]?.role).toBe('assistant')
    const scoped = run('busqueda', { scope: 'project', projectId: projects[1]?.id })
    expect(scoped.groups.map((g) => g.entryId)).toEqual([C])
    expect(scoped.groups[0]?.projectName).toBeUndefined()
  })

  it('prefijo, frases y código', () => {
    expect(run('indi').total).toBeGreaterThan(0)
    expect(run('"modo oscuro"').groups.map((g) => g.entryId)).toEqual([B])
    expect(run('`runPass()`').total).toBe(1)
    expect(run('"oscuro modo"').total).toBe(0)
  })

  it('títulos propios cuentan y suben al principio', () => {
    const result = run('vigilancia')
    expect(result.groups[0]?.entryId).toBe(C)
    expect(result.groups[0]?.titleMatch?.some((p) => p.match)).toBe(true)
    expect(result.groups[0]?.hitCount).toBe(0)
  })

  it('fragmentos como texto, nunca HTML; consultas raras no fallan', () => {
    const hit = run('chokidar').groups[0]?.hits[0]
    const joined = hit?.snippet.map((p) => p.text).join('')
    expect(joined).toContain('<b>')
    expect(hit?.snippet.some((p) => p.match && normalizeForSearch(p.text) === 'chokidar')).toBe(
      true
    )
    expect(run('"...').groups).toEqual([])
    expect(run('NEAR(').total).toBe(0)
    expect(run('-> ()').literal).toBe(true)
  })

  it('orden por fecha', () => {
    const result = run('busqueda', { sort: 'date' })
    expect(result.groups.map((g) => g.entryId)).toEqual([C, B])
  })
})

process.on('exit', () => {
  try {
    db?.close()
    rmSync(root, { recursive: true, force: true })
  } catch {
    // Limpieza.
  }
})

describe('carpetas en la búsqueda', () => {
  const dos = projects[1]!.id
  const folders: SessionFolder[] = [
    {
      id: 'f0000000-0000-4000-8000-000000000001',
      projectId: dos,
      name: 'Vigilancia de archivos',
      context: '',
      createdAt: '',
      icon: 'shield'
    },
    {
      id: 'f0000000-0000-4000-8000-000000000002',
      projectId: projects[0]!.id,
      name: 'Búsqueda global',
      context: '',
      createdAt: ''
    },
    {
      id: 'f0000000-0000-4000-8000-000000000003',
      projectId: '99999999-9999-4999-8999-999999999999',
      name: 'Búsqueda huérfana',
      context: '',
      createdAt: ''
    }
  ]
  const withFolder: Record<string, SessionMeta> = {
    ...meta,
    [C]: { ...meta[C]!, folderId: folders[0]!.id },
    // La carpeta es de otro proyecto: no se indica.
    [A]: { folderId: folders[0]!.id, updatedAt: '' }
  }
  const find = (text: string, extra: Partial<SearchQuery> = {}): ReturnType<typeof search> =>
    search(
      db,
      { projects, sessionMeta: withFolder, folders },
      { text, scope: 'all', author: 'all', sort: 'relevance', includeHidden: false, ...extra }
    )

  it('carpetas por nombre (sin tildes), solo de proyectos importados y en el ámbito', () => {
    const all = find('busqueda')
    expect(all.folders.map((f) => f.name)).toEqual(['Búsqueda global'])
    expect(all.folders[0]).toMatchObject({ projectName: 'uno' })
    expect(all.folders[0]?.nameMatch.some((p) => p.match)).toBe(true)
    const scoped = find('vigilancia', { scope: 'project', projectId: dos })
    expect(scoped.folders).toEqual([
      expect.objectContaining({ name: 'Vigilancia de archivos', icon: 'shield' })
    ])
    expect(scoped.folders[0]?.projectName).toBeUndefined()
    expect(find('busqueda', { scope: 'project', projectId: dos }).folders).toEqual([])
  })

  it('los resultados de sesiones indican su carpeta si es de su proyecto', () => {
    const result = find('busqueda')
    expect(result.groups.find((g) => g.entryId === C)?.folderName).toBe('Vigilancia de archivos')
    expect(result.groups.find((g) => g.entryId === B)?.folderName).toBeUndefined()
  })
})

describe('etiquetas y carpetas archivadas en la búsqueda', () => {
  const uno = projects[0]!.id
  const folders: SessionFolder[] = [
    {
      id: 'f0000000-0000-4000-8000-000000000011',
      projectId: uno,
      name: 'Migración del login',
      context: '',
      createdAt: '',
      tags: ['Backend', 'Autenticación', 'urgente']
    },
    {
      id: 'f0000000-0000-4000-8000-000000000012',
      projectId: uno,
      name: 'Rediseño',
      context: '',
      createdAt: '',
      tags: ['frontend'],
      archived: true
    }
  ]
  const find = (text: string): ReturnType<typeof search> =>
    search(
      db,
      { projects, sessionMeta: meta, folders },
      { text, scope: 'all', author: 'all', sort: 'relevance', includeHidden: false }
    )

  it('encuentra por etiqueta, sin tildes, y resalta solo las que coinciden', () => {
    const [hit] = find('autenticacion').folders
    expect(hit).toMatchObject({ name: 'Migración del login', tags: folders[0]!.tags })
    expect(hit?.nameMatch.some((p) => p.match)).toBe(false)
    expect(hit?.tagMatches).toEqual([[{ text: 'Autenticación', match: true }]])
  })

  it('cada término vale en el nombre o en una etiqueta', () => {
    const [hit] = find('login backend').folders
    expect(hit?.name).toBe('Migración del login')
    expect(hit?.nameMatch.some((p) => p.match)).toBe(true)
    expect(hit?.tagMatches).toHaveLength(1)
    expect(find('login frontend').folders).toEqual([])
    // Solo por el nombre: sin `tagMatches`.
    expect(find('migracion').folders[0]?.tagMatches).toBeUndefined()
  })

  it('incluye las archivadas, marcadas', () => {
    expect(find('frontend').folders).toEqual([
      expect.objectContaining({ name: 'Rediseño', archived: true })
    ])
    expect(find('backend').folders[0]?.archived).toBeUndefined()
  })
})

describe('etiquetas de sesiones en la búsqueda', () => {
  const tagged: Record<string, SessionMeta> = {
    ...meta,
    [C]: { title: 'Vigilancia con chokidar', tags: ['Ficheros', 'Rendimiento'], updatedAt: '' }
  }
  const find = (text: string): ReturnType<typeof search> =>
    search(
      db,
      { projects, sessionMeta: tagged },
      { text, scope: 'all', author: 'all', sort: 'relevance', includeHidden: false }
    )

  it('encuentra por etiqueta sola y resalta solo la que coincide', () => {
    const group = find('ficheros').groups.find((g) => g.entryId === C)
    expect(group).toBeDefined()
    expect(group?.titleMatch).toBeNull()
    expect(group?.tags).toEqual(['Ficheros', 'Rendimiento'])
    expect(group?.tagMatches).toEqual([[{ text: 'Ficheros', match: true }]])
  })

  it('cada término vale en el título o en una etiqueta', () => {
    const group = find('vigilancia rendimiento').groups.find((g) => g.entryId === C)
    expect(group?.titleMatch?.some((p) => p.match)).toBe(true)
    expect(group?.tagMatches).toHaveLength(1)
    expect(find('vigilancia frontend').groups.map((g) => g.entryId)).not.toContain(C)
    // Solo por el título: sin `tagMatches`.
    expect(find('vigilancia').groups[0]?.tagMatches).toBeUndefined()
  })
})

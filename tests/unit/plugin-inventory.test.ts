import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  INVENTORY_ENTRIES_MAX,
  INVENTORY_FILE_MAX,
  readInventory
} from '../../src/main/services/plugins/plugin-inventory'

const FIXTURES = join(__dirname, '../fixtures/plugins')

let tmp: string

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'plugin-inventory-'))
})

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true })
})

function write(path: string, content: string | object): void {
  const abs = join(tmp, path)
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(abs, typeof content === 'string' ? content : JSON.stringify(content))
}

describe('readInventory', () => {
  it('lee comandos, skills, agentes y hooks de hookify', async () => {
    const dir = join(FIXTURES, 'plugin-dir')
    expect(await readInventory(dir, dir)).toEqual({
      commands: ['configure', 'help', 'hookify', 'list'],
      skills: ['writing-rules'],
      agents: ['conversation-analyzer'],
      hooks: ['PreToolUse', 'PostToolUse', 'Stop', 'UserPromptSubmit'],
      mcpServers: [],
      lsp: false,
      known: true
    })
  })

  it('lee los nombres de los servidores MCP de context7', async () => {
    const dir = join(FIXTURES, 'plugin-dir-mcp')
    const res = await readInventory(dir, dir)
    expect(res.mcpServers).toEqual(['context7'])
    expect(JSON.stringify(res)).not.toContain('mcp.context7.com')
  })

  it('acepta una carpeta de plugin dentro de la raíz del marketplace', async () => {
    const res = await readInventory(join(FIXTURES, 'plugin-dir'), FIXTURES)
    expect(res.known).toBe(true)
    expect(res.agents).toEqual(['conversation-analyzer'])
  })

  it('nunca copia env, args, headers ni comandos', async () => {
    write('p/.mcp.json', {
      mcpServers: {
        api: { command: 'node', args: ['--token', 'arg-secreto'], env: { API_KEY: 'env-secreto' } },
        web: { type: 'http', url: 'https://x', headers: { Authorization: 'cabecera-secreta' } }
      }
    })
    write('p/hooks/hooks.json', {
      hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'comando-secreto' }] }] }
    })
    const res = await readInventory(join(tmp, 'p'), tmp)
    expect(res.mcpServers).toEqual(['api', 'web'])
    expect(res.hooks).toEqual(['SessionStart'])
    expect(JSON.stringify(res)).not.toMatch(/secret/)
  })

  it('lee un .mcp.json sin envolver en mcpServers', async () => {
    write('p/.mcp.json', { uno: { command: 'x' }, dos: { url: 'https://y' }, nota: 'texto' })
    expect((await readInventory(join(tmp, 'p'), tmp)).mcpServers).toEqual(['uno', 'dos'])
  })

  it('suma lo que declara el manifiesto: rutas y objetos en línea', async () => {
    write('p/.claude-plugin/plugin.json', {
      name: 'p',
      commands: ['./extra/uno.md', './mas'],
      agents: './equipo',
      skills: './habilidades/sola',
      hooks: { Stop: [{ hooks: [] }] },
      mcpServers: ['./servidores.json', { enlinea: { command: 'x' } }],
      lspServers: { ts: { command: 'tsserver' } }
    })
    write('p/commands/base.md', '#')
    write('p/extra/uno.md', '#')
    write('p/extra/ignorado.md', '#')
    write('p/mas/dos.md', '#')
    write('p/mas/notas.txt', 'x')
    write('p/equipo/revisor.md', '#')
    write('p/habilidades/sola/SKILL.md', '#')
    write('p/skills/sin-skill/README.md', '#')
    write('p/servidores.json', { mcpServers: { remoto: { url: 'https://z' } } })
    expect(await readInventory(join(tmp, 'p'), tmp)).toEqual({
      commands: ['base', 'dos', 'uno'],
      skills: ['sola'],
      agents: ['revisor'],
      hooks: ['Stop'],
      mcpServers: ['remoto', 'enlinea'],
      lsp: true,
      known: true
    })
  })

  it('ignora las rutas del manifiesto que se salen de la raíz con ..', async () => {
    write('fuera/commands/robado.md', '#')
    write('fuera/mcp.json', { mcpServers: { robado: {} } })
    write('raiz/p/.claude-plugin/plugin.json', {
      commands: '../../fuera/commands',
      mcpServers: '../../fuera/mcp.json'
    })
    const res = await readInventory(join(tmp, 'raiz/p'), join(tmp, 'raiz'))
    expect(res.known).toBe(true)
    expect(res.commands).toEqual([])
    expect(res.mcpServers).toEqual([])
  })

  it('ignora los enlaces que apuntan fuera de la raíz', async () => {
    write('fuera/robado.md', '#')
    write('fuera/.mcp.json', { mcpServers: { robado: {} } })
    write('raiz/p/agents/propio.md', '#')
    // Una unión de carpetas no pide permisos de administrador en Windows.
    symlinkSync(join(tmp, 'fuera'), join(tmp, 'raiz/p/commands'), 'junction')
    symlinkSync(join(tmp, 'fuera'), join(tmp, 'raiz/p/agents/enlace'), 'junction')
    const res = await readInventory(join(tmp, 'raiz/p'), join(tmp, 'raiz'))
    expect(res.commands).toEqual([])
    expect(res.agents).toEqual(['propio'])
    expect(res.mcpServers).toEqual([])
  })

  it('no lee una carpeta de plugin fuera de la raíz', async () => {
    write('fuera/commands/x.md', '#')
    mkdirSync(join(tmp, 'raiz'))
    expect(await readInventory(join(tmp, 'fuera'), join(tmp, 'raiz'))).toMatchObject({
      known: false,
      commands: []
    })
    expect(await readInventory(join(tmp, 'raiz/../fuera'), join(tmp, 'raiz'))).toMatchObject({
      known: false
    })
  })

  it('carpeta que no existe → no se sabe', async () => {
    const res = await readInventory(join(tmp, 'no-existe'), tmp)
    expect(res).toMatchObject({ known: false, commands: [], hooks: [] })
  })

  it('omite un JSON enorme y sigue con lo demás', async () => {
    write('p/hooks/hooks.json', { hooks: { Stop: [] }, relleno: 'x'.repeat(INVENTORY_FILE_MAX) })
    write('p/commands/uno.md', '#')
    const res = await readInventory(join(tmp, 'p'), tmp)
    expect(res.hooks).toEqual([])
    expect(res.commands).toEqual(['uno'])
    expect(res.known).toBe(true)
  })

  it('tolera JSON rotos y manifiestos raros', async () => {
    write('p/.claude-plugin/plugin.json', '{ no es json')
    write('p/.mcp.json', '[1, 2]')
    write('p/hooks/hooks.json', { hooks: 'texto' })
    write('p/agents/a.md', '#')
    expect(await readInventory(join(tmp, 'p'), tmp)).toMatchObject({
      agents: ['a'],
      hooks: [],
      mcpServers: [],
      known: true
    })
  })

  it('no lee archivos que no sean JSON aunque los declare el manifiesto', async () => {
    write('p/.env', 'API_KEY=secreto')
    write('p/.claude-plugin/plugin.json', { mcpServers: './.env', hooks: './.env' })
    const res = await readInventory(join(tmp, 'p'), tmp)
    expect(res.mcpServers).toEqual([])
    expect(JSON.stringify(res)).not.toContain('secreto')
  })

  it('mira como mucho INVENTORY_ENTRIES_MAX entradas por carpeta', async () => {
    const dir = join(tmp, 'p/commands')
    mkdirSync(dir, { recursive: true })
    for (let i = 0; i < INVENTORY_ENTRIES_MAX + 20; i++) {
      writeFileSync(join(dir, `c${String(i).padStart(4, '0')}.md`), '#')
    }
    const res = await readInventory(join(tmp, 'p'), tmp)
    expect(res.commands).toHaveLength(INVENTORY_ENTRIES_MAX)
  })
})

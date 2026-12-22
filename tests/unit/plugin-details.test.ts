import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseDetailsText } from '../../src/main/services/plugins/plugin-details'

const DIR = join(__dirname, '../fixtures/plugins')
const fixture = (name: string): string => readFileSync(join(DIR, name), 'utf8')

describe('parseDetailsText', () => {
  it('lee skills, agentes, hooks y tokens de hookify', () => {
    expect(parseDetailsText(fixture('details-hookify.txt'))).toEqual({
      tokens: 218,
      skills: ['configure', 'help', 'hookify', 'list', 'writing-rules'],
      agents: ['conversation-analyzer'],
      hooks: ['PreToolUse', 'PostToolUse', 'Stop', 'UserPromptSubmit'],
      mcpServers: [],
      lspServers: []
    })
  })

  it('lee un plugin con muchos agentes', () => {
    const res = parseDetailsText(fixture('details-skills-hooks.txt'))
    expect(res.tokens).toBe(1525)
    expect(res.skills).toHaveLength(6)
    expect(res.agents).toHaveLength(17)
    expect(res.hooks).toContain('PermissionRequest')
    expect(res.hooks).not.toContain(expect.stringContaining('harness'))
  })

  it('lee los servidores MCP sin la nota final', () => {
    const res = parseDetailsText(fixture('details-mcp.txt'))
    expect(res).toMatchObject({ tokens: 0, mcpServers: ['context7'], skills: [] })
  })

  it('con CRLF da lo mismo', () => {
    const text = fixture('details-hookify.txt')
    expect(parseDetailsText(text.replace(/\r?\n/g, '\r\n'))).toEqual(parseDetailsText(text))
  })

  it('texto vacío, desconocido o que no es texto → vacío', () => {
    expect(parseDetailsText('')).toEqual({})
    expect(parseDetailsText('Error: plugin not found\nUsage: claude plugin details')).toEqual({})
    expect(parseDetailsText(undefined)).toEqual({})
    expect(parseDetailsText({ tokens: 1 })).toEqual({})
  })

  it('tolera tokens en miles, secciones raras y caracteres de control', () => {
    const res = parseDetailsText(
      [
        '  Always-on:   ~1.3k tok',
        '  Gadgets (2)  a, b',
        '  Commands (2)  uno, do\u001bs',
        '  Skills (1)  uno'
      ].join('\n')
    )
    expect(res).toEqual({ tokens: 1300, skills: ['uno', 'do s'] })
  })
})

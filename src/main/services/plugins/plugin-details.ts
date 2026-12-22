import { PLUGIN_NAME_MAX } from '../../../shared/plugins'
import { cleanText } from './plugin-parse'

/**
 * Texto de `claude plugin details <id>` (no tiene `--json`). Tolerante: busca las líneas de
 * sección conocidas y el coste fijo en tokens; lo que no reconoce lo ignora.
 */
export interface PluginDetails {
  tokens?: number
  /** Los `commands/*.md` cuentan aquí como skills. */
  skills?: string[]
  agents?: string[]
  hooks?: string[]
  mcpServers?: string[]
  lspServers?: string[]
}

const NAMES_MAX = 500

const SECTIONS: Record<string, Exclude<keyof PluginDetails, 'tokens'>> = {
  skills: 'skills',
  commands: 'skills',
  agents: 'agents',
  hooks: 'hooks',
  'mcp servers': 'mcpServers',
  'lsp servers': 'lspServers'
}

// «  Skills (5)  configure, help, hookify  (nota opcional)»
const SECTION_LINE = /^\s*([A-Za-z][A-Za-z ]*?)\s*\((\d+)\)(.*)$/
// «  Always-on:   ~1525 tok   added to every session»
const TOKENS_LINE = /^\s*Always-on:\s*[~<]?\s*([\d.,]+)\s*(k)?\s*tok\b/i

function names(rest: string): string[] {
  // Quita la nota final entre paréntesis («(harness-only — …)»).
  const list = rest.replace(/\s{2,}\(.*\)\s*$/, '').trim()
  if (!list) return []
  const out: string[] = []
  for (const part of list.split(',')) {
    const name = cleanText(part, PLUGIN_NAME_MAX)
    if (name && !out.includes(name)) out.push(name)
    if (out.length >= NAMES_MAX) break
  }
  return out
}

function tokens(value: string, kilo: boolean): number | undefined {
  const n = Number(value.replace(/,/g, ''))
  if (!Number.isFinite(n) || n < 0) return undefined
  return Math.round(kilo ? n * 1000 : n)
}

export function parseDetailsText(text: unknown): PluginDetails {
  const out: PluginDetails = {}
  if (typeof text !== 'string') return out
  for (const line of text.split(/\r?\n/)) {
    const tok = TOKENS_LINE.exec(line)
    if (tok) {
      if (out.tokens === undefined) {
        const value = tokens(tok[1]!, tok[2] !== undefined)
        if (value !== undefined) out.tokens = value
      }
      continue
    }
    const section = SECTION_LINE.exec(line)
    if (!section) continue
    const key = SECTIONS[section[1]!.toLowerCase()]
    if (!key) continue
    out[key] = [...new Set([...(out[key] ?? []), ...names(section[3]!)])].slice(0, NAMES_MAX)
  }
  return out
}

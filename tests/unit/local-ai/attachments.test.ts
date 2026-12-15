import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CreateJobInputSchema, type CreateJobRequest } from '../../../src/shared/local-ai'
import { resolveAttachments } from '../../../src/main/services/local-ai/attachments'

const PROJECT = '11111111-1111-4111-8111-111111111111'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function setup(): { base: string; claude: string } {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'openclod-adjuntos-')))
  dirs.push(base)
  const claude = join(base, '.claude')
  mkdirSync(claude)
  writeFileSync(join(base, 'notas.md'), '# Notas\n')
  writeFileSync(join(base, '.env'), 'CLAVE=1\n')
  writeFileSync(join(base, 'foto.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 1]))
  writeFileSync(join(claude, 'settings.json'), '{}')
  writeFileSync(join(base, 'grande.txt'), 'x'.repeat(150 * 1024))
  return { base, claude }
}

const request = (attachments: unknown[]): CreateJobRequest =>
  CreateJobInputSchema.parse({ projectId: PROJECT, request: 'Haz algo', mentions: [], attachments })

describe('resolveAttachments', () => {
  it('lee el texto de los archivos y deja los que ya traen texto', async () => {
    const { base, claude } = setup()
    const out = await resolveAttachments(
      request([
        { name: 'notas.md', path: join(base, 'notas.md') },
        { name: 'pegado', text: 'hola' }
      ]),
      { claudeDir: claude }
    )
    expect(out.attachments).toEqual([
      { name: 'notas.md', text: '# Notas\n' },
      { name: 'pegado', text: 'hola' }
    ])
  })

  it('rechaza binarios, secretos, la carpeta de Claude Code y lo que no existe', async () => {
    const { base, claude } = setup()
    const one = (file: string): Promise<unknown> =>
      resolveAttachments(request([{ name: file, path: join(base, file) }]), { claudeDir: claude })
    await expect(one('foto.png')).rejects.toThrow(/texto/)
    await expect(one('.env')).rejects.toThrow(/secretos/)
    await expect(one('no-existe.md')).rejects.toThrow(/ya no existe/)
    await expect(one('.claude/settings.json')).rejects.toThrow(/Claude Code/)
    await expect(
      resolveAttachments(request([{ name: 'r', path: 'relativa.md' }]), { claudeDir: claude })
    ).rejects.toThrow(/ruta válida/)
  })

  it('no pasa de 200 KB entre todos', async () => {
    const { base, claude } = setup()
    const big = { name: 'grande.txt', path: join(base, 'grande.txt') }
    await expect(
      resolveAttachments(request([big, { ...big, name: 'otra vez' }]), { claudeDir: claude })
    ).rejects.toThrow(/200 KB/)
  })
})

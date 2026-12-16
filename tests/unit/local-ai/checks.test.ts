import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { CheckCommand } from '../../../src/shared/local-ai'
import {
  confirmedChecks,
  confirmHash,
  feedback,
  feedbackTokens,
  newErrors,
  parseErrors,
  run,
  runChecks,
  reference,
  suggest,
  type CheckRun,
  type RunOutput,
  type Runner
} from '../../../src/main/services/local-ai/checks'
import { estimateTokens } from '../../../src/main/services/local-ai/prompt'

const ROOT = 'C:\\proyecto'
const fixture = (name: string): string =>
  readFileSync(join(__dirname, '../../fixtures/local-ai/checks', name), 'utf8')

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function tempDir(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'openclod-checks-')))
  dirs.push(dir)
  return dir
}

let n = 0
function check(kind: CheckCommand['kind'], extra: Partial<CheckCommand> = {}): CheckCommand {
  n++
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    name: kind,
    command: `npm run ${kind}`,
    timeoutS: 300,
    kind,
    enabled: true,
    ...extra
  }
}

const output = (text: string, exitCode = 1): RunOutput => ({
  exitCode,
  timedOut: false,
  aborted: false,
  output: text,
  durationMs: 10
})

describe('parseErrors con salidas reales', () => {
  it('tsc', () => {
    const errors = parseErrors(fixture('tsc.txt'), ROOT, true)
    expect(errors).toHaveLength(4)
    expect(errors[0]).toMatchObject({
      file: 'src/main/services/paths.ts',
      line: 56,
      code: 'TS2322',
      key: "src/main/services/paths.ts|TS2322|Type 'string' is not assignable to type 'number'."
    })
    expect(errors[1]?.code).toBe('TS2304')
  })

  it('vue-tsc con --pretty y colores', () => {
    const errors = parseErrors(fixture('vue-tsc.txt'), ROOT, true)
    expect(errors.map((e) => [e.file, e.line, e.code])).toEqual([
      ['src/renderer/src/components/files/FilePreview.vue', 3, 'TS2322'],
      ['src/renderer/src/components/files/FilePreview.vue', 3, 'TS6133']
    ])
  })

  it('eslint stylish, con la ruta absoluta pasada a relativa', () => {
    const errors = parseErrors(fixture('eslint.txt'), ROOT, true)
    expect(errors).toHaveLength(5)
    expect(errors[0]).toMatchObject({
      file: 'src/main/services/paths.ts',
      line: 61,
      code: '@typescript-eslint/no-explicit-any',
      message: 'Unexpected any. Specify a different type'
    })
    expect(errors[4]).toMatchObject({
      file: 'src/renderer/src/components/files/FilePreview.vue',
      line: 3,
      code: '@typescript-eslint/no-unused-vars'
    })
  })

  it('vitest: una entrada por test que falla', () => {
    const errors = parseErrors(fixture('vitest.txt'), ROOT, true)
    expect(errors).toHaveLength(2)
    expect(errors[0]).toMatchObject({ file: 'tests/unit/paths.test.ts', code: 'FAIL' })
    expect(errors[0]?.message).toContain('conserva las mayúsculas')
  })

  it('una salida que no se reconoce cuenta como un único bloque si falla', () => {
    expect(parseErrors('algo raro\nmás', ROOT, true)).toEqual([
      expect.objectContaining({ file: null, code: 'output' })
    ])
    expect(parseErrors('algo raro', ROOT, false)).toEqual([])
  })
})

describe('newErrors', () => {
  it.each([
    ['tsc.txt', 'tsc-shifted.txt'],
    ['vue-tsc.txt', 'vue-tsc-shifted.txt'],
    ['eslint.txt', 'eslint-shifted.txt']
  ])('%s con las líneas desplazadas no tiene errores nuevos', (before, after) => {
    const ref = parseErrors(fixture(before), ROOT, true)
    const now = parseErrors(fixture(after), ROOT, true)
    expect(now[0]?.line).not.toBe(ref[0]?.line)
    expect(newErrors(ref, now)).toEqual({ fresh: [], preexisting: ref.length })
  })

  it('un error nuevo sí cuenta, también si repite uno que ya estaba', () => {
    const ref = parseErrors(fixture('tsc.txt'), ROOT, true)
    const extra =
      "src/main/services/paths.ts(80,3): error TS2322: Type 'string' is not assignable to type 'number'.\n" +
      'src/main/otro.ts(1,1): error TS2304: Cannot find name ‘x’.'
    const now = parseErrors(fixture('tsc-shifted.txt') + extra, ROOT, true)
    const { fresh, preexisting } = newErrors(ref, now)
    expect(preexisting).toBe(4)
    expect(fresh.map((e) => [e.file, e.line])).toEqual([
      ['src/main/services/paths.ts', 80],
      ['src/main/otro.ts', 1]
    ])
  })

  it('sin referencia todo es nuevo', () => {
    const now = parseErrors(fixture('tsc.txt'), ROOT, true)
    expect(newErrors(null, now).fresh).toHaveLength(4)
  })
})

describe('suggest', () => {
  const pkg = JSON.stringify({
    scripts: { typecheck: 'tsc', lint: 'eslint .', test: 'vitest run', dev: 'vite' }
  })

  it('npm por defecto', async () => {
    const dir = tempDir()
    writeFileSync(join(dir, 'package.json'), pkg)
    const checks = await suggest(dir)
    expect(checks.map((c) => [c.name, c.command, c.kind])).toEqual([
      ['typecheck', 'npm run typecheck', 'types'],
      ['lint', 'npm run lint', 'lint'],
      ['test', 'npm run test', 'tests']
    ])
    expect(checks.every((c) => c.enabled && c.timeoutS === 300)).toBe(true)
  })

  it('pnpm por su archivo de bloqueo', async () => {
    const dir = tempDir()
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { lint: 'eslint .' } }))
    writeFileSync(join(dir, 'pnpm-lock.yaml'), '')
    expect((await suggest(dir)).map((c) => c.command)).toEqual(['pnpm run lint'])
  })

  it('sin package.json o roto, nada', async () => {
    const dir = tempDir()
    expect(await suggest(dir)).toEqual([])
    writeFileSync(join(dir, 'package.json'), '{')
    expect(await suggest(dir)).toEqual([])
  })
})

describe('confirmación', () => {
  it('el hash cambia al editar un comando y no al desactivar otro ya desactivado', () => {
    const a = check('types')
    const b = check('lint', { enabled: false })
    const hash = confirmHash([a, b])
    expect(confirmHash([{ ...a, command: 'npm run typecheck:node' }, b])).not.toBe(hash)
    expect(confirmHash([a, { ...b, command: 'otro' }])).toBe(hash)
    expect(confirmHash([a, { ...b, enabled: true }])).not.toBe(hash)
  })

  it('solo se ejecutan los comandos confirmados', () => {
    const checks = [check('types'), check('lint', { enabled: false })]
    expect(confirmedChecks(undefined)).toBeNull()
    expect(confirmedChecks({ checks })).toBeNull()
    expect(confirmedChecks({ checks, checksConfirmedHash: 'x' })).toBeNull()
    expect(confirmedChecks({ checks, checksConfirmedHash: confirmHash(checks) })).toEqual([
      checks[0]
    ])
  })
})

describe('run', () => {
  it('recoge la salida y el código', async () => {
    const dir = tempDir()
    writeFileSync(join(dir, 'a.js'), "console.log('hola'); console.error('mal'); process.exit(3)")
    const res = await run(check('other', { command: 'node a.js' }), dir)
    expect(res.exitCode).toBe(3)
    expect(res.timedOut).toBe(false)
    expect(res.output).toContain('hola')
    expect(res.output).toContain('mal')
  })

  it('un comando que no existe falla sin lanzar', async () => {
    const res = await run(check('other', { command: 'comando-que-no-existe-xyz' }), tempDir())
    expect(res.exitCode).not.toBe(0)
  })

  it('al pasarse del tiempo mata el árbol, también el proceso hijo', async () => {
    const dir = tempDir()
    writeFileSync(join(dir, 'nieto.js'), 'setInterval(() => {}, 1000)')
    writeFileSync(
      join(dir, 'padre.js'),
      "const { spawn } = require('node:child_process')\n" +
        "const c = spawn(process.execPath, ['nieto.js'], { stdio: 'ignore' })\n" +
        "console.log('PID ' + c.pid)\n" +
        'setInterval(() => {}, 1000)\n'
    )
    const res = await run(check('other', { command: 'node padre.js' }), dir, { timeoutMs: 1500 })
    expect(res.timedOut).toBe(true)
    expect(res.exitCode).toBeNull()
    const pid = Number(/PID (\d+)/.exec(res.output)?.[1])
    expect(pid).toBeGreaterThan(0)
    let alive = true
    for (let i = 0; i < 20 && alive; i++) {
      try {
        process.kill(pid, 0)
        await new Promise((r) => setTimeout(r, 100))
      } catch {
        alive = false
      }
    }
    expect(alive).toBe(false)
  }, 15_000)

  it('Parar lo corta', async () => {
    const dir = tempDir()
    writeFileSync(join(dir, 'b.js'), 'setInterval(() => {}, 1000)')
    const controller = new AbortController()
    setTimeout(() => controller.abort(), 300)
    const res = await run(check('other', { command: 'node b.js' }), dir, {
      signal: controller.signal
    })
    expect(res.aborted).toBe(true)
  }, 10_000)
})

describe('runChecks', () => {
  function fakeRunner(outputs: Record<string, RunOutput>, calls: string[] = []): Runner {
    return async (c) => {
      calls.push(c.name)
      return outputs[c.name] ?? output('', 0)
    }
  }

  it('orden types → lint → tests → other y sin tests si types trae errores nuevos', async () => {
    const checks = [check('other'), check('tests'), check('lint'), check('types')]
    const calls: string[] = []
    const runs = await runChecks(checks, ROOT, {
      runner: fakeRunner({ types: output(fixture('tsc.txt')) }, calls)
    })
    expect(calls).toEqual(['types', 'lint', 'other'])
    expect(runs[0]?.result).toMatchObject({ name: 'types', ok: false, newErrors: 4 })
    expect(runs[1]?.result).toMatchObject({ ok: true, newErrors: 0 })
  })

  it('con la referencia, los errores que ya estaban no cuentan y los tests sí se pasan', async () => {
    const types = check('types')
    const tests = check('tests')
    const ref = await reference([types, tests], ROOT, {
      runner: fakeRunner({ types: output(fixture('tsc.txt')) })
    })
    expect([...ref.keys()]).toEqual([types.id])
    const calls: string[] = []
    const runs = await runChecks([types, tests], ROOT, {
      reference: ref,
      runner: fakeRunner(
        { types: output(fixture('tsc-shifted.txt')), tests: output(fixture('vitest.txt')) },
        calls
      )
    })
    expect(calls).toEqual(['types', 'tests'])
    expect(runs[0]?.result).toMatchObject({ ok: false, newErrors: 0, preexisting: 4 })
    expect(runs[1]?.result).toMatchObject({ ok: false, newErrors: 2 })
  })

  it('pasarse del tiempo es un fallo nuevo salvo que ya pasara en la referencia', async () => {
    const lint = check('lint')
    const slow: RunOutput = { ...output('', null as unknown as number), timedOut: true }
    const [run1] = await runChecks([lint], ROOT, {
      reference: new Map([[lint.id, []]]),
      runner: fakeRunner({ lint: slow })
    })
    expect(run1?.result).toMatchObject({ ok: false, newErrors: 1 })
    const ref = await reference([lint], ROOT, { runner: fakeRunner({ lint: slow }) })
    const [run2] = await runChecks([lint], ROOT, {
      reference: ref,
      runner: fakeRunner({ lint: slow })
    })
    expect(run2?.result).toMatchObject({ ok: false, newErrors: 0, preexisting: 1 })
  })
})

describe('feedback', () => {
  function runOf(c: CheckCommand, text: string): CheckRun {
    const fresh = parseErrors(text, ROOT, true)
    return {
      check: c,
      fresh,
      timedOut: false,
      output: text,
      result: {
        checkId: c.id,
        name: c.name,
        ok: false,
        durationMs: 1,
        newErrors: fresh.length,
        preexisting: 0,
        output: text
      }
    }
  }

  it('primero los errores de los archivos del encargo', () => {
    const text = feedback(
      [runOf(check('lint'), fixture('eslint.txt'))],
      ['src/renderer/src/components/files/FilePreview.vue'],
      'es'
    )
    const lines = text.split('\n').filter((l) => l.startsWith('- '))
    expect(lines).toHaveLength(5)
    expect(lines[0]).toContain('FilePreview.vue:3')
    expect(text).toContain('Corrige estos errores')
    expect(text).not.toContain('más')
  })

  it('los tests llegan con las líneas FAIL y los primeros errores', () => {
    const text = feedback([runOf(check('tests'), fixture('vitest.txt'))], [], 'en')
    expect(text).toContain('FAIL  tests/unit/paths.test.ts > normalizePath (Windows)')
    expect(text).toContain('AssertionError')
    expect(text).toContain('Fix these errors')
  })

  it('recorta a 3 000 tokens con «… y N más»', () => {
    const many = Array.from(
      { length: 600 },
      (_, i) =>
        `src/a${i}.ts(${i + 1},1): error TS2322: Type 'string' is not assignable to type 'number'.`
    ).join('\n')
    const text = feedback([runOf(check('types'), many)], ['src/a599.ts'], 'es')
    expect(estimateTokens(text)).toBeLessThanOrEqual(3000)
    expect(text.split('\n').find((l) => l.startsWith('- '))).toContain('src/a599.ts')
    const shown = text.split('\n').filter((l) => l.startsWith('- ')).length
    expect(text).toContain(`… y ${600 - shown} más`)

    // Con poca memoria de trabajo, el tope baja al 15 %.
    expect(feedbackTokens(32_768)).toBe(3000)
    expect(feedbackTokens(8192)).toBe(1228)
    const small = feedback([runOf(check('types'), many)], [], 'es', feedbackTokens(8192))
    expect(estimateTokens(small)).toBeLessThanOrEqual(1228)
  })

  it('omite los comandos sin errores nuevos', () => {
    const ok = runOf(check('lint'), fixture('eslint.txt'))
    ok.result.newErrors = 0
    const text = feedback([ok, runOf(check('types'), fixture('tsc.txt'))], [], 'es')
    expect(text).toContain('TS2322')
    expect(text).not.toContain('no-explicit-any')
  })
})

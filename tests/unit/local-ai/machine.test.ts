import { describe, expect, it } from 'vitest'
import {
  createMachineMemory,
  parseNvidiaSmi,
  type SmiRunner
} from '../../../src/main/services/local-ai/machine'

const MIB = 1024 ** 2
const RAM = 64 * 1024 ** 3

function runner(result: string | null | Error): SmiRunner & { args: string[][] } {
  const args: string[][] = []
  const run = Object.assign(
    async (a: string[]) => {
      args.push(a)
      if (result instanceof Error) throw result
      return result
    },
    { args }
  )
  return run
}

describe('parseNvidiaSmi', () => {
  it('una gráfica', () => {
    expect(parseNvidiaSmi('12282\r\n')).toBe(12_282 * MIB)
  })

  it('varias gráficas: la mayor', () => {
    expect(parseNvidiaSmi('8192\n24576\n')).toBe(24_576 * MIB)
  })

  it('salida inesperada → null', () => {
    expect(parseNvidiaSmi('')).toBeNull()
    expect(parseNvidiaSmi('[N/A]\n')).toBeNull()
    expect(parseNvidiaSmi('NVIDIA-SMI has failed because it could not communicate')).toBeNull()
  })
})

describe('createMachineMemory', () => {
  it('lee la gráfica con nvidia-smi y la RAM del sistema', async () => {
    const run = runner('12282\n')
    const memory = createMachineMemory({ run, totalmem: () => RAM })
    expect(await memory()).toEqual({ vramBytes: 12_282 * MIB, ramBytes: RAM })
    expect(run.args).toEqual([['--query-gpu=memory.total', '--format=csv,noheader,nounits']])
  })

  it('la medida se guarda para todo el arranque', async () => {
    const run = runner('12282\n')
    const memory = createMachineMemory({ run, totalmem: () => RAM })
    await memory()
    await memory()
    expect(run.args).toHaveLength(1)
  })

  it('error o tiempo agotado → sin dato de la gráfica', async () => {
    // `runNvidiaSmi` devuelve null cuando execFile falla, también al agotar los 3 s.
    expect(await createMachineMemory({ run: runner(null), totalmem: () => RAM })()).toEqual({
      vramBytes: null,
      ramBytes: RAM
    })
    expect(
      await createMachineMemory({ run: runner(new Error('ENOENT')), totalmem: () => RAM })()
    ).toEqual({ vramBytes: null, ramBytes: RAM })
  })
})

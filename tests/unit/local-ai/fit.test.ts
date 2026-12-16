import { describe, expect, it } from 'vitest'
import { chooseContext } from '../../../src/main/services/local-ai/fit'

const GIB = 1024 ** 3
const MIB = 1024 ** 2

/** El equipo del usuario: RTX 4070 (12 282 MiB) y 64 GB de RAM. */
const MACHINE = { vramBytes: 12_282 * MIB, ramBytes: 64 * GIB }

/** Estimador falso a partir de una tabla en GiB; cuenta las llamadas. */
function estimator(table: Record<number, number | null>): {
  estimate: (n: number) => Promise<number | null>
  calls: number[]
} {
  const calls: number[] = []
  return {
    calls,
    estimate: async (n) => {
      calls.push(n)
      const gib = table[n]
      if (gib === undefined) throw new Error(`estimación no prevista: ${n}`)
      return gib === null ? null : gib * GIB
    }
  }
}

describe('chooseContext', () => {
  it('qwen3-coder-30b no cabe entero en la gráfica: 32k repartido', async () => {
    // 8k 18,6 GiB / 32k 19,53 / 64k 21,2 (lms --estimate-only); 16k entre medias.
    const e = estimator({ 16_384: 19.0, 32_768: 19.53, 65_536: 21.2 })
    expect(await chooseContext(262_144, e.estimate, MACHINE)).toEqual({
      fit: 'slow',
      contextTokens: 32_768
    })
    expect(e.calls).toEqual([16_384, 32_768])
  })

  it('el 14B cabe entero con 16k pero no con 32k', async () => {
    const e = estimator({ 16_384: 10.41, 32_768: 12.9 })
    expect(await chooseContext(40_960, e.estimate, MACHINE)).toEqual({
      fit: 'good',
      contextTokens: 16_384
    })
    expect(e.calls).toEqual([16_384, 32_768])
  })

  it('sube a 64k solo si sigue cabiendo entero, con 3 estimaciones como mucho', async () => {
    const e = estimator({ 16_384: 4, 32_768: 5, 65_536: 7 })
    expect(await chooseContext(131_072, e.estimate, MACHINE)).toEqual({
      fit: 'good',
      contextTokens: 65_536
    })
    expect(e.calls).toHaveLength(3)

    const f = estimator({ 16_384: 4, 32_768: 5, 65_536: 11 })
    expect(await chooseContext(131_072, f.estimate, MACHINE)).toEqual({
      fit: 'good',
      contextTokens: 32_768
    })
  })

  it('nunca pasa del máximo del modelo', async () => {
    const e = estimator({ 16_384: 4, 24_576: 5 })
    expect(await chooseContext(24_576, e.estimate, MACHINE)).toEqual({
      fit: 'good',
      contextTokens: 24_576
    })
    expect(e.calls).toEqual([16_384, 24_576])
  })

  it('con un máximo del modelo por debajo de 16k no cabe, sin estimar', async () => {
    const e = estimator({})
    expect(await chooseContext(8_192, e.estimate, MACHINE)).toEqual({
      fit: 'none',
      contextTokens: null
    })
    expect(e.calls).toEqual([])
  })

  it('repartido solo cabe con 16k', async () => {
    const e = estimator({ 16_384: 40, 32_768: 44 })
    expect(await chooseContext(null, e.estimate, MACHINE)).toEqual({
      fit: 'slow',
      contextTokens: 16_384
    })
  })

  it('ni repartido: no cabe, con una sola estimación', async () => {
    const e = estimator({ 16_384: 50 })
    expect(await chooseContext(null, e.estimate, MACHINE)).toEqual({
      fit: 'none',
      contextTokens: null
    })
    expect(e.calls).toEqual([16_384])
  })

  describe('sin dato de la gráfica', () => {
    const noGpu = { vramBytes: null, ramBytes: 64 * GIB }

    it('lo que cabría entero sale lento, solo por RAM', async () => {
      const e = estimator({ 16_384: 4, 32_768: 5 })
      expect(await chooseContext(null, e.estimate, noGpu)).toEqual({
        fit: 'slow',
        contextTokens: 32_768
      })
    })

    it('lo que no cabe en la mitad de la RAM no cabe', async () => {
      const e = estimator({ 16_384: 19 })
      expect(
        await chooseContext(null, e.estimate, { vramBytes: null, ramBytes: 32 * GIB })
      ).toEqual({ fit: 'none', contextTokens: null })
    })
  })

  it('una estimación null → unknown, con 32k o el máximo del modelo', async () => {
    expect(await chooseContext(null, estimator({ 16_384: null }).estimate, MACHINE)).toEqual({
      fit: 'unknown',
      contextTokens: 32_768
    })
    expect(await chooseContext(20_000, estimator({ 16_384: null }).estimate, MACHINE)).toEqual({
      fit: 'unknown',
      contextTokens: 20_000
    })
    expect(
      await chooseContext(null, estimator({ 16_384: 4, 32_768: null }).estimate, MACHINE)
    ).toEqual({ fit: 'unknown', contextTokens: 32_768 })
  })
})

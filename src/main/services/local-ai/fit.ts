import type { FitInfo } from '../../../shared/local-ai'
import type { MachineMemory } from './machine'

/**
 * Memoria de trabajo con la que se carga un modelo y si cabe en el equipo. El objetivo es 32k;
 * baja a 16k si así cabe entero en la gráfica y sube a 64k solo si con 64k sigue cabiendo entero.
 * Por debajo de 16k no se carga: el modelo «no cabe».
 */

export const CONTEXT_TARGET = 32_768
export const CONTEXT_MIN = 16_384
export const CONTEXT_MAX = 65_536
/** Se deja el 10 % de la gráfica libre. */
const GPU_USE = 0.9
/** Repartido entre gráfica y RAM: como mucho la mitad de la RAM para el modelo. */
const RAM_USE = 0.5

/** Bytes que puede ocupar un modelo repartido entre la gráfica y la RAM. */
export function memoryBudget(machine: MachineMemory): number {
  return (machine.vramBytes === null ? 0 : machine.vramBytes * GPU_USE) + machine.ramBytes * RAM_USE
}

/**
 * Aplica la regla, en este orden: 64k, 32k o 16k enteros en la gráfica (`good`); 32k o 16k
 * repartidos (`slow`); si no, `none`. Las estimaciones se piden de menor a mayor y se para al
 * decidir (como mucho 3). Una estimación `null` → `unknown`, con 32k o el máximo del modelo.
 */
export async function chooseContext(
  maxContext: number | null,
  estimate: (contextTokens: number) => Promise<number | null>,
  machine: MachineMemory
): Promise<FitInfo> {
  const cap = (n: number): number => Math.min(n, maxContext ?? n)
  if (maxContext !== null && maxContext < CONTEXT_MIN) return { fit: 'none', contextTokens: null }

  const gpu = machine.vramBytes === null ? null : machine.vramBytes * GPU_USE
  const total = memoryBudget(machine)
  const unknown: FitInfo = { fit: 'unknown', contextTokens: cap(CONTEXT_TARGET) }

  const low = await estimate(CONTEXT_MIN)
  if (low === null) return unknown

  if (gpu !== null && low <= gpu) {
    // Cabe entero con 16k: se sube mientras siga cabiendo entero.
    let best = CONTEXT_MIN
    for (const n of [cap(CONTEXT_TARGET), cap(CONTEXT_MAX)]) {
      if (n <= best) continue
      const bytes = await estimate(n)
      if (bytes === null) return unknown
      if (bytes > gpu) break
      best = n
    }
    return { fit: 'good', contextTokens: best }
  }

  if (low > total) return { fit: 'none', contextTokens: null }
  const target = cap(CONTEXT_TARGET)
  if (target > CONTEXT_MIN) {
    const bytes = await estimate(target)
    if (bytes === null) return unknown
    if (bytes <= total) return { fit: 'slow', contextTokens: target }
  }
  return { fit: 'slow', contextTokens: CONTEXT_MIN }
}

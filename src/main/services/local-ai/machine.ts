import { execFile } from 'node:child_process'
import { totalmem } from 'node:os'

/**
 * Memoria del equipo para decidir si un modelo cabe. La RAM sale de `os.totalmem()`; la de la
 * gráfica, de `nvidia-smi` (solo NVIDIA). Se mide una vez por arranque: no cambia con el uso.
 */

export interface MachineMemory {
  /** Memoria de la gráfica mayor; `null` si no se pudo medir (no es NVIDIA o falló). */
  vramBytes: number | null
  ramBytes: number
}

const MIB = 1024 * 1024
const SMI_TIMEOUT_MS = 3_000
const SMI_ARGS = ['--query-gpu=memory.total', '--format=csv,noheader,nounits']

/** Ejecuta `nvidia-smi` con esos argumentos; `null` si falla o se agota el tiempo. */
export type SmiRunner = (args: string[]) => Promise<string | null>

export const runNvidiaSmi: SmiRunner = (args) =>
  new Promise((resolve) => {
    execFile(
      'nvidia-smi',
      args,
      { windowsHide: true, timeout: SMI_TIMEOUT_MS, maxBuffer: 64 * 1024 },
      (error, stdout) => resolve(error ? null : String(stdout ?? ''))
    )
  })

/** Una línea por gráfica, en MiB. Se toma la mayor; nada válido → `null`. */
export function parseNvidiaSmi(stdout: string): number | null {
  let best: number | null = null
  for (const line of stdout.split(/\r?\n/)) {
    const text = line.trim()
    if (!/^\d+(\.\d+)?$/.test(text)) continue
    const mib = Number(text)
    if (mib > 0 && (best === null || mib > best)) best = mib
  }
  return best === null ? null : Math.round(best * MIB)
}

export interface MachineDeps {
  run?: SmiRunner
  totalmem?: () => number
}

/** Devuelve la función que mide el equipo; la primera medida se guarda para todo el arranque. */
export function createMachineMemory(deps: MachineDeps = {}): () => Promise<MachineMemory> {
  const run = deps.run ?? runNvidiaSmi
  const ram = deps.totalmem ?? totalmem
  let cached: Promise<MachineMemory> | null = null
  return () => {
    cached ??= run(SMI_ARGS)
      .catch(() => null)
      .then((stdout) => ({
        vramBytes: stdout === null ? null : parseNvidiaSmi(stdout),
        ramBytes: ram()
      }))
    return cached
  }
}

export const machineMemory = createMachineMemory()

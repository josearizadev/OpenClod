import { BrowserWindow } from 'electron'
import type { EventChannel, EventPayload } from '../../shared/ipc-contract'
import type {
  Brain,
  BrainTestStep,
  LocalAiState,
  PaulaConfig,
  ServerId
} from '../../shared/local-ai'
import type { AppStore } from '../services/app-store'
import type { BrainRuntime } from '../services/local-ai/brain-runtime'
import { testBrain, toolsVerdict } from '../services/local-ai/brain-test'
import { DelineanteError } from '../services/local-ai/config'
import type { MachineMemory } from '../services/local-ai/machine'
import {
  deleteBrain,
  deleteServer,
  saveBrain,
  savePaula,
  saveServer,
  serverExists,
  setBrainTools,
  setHasKey,
  setIdle
} from '../services/local-ai/paula-config'
import type { Secrets } from '../services/local-ai/secrets'
import { logger } from '../services/logger'
import { t } from '../i18n'
import { guarded } from './delineante'
import { handle } from './handle'

/** Avisa a todas las ventanas de la app de un cambio de Paula. */
export function emitPaulaEvent<C extends EventChannel>(channel: C, payload: EventPayload<C>): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.webContents.isDestroyed()) win.webContents.send(channel, payload)
  }
}

export interface PaulaIpcDeps {
  store: AppStore
  secrets: Secrets
  runtime: BrainRuntime
  machine: () => Promise<MachineMemory>
  /** Lo que dice el servidor de si el modelo usa herramientas; `null` si no lo dice. */
  toolsHint: (server: ServerId, model: string) => Promise<boolean | null>
  /** Cambiaron los cerebros o los servidores: recalcula la píldora. */
  onChanged: () => void
}

/** Canales `paula:*`: ajustes de Paula, cerebros y servidores. */
export function registerPaulaIpc(deps: PaulaIpcDeps): void {
  const { store, secrets, runtime } = deps

  const save = (next: LocalAiState): void => {
    store.set({ localAi: next })
    deps.onChanged()
  }
  const findBrain = (id: string): Brain => {
    const brain = store.get().localAi.brains.find((b) => b.id === id)
    if (!brain) throw new DelineanteError('NOT_FOUND', t('El cerebro ya no existe.'))
    return brain
  }

  /** Prueba el cerebro y guarda si sabe usar herramientas (si se llegó a probar). */
  async function runTest(brain: Brain, allowFreeForeign = false): Promise<BrainTestStep[]> {
    const steps = await testBrain(brain, runtime, {
      onProgress: (progress) => emitPaulaEvent('paula:progress', progress),
      allowFreeForeign
    })
    const tools = toolsVerdict(steps)
    logger.info('local-ai', `Cerebro probado: ${tools ?? 'sin terminar'}`)
    if (!store.get().localAi.brains.some((b) => b.id === brain.id)) return steps
    if (tools) save(setBrainTools(store.get().localAi, brain.id, tools))
    // También sin veredicto: el diálogo que espera la prueba al guardar enseña dónde falló.
    emitPaulaEvent('paula:brainTested', { id: brain.id, tools, steps })
    return steps
  }

  handle('paula:get', async (): Promise<PaulaConfig> => {
    const { vramBytes } = await deps.machine()
    const { paula, brains, servers, lastBrainId, idleUnloadMin } = store.get().localAi
    // `hasKey` según lo que hay de verdad en `keys.json`.
    return {
      paula,
      brains,
      servers: {
        lmstudio: { ...servers.lmstudio, hasKey: secrets.has('lmstudio') },
        ollama: { ...servers.ollama, hasKey: secrets.has('ollama') },
        others: servers.others.map((other) => ({ ...other, hasKey: secrets.has(other.id) }))
      },
      lastBrainId,
      idleUnloadMin,
      safeStorage: secrets.available(),
      gpuMeasured: vramBytes !== null
    }
  })

  handle('paula:servers', ({ refresh }) => runtime.servers(refresh))

  handle('paula:models', ({ server }) =>
    guarded(() => {
      if (!serverExists(store.get().localAi, server)) {
        throw new DelineanteError('NOT_FOUND', t('El servidor de este cerebro ya no existe.'))
      }
      return runtime.models(
        server,
        (key, fit) => emitPaulaEvent('paula:fit', { server, key, fit }),
        (progress) => emitPaulaEvent('paula:progress', progress)
      )
    })
  )

  handle('paula:saveBrain', (input) =>
    guarded(() => {
      const result = saveBrain(store.get().localAi, input)
      save(result.localAi)
      logger.info('local-ai', 'Cerebro guardado')
      const { brain } = result
      if (!brain.tools) {
        // Sin esperar: el resultado llega por `paula:brainTested`.
        void deps
          .toolsHint(brain.server, brain.model)
          .then((hint) => (hint === false ? runTest(brain) : undefined))
          .catch((error: unknown) => logger.error('local-ai', error))
      }
      return brain
    })
  )

  handle('paula:deleteBrain', ({ id }) => {
    save(deleteBrain(store.get().localAi, id))
    logger.info('local-ai', 'Cerebro eliminado')
  })

  handle('paula:testBrain', ({ id, allowFreeForeign }) =>
    guarded(() => runTest(findBrain(id), allowFreeForeign))
  )

  handle('paula:savePaula', (paula) => {
    const next = savePaula(store.get().localAi, paula)
    save(next)
    logger.info('local-ai', 'Ajustes de Paula guardados')
    return next.paula
  })

  handle('paula:setIdle', ({ minutes }) => {
    save(setIdle(store.get().localAi, minutes))
  })

  handle('paula:unloadNow', () => runtime.unloadOwned())

  handle('paula:saveServer', (input) =>
    guarded(() => {
      const next = saveServer(store.get().localAi, input)
      save(next)
      logger.info('local-ai', 'Servidor guardado')
      void runtime.servers(true)
      return next.servers
    })
  )

  handle('paula:deleteServer', ({ id }) => {
    save(deleteServer(store.get().localAi, id))
    secrets.delete(id)
    logger.info('local-ai', 'Servidor eliminado')
  })

  handle('paula:setKey', ({ server, key }) =>
    guarded(() => {
      if (!serverExists(store.get().localAi, server)) {
        throw new DelineanteError('NOT_FOUND', t('El servidor de este cerebro ya no existe.'))
      }
      if (key === null) secrets.delete(server)
      else secrets.set(server, key)
      const hasKey = secrets.has(server)
      save(setHasKey(store.get().localAi, server, hasKey))
      // Solo el hecho, nunca la clave.
      logger.info('local-ai', hasKey ? 'Clave guardada' : 'Clave quitada')
      return { hasKey }
    })
  )
}

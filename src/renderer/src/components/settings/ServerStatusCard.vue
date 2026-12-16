<script setup lang="ts">
import { t } from '../../i18n'
import { Download, LoaderCircle, RefreshCw, Server } from 'lucide-vue-next'
import { computed, ref } from 'vue'
import type { ServerInfo } from '../../../../shared/local-ai'
import { usePaulaStore } from '../../stores/paula'

/**
 * Estado de los servidores de Paula: si están instalados y encendidos, y qué cerebro tienen
 * cargado, con «Liberar ahora». Sin LM Studio ni Ollama, enlaces para descargarlos.
 */
const paula = usePaulaStore()

const DOWNLOADS = [
  { label: 'LM Studio', url: 'https://lmstudio.ai/download' },
  { label: 'Ollama', url: 'https://ollama.com/download' }
] as const

/** LM Studio y Ollama solo si están en el equipo; los «otros», siempre. */
const visible = computed(() =>
  paula.servers.filter((server) => server.kind === 'other' || server.installed || server.running)
)
const noneInstalled = computed(
  () =>
    paula.servers.length > 0 &&
    !paula.servers.some((server) => server.kind !== 'other' && (server.installed || server.running))
)

function state(server: ServerInfo): { text: string; tone: string } {
  if (server.outdated) return { text: t('Hay que actualizarlo'), tone: 'text-warning' }
  if (server.running) return { text: t('Encendido'), tone: 'text-diff-add' }
  if (server.kind === 'other') return { text: t('No responde'), tone: 'text-warning' }
  if (server.installed) return { text: t('Apagado: se encenderá solo'), tone: 'text-muted' }
  return { text: t('No instalado'), tone: 'text-muted' }
}

function loadedName(server: ServerInfo): string | null {
  const loaded = server.loaded
  if (!loaded) return null
  return paula.brains.find((b) => b.id === loaded.brainId)?.nickname ?? loaded.model
}

const checking = ref(false)
async function refresh(): Promise<void> {
  checking.value = true
  await paula.refreshServers()
  checking.value = false
}

const freeing = ref(false)
async function freeNow(): Promise<void> {
  freeing.value = true
  await paula.unloadNow()
  freeing.value = false
}

const section =
  'spot spot-dots relative isolate divide-y divide-border rounded-item border border-border bg-surface px-4'
const smallButton =
  'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-item border border-border px-2.5 text-sm transition-colors duration-150 hover:bg-surface-hover disabled:opacity-50'
const link = 'text-accent-text underline underline-offset-2 hover:opacity-80'
</script>

<template>
  <div class="flex flex-col gap-1">
    <div class="mb-1 flex items-center gap-2">
      <h3 class="flex-1 text-sm font-medium">{{ t('Servidor') }}</h3>
      <button
        type="button"
        class="inline-flex size-7 items-center justify-center rounded-item text-muted transition-colors duration-150 hover:bg-surface-hover hover:text-text disabled:opacity-50"
        :title="t('Comprobar de nuevo')"
        :aria-label="t('Comprobar de nuevo')"
        :disabled="checking"
        @click="refresh"
      >
        <RefreshCw
          :size="14"
          :stroke-width="1.75"
          :class="checking ? 'motion-safe:animate-spin' : ''"
          aria-hidden="true"
        />
      </button>
    </div>

    <div :class="section">
      <p v-if="paula.servers.length === 0" class="py-3 text-sm text-muted">
        {{ t('Comprobando…') }}
      </p>

      <div v-if="noneInstalled" class="flex flex-col gap-2 py-3 text-sm" role="status">
        <p>{{ t('Paula necesita LM Studio u Ollama, y no encuentro ninguno en este equipo.') }}</p>
        <div class="flex flex-wrap gap-2">
          <a
            v-for="item in DOWNLOADS"
            :key="item.url"
            :href="item.url"
            target="_blank"
            rel="noopener noreferrer"
            :class="smallButton"
          >
            <Download :size="14" :stroke-width="1.75" aria-hidden="true" />
            {{ t('Descargar {name}', { name: item.label }) }}
          </a>
        </div>
        <p class="text-xs text-muted">
          {{ t('Instala uno, ábrelo una vez y vuelve aquí: OpenClod hará el resto.') }}
        </p>
      </div>

      <div v-for="server in visible" :key="server.id" class="flex flex-col gap-1 py-3">
        <div class="flex min-w-0 items-center gap-2 text-sm">
          <Server :size="16" :stroke-width="1.75" class="shrink-0 text-muted" aria-hidden="true" />
          <span class="min-w-0 flex-1 truncate">{{ server.label }}</span>
          <span class="shrink-0 text-xs" :class="state(server).tone">
            {{ state(server).text }}
          </span>
        </div>
        <p v-if="server.outdated && server.kind === 'lmstudio'" class="pl-6 text-xs text-muted">
          {{ t('Esta versión no tiene lo que OpenClod necesita.') }}
          <a
            href="https://lmstudio.ai/download"
            target="_blank"
            rel="noopener noreferrer"
            :class="link"
          >
            {{ t('Descargar {name}', { name: server.label }) }}
          </a>
        </p>
        <div v-if="loadedName(server)" class="flex min-w-0 items-center gap-2 pl-6">
          <span class="min-w-0 flex-1 truncate text-xs text-muted">
            {{ t('{name} cargado', { name: loadedName(server) ?? '' }) }}
          </span>
          <button type="button" :class="smallButton" :disabled="freeing" @click="freeNow">
            <LoaderCircle
              v-if="freeing"
              :size="14"
              :stroke-width="1.75"
              class="motion-safe:animate-spin"
              aria-hidden="true"
            />
            {{ t('Liberar ahora') }}
          </button>
        </div>
      </div>
    </div>

    <p v-if="paula.config && !paula.config.gpuMeasured" class="text-xs text-muted">
      {{
        t(
          'No he podido medir la gráfica: «¿Cabe?» solo cuenta con la memoria del equipo y todo saldrá como lento.'
        )
      }}
    </p>
  </div>
</template>

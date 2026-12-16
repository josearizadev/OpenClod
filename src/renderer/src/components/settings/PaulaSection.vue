<script setup lang="ts">
import { t } from '../../i18n'
import { computed, onMounted } from 'vue'
import type { Brain, ServerId, ServerInfo } from '../../../../shared/local-ai'
import { labelOf, usePaulaStore } from '../../stores/paula'
import DelineanteAvatar from '../delineante/DelineanteAvatar.vue'

/**
 * Ajustes → Paula: el estado de los servidores y sus cerebros. Por ahora solo se consultan.
 */
const paula = usePaulaStore()

onMounted(() => {
  void paula.load()
  void paula.refreshServers(false)
})

function serverState(server: ServerInfo): string {
  if (server.outdated) return t('Hay que actualizarlo')
  if (server.running) return t('Encendido')
  if (server.kind === 'other') return t('No responde')
  return server.installed ? t('Apagado: se encenderá solo') : t('No instalado')
}

function loadedText(server: ServerInfo): string | null {
  const loaded = server.loaded
  if (!loaded) return null
  const brain = paula.brains.find((b) => b.id === loaded.brainId)
  return t('{name} cargado', { name: brain?.nickname ?? loaded.model })
}

function serverLabel(id: ServerId): string {
  if (id === 'lmstudio') return 'LM Studio'
  if (id === 'ollama') return 'Ollama'
  return paula.config?.servers.others.find((o) => o.id === id)?.name ?? id
}

const defaultId = computed(() => paula.defaultBrain?.id ?? null)
const isDefault = (brain: Brain): boolean => brain.id === defaultId.value

const sectionTitle = 'mb-1 font-serif text-lg'
const section =
  'spot spot-dots relative isolate divide-y divide-border rounded-item border border-border bg-surface px-4'
</script>

<template>
  <section aria-labelledby="ajustes-paula">
    <h2 id="ajustes-paula" :class="sectionTitle">Paula</h2>
    <p class="mb-2 text-xs text-muted">
      {{
        t(
          'Paula hace encargos acotados (tests, CRUD, documentación) con un modelo de tu equipo. Escribe @local en el chat para encargarle algo.'
        )
      }}
    </p>

    <div :class="section">
      <p v-if="paula.servers.length === 0" class="py-3 text-sm text-muted">
        {{ t('Comprobando…') }}
      </p>
      <div
        v-for="server in paula.servers"
        :key="server.id"
        class="flex items-center justify-between gap-3 py-3 text-sm"
      >
        <span class="truncate">{{ server.label }}</span>
        <span class="shrink-0 text-xs text-muted">
          {{ [serverState(server), loadedText(server)].filter(Boolean).join(' · ') }}
        </span>
      </div>
    </div>

    <h3 class="mt-4 mb-1 text-sm font-medium">{{ t('Cerebros') }}</h3>
    <div :class="section">
      <p v-if="paula.brains.length === 0" class="py-3 text-sm text-muted">
        {{ t('Aún no tienes cerebros. Añade uno con los modelos que ya tienes.') }}
      </p>
      <div v-for="brain in paula.brains" :key="brain.id" class="flex items-center gap-2 py-3">
        <DelineanteAvatar :size="20" />
        <div class="min-w-0 flex-1">
          <p class="flex items-center gap-1.5 text-sm">
            <span class="truncate">{{ labelOf(brain) }}</span>
            <span
              v-if="isDefault(brain)"
              class="shrink-0 rounded-full bg-delineante-soft px-1.5 text-xs text-delineante"
            >
              {{ t('Por defecto') }}
            </span>
            <span
              v-if="brain.tools === 'failed'"
              class="shrink-0 rounded-full border border-danger px-1.5 text-xs text-danger"
            >
              {{ t('No sirve para Paula') }}
            </span>
          </p>
          <p class="truncate text-xs text-muted" :title="brain.model">
            <span class="font-mono">{{ brain.model }}</span> · {{ serverLabel(brain.server) }}
          </p>
        </div>
      </div>
    </div>
  </section>
</template>

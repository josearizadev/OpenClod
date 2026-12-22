<script setup lang="ts">
import { t } from '../../i18n'
import { Puzzle, RefreshCw } from 'lucide-vue-next'
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import type { ChatPluginsState } from '../../../../shared/chat'
import { usePluginsStore } from '../../stores/plugins'
import { useUiStore } from '../../stores/ui'

/**
 * Avisos de plugins en la sesión: los que no se cargaron al empezar (nombre, motivo y enlace a su
 * ficha) y la recarga que Claude Code retuvo porque cambiaría las herramientas de la conversación.
 */
const props = defineProps<{ sessionId: string; plugins: ChatPluginsState }>()

const router = useRouter()
const store = usePluginsStore()
const ui = useUiStore()

const reloading = ref(false)
/** Cerrar el aviso de errores lo oculta hasta que cambien. */
const dismissed = ref(false)
const errorsKey = computed(() =>
  props.plugins.loadErrors.map((e) => `${e.plugin}|${e.type}|${e.message}`).join('\n')
)
watch(errorsKey, () => (dismissed.value = false))
watch(
  () => props.plugins.reloadHeld,
  () => (reloading.value = false)
)

const showErrors = computed(() => props.plugins.loadErrors.length > 0 && !dismissed.value)
const title = computed(() => {
  const n = props.plugins.loadErrors.length
  return n === 1 ? t('1 plugin no se cargó') : t('{n} plugins no se cargaron', { n })
})

function openPlugin(id: string): void {
  store.selectedId = id
  void router.push('/plugins')
}

/** Aplica la recarga retenida; al terminar llega el evento `plugins` sin `reloadHeld`. */
async function reload(): Promise<void> {
  reloading.value = true
  const result = await window.api.chat.reloadPlugins(props.sessionId)
  if (!result.ok) {
    reloading.value = false
    ui.toast(result.error.message, { tone: 'danger' })
  }
}
</script>

<template>
  <div>
    <div
      v-if="showErrors"
      class="mb-2 flex flex-col gap-1 rounded-item border border-warning/40 bg-surface px-3 py-2 text-sm"
      role="status"
    >
      <div class="flex items-start gap-2">
        <Puzzle
          class="mt-0.5 shrink-0 text-warning"
          :size="16"
          :stroke-width="1.75"
          aria-hidden="true"
        />
        <p class="min-w-0 flex-1">{{ title }}</p>
        <button
          type="button"
          class="shrink-0 rounded-item px-1 text-xs text-muted hover:text-text"
          @click="dismissed = true"
        >
          {{ t('Cerrar') }}
        </button>
      </div>
      <ul class="flex flex-col gap-0.5 pl-6">
        <li
          v-for="e in plugins.loadErrors"
          :key="`${e.plugin}|${e.type}`"
          class="flex min-w-0 items-baseline gap-2 text-xs"
        >
          <button
            type="button"
            class="shrink-0 rounded-item font-mono text-accent-text hover:text-accent-hover"
            :title="t('Ver la ficha de {name}', { name: e.plugin })"
            @click="openPlugin(e.plugin)"
          >
            {{ e.plugin }}
          </button>
          <span class="min-w-0 truncate text-muted" :title="e.message">{{ e.message }}</span>
        </li>
      </ul>
    </div>
    <div
      v-if="plugins.reloadHeld"
      class="mb-2 flex items-start gap-2 rounded-item border border-warning/40 bg-surface px-3 py-2 text-sm"
      role="status"
    >
      <Puzzle
        class="mt-0.5 shrink-0 text-warning"
        :size="16"
        :stroke-width="1.75"
        aria-hidden="true"
      />
      <p class="min-w-0 flex-1">
        {{ t('Hay cambios en los plugins') }}
        <span class="text-muted"
          >· {{ t('aplicarlos cambia las herramientas de esta conversación') }}</span
        >
      </p>
      <button
        type="button"
        class="inline-flex shrink-0 items-center gap-1 rounded-item px-1 text-xs font-medium text-accent-text hover:text-accent-hover disabled:opacity-50"
        :disabled="reloading"
        @click="reload"
      >
        <RefreshCw
          :size="13"
          :stroke-width="1.75"
          aria-hidden="true"
          :class="reloading ? 'animate-spin motion-reduce:animate-none' : ''"
        />
        {{ t('Recargar plugins') }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { t } from '../../i18n'
import { LoaderCircle, TriangleAlert } from 'lucide-vue-next'
import { onBeforeUnmount, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import type { InstalledPlugin } from '../../../../shared/plugins'
import { scopeHint, scopeLabel } from '../../lib/plugins'
import { useUiStore } from '../../stores/ui'
import SettingSwitch from '../settings/SettingSwitch.vue'

/**
 * Plugins vistos desde un proyecto. El interruptor los activa o desactiva solo aquí (ámbito
 * `local`, que no se versiona); los que declara el repositorio llevan «Del repositorio».
 */
const props = defineProps<{
  projectId: string
  /** La carpeta del proyecto no existe: no hay desde dónde preguntar a Claude Code. */
  missing: boolean
}>()

const ui = useUiStore()
const router = useRouter()

const plugins = ref<InstalledPlugin[]>([])
const loaded = ref(false)
const loading = ref(false)
const error = ref<string | null>(null)
const busy = ref(new Set<string>())

/** Solo cuenta la última lectura (cambio de proyecto o varios avisos seguidos). */
let ticket = 0

async function load(): Promise<void> {
  if (props.missing) return
  const mine = ++ticket
  loading.value = true
  const result = await window.api.plugins.forProject(props.projectId)
  if (mine !== ticket) return
  loading.value = false
  loaded.value = true
  if (!result.ok) {
    error.value = result.error.message
    return
  }
  error.value = null
  plugins.value = result.data
}

watch(
  () => [props.projectId, props.missing] as const,
  () => {
    plugins.value = []
    loaded.value = false
    error.value = null
    void load()
  },
  { immediate: true }
)

const stop = window.api.plugins.onChanged(() => void load())
onBeforeUnmount(stop)

function setBusy(id: string, on: boolean): void {
  const next = new Set(busy.value)
  if (on) next.add(id)
  else next.delete(id)
  busy.value = next
}

/** Optimista: el interruptor cambia ya y vuelve atrás si falla. */
async function toggle(plugin: InstalledPlugin, enabled: boolean): Promise<void> {
  if (busy.value.has(plugin.id)) return
  const before = plugin.enabled
  plugin.enabled = enabled
  setBusy(plugin.id, true)
  const result = await window.api.plugins.setEnabled({
    id: plugin.id,
    enabled,
    projectId: props.projectId
  })
  setBusy(plugin.id, false)
  const message = !result.ok
    ? result.error.message
    : result.data.kind === 'error'
      ? result.data.message
      : null
  if (message === null) return
  const current = plugins.value.find((p) => p.id === plugin.id)
  if (current) current.enabled = before
  ui.toast(message, { tone: 'danger' })
}

const section =
  'spot spot-dots relative isolate divide-y divide-border rounded-item border border-border bg-surface px-4'
</script>

<template>
  <section aria-labelledby="proyecto-plugins">
    <div class="mb-1 flex items-baseline justify-between gap-2">
      <h2 id="proyecto-plugins" class="font-serif text-lg">{{ t('Plugins') }}</h2>
      <button
        type="button"
        class="text-sm text-accent hover:underline"
        @click="router.push('/plugins')"
      >
        {{ t('Gestionar plugins') }}
      </button>
    </div>
    <p class="mb-2 text-xs text-muted">
      {{
        t(
          'Los plugins instalados, tal como los ve este proyecto. Desactivar uno aquí solo afecta a este proyecto: se guarda en su archivo personal, que no se versiona. Se aplica a las sesiones del proyecto.'
        )
      }}
    </p>

    <p
      v-if="missing"
      class="flex items-center gap-2 rounded-item border border-warning px-3 py-2 text-sm"
      role="alert"
    >
      <TriangleAlert
        :size="16"
        :stroke-width="1.75"
        class="shrink-0 text-warning"
        aria-hidden="true"
      />
      {{ t('No se encuentra la carpeta del proyecto: no se pueden cambiar sus plugins.') }}
    </p>

    <div v-else-if="error" :class="section" class="flex items-center gap-3 py-3">
      <p class="min-w-0 flex-1 text-sm text-danger" role="alert">{{ error }}</p>
      <button
        type="button"
        class="h-8 shrink-0 rounded-item border border-border px-3 text-sm transition-colors duration-150 hover:bg-surface-hover"
        @click="load"
      >
        {{ t('Reintentar') }}
      </button>
    </div>

    <p v-else-if="!loaded" :class="section" class="flex items-center gap-2 py-3 text-sm text-muted">
      <LoaderCircle
        :size="16"
        :stroke-width="1.75"
        class="motion-safe:animate-spin"
        aria-hidden="true"
      />
      {{ t('Cargando…') }}
    </p>

    <p v-else-if="plugins.length === 0" :class="section" class="py-3 text-sm text-muted">
      {{ t('No hay plugins instalados.') }}
    </p>

    <ul v-else :class="section" :aria-busy="loading ? 'true' : undefined">
      <li v-for="plugin in plugins" :key="plugin.id" class="flex min-w-0 items-center gap-3 py-3">
        <div class="min-w-0 flex-1">
          <p class="flex min-w-0 items-center gap-2 text-sm">
            <span class="truncate">{{ plugin.name }}</span>
            <span
              class="shrink-0 rounded-full border border-border px-2 py-0.5 text-xs text-muted"
              :title="scopeHint(plugin.scope)"
            >
              {{ plugin.scope === 'project' ? t('Del repositorio') : scopeLabel(plugin.scope) }}
            </span>
          </p>
          <p class="truncate text-xs text-muted">
            {{ plugin.marketplace
            }}<template v-if="plugin.description"> · {{ plugin.description }}</template>
          </p>
        </div>
        <LoaderCircle
          v-if="busy.has(plugin.id)"
          :size="16"
          :stroke-width="1.75"
          class="shrink-0 text-muted motion-safe:animate-spin"
          :aria-label="t('En curso…')"
        />
        <SettingSwitch
          :model-value="plugin.enabled"
          :disabled="busy.has(plugin.id)"
          :label="t('Activo en este proyecto: {name}', { name: plugin.name })"
          :title="t('Activo en este proyecto')"
          @update:model-value="toggle(plugin, $event)"
        />
      </li>
    </ul>
  </section>
</template>

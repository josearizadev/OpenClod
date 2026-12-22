<script setup lang="ts">
import { t } from '../../i18n'
import { CircleAlert, LoaderCircle, RefreshCw, Settings2, Trash2, X } from 'lucide-vue-next'
import { computed, ref, watch } from 'vue'
import type { InstalledPlugin, PluginInventory, PluginOption } from '../../../../shared/plugins'
import { scopeHint, scopeLabel } from '../../lib/plugins'
import { usePluginsStore } from '../../stores/plugins'
import SettingSwitch from '../settings/SettingSwitch.vue'
import IconButton from '../ui/IconButton.vue'

/**
 * Ficha de un plugin instalado: lo que incluye, su coste fijo en tokens y qué opciones faltan.
 * Los hooks y los servidores MCP van destacados porque ejecutan código en el equipo.
 */
const props = defineProps<{ plugin: InstalledPlugin }>()
const emit = defineEmits<{ close: []; uninstall: [] }>()

const store = usePluginsStore()

const inventory = ref<PluginInventory | null>(null)
const inventoryError = ref<string | null>(null)
const options = ref<PluginOption[] | null>(null)
const optionsError = ref<string | null>(null)

let ticket = 0

async function loadInventory(id: string): Promise<void> {
  const mine = ++ticket
  inventory.value = null
  inventoryError.value = null
  const result = await window.api.plugins.inventory(id)
  if (mine !== ticket) return
  if (result.ok) inventory.value = result.data
  else inventoryError.value = result.error.message
}

let optionsTicket = 0

async function loadOptions(id: string, hasOptions: boolean): Promise<void> {
  const mine = ++optionsTicket
  optionsError.value = null
  if (!hasOptions) {
    options.value = []
    return
  }
  const result = await window.api.plugins.options(id)
  if (mine !== optionsTicket) return
  if (result.ok) options.value = result.data
  else optionsError.value = result.error.message
}

watch(
  () => props.plugin.id,
  (id) => void loadInventory(id),
  { immediate: true }
)
watch(
  [() => props.plugin.id, () => props.plugin.hasOptions, () => store.optionsStamp],
  ([id, hasOptions], before) => {
    if (before?.[0] !== id) options.value = null
    void loadOptions(id, hasOptions)
  },
  { immediate: true }
)

const enabled = computed({
  get: () => props.plugin.enabled,
  set: (value: boolean) => void store.setEnabled(props.plugin.id, value)
})
const busy = computed(() => store.isBusy(props.plugin.id))
const missing = computed(() => options.value?.filter((o) => !o.isSet).length ?? 0)

interface Group {
  label: string
  items: string[]
  /** Ejecuta código en el equipo. */
  risky?: boolean
}

const groups = computed<Group[]>(() => {
  const inv = inventory.value
  if (!inv) return []
  const list: Group[] = [
    { label: t('Comandos'), items: inv.commands },
    { label: t('Skills'), items: inv.skills },
    { label: t('Agentes'), items: inv.agents },
    { label: t('Hooks'), items: inv.hooks, risky: true },
    { label: t('Servidores MCP'), items: inv.mcpServers, risky: true }
  ]
  return list.filter((g) => g.items.length > 0)
})

const empty = computed(
  () => inventory.value !== null && groups.value.length === 0 && !inventory.value.lsp
)
</script>

<template>
  <aside
    class="flex h-full w-80 shrink-0 flex-col border-l border-border bg-bg"
    :aria-label="t('Ficha del plugin')"
  >
    <header class="flex h-12 shrink-0 items-center gap-1 border-b border-border px-3">
      <h2 class="min-w-0 flex-1 truncate font-medium" :title="plugin.id">{{ plugin.name }}</h2>
      <IconButton :icon="X" :label="t('Cerrar la ficha')" @click="emit('close')" />
    </header>

    <div class="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-4">
      <!-- Datos básicos. -->
      <section class="flex flex-col gap-2">
        <p v-if="plugin.description" class="text-sm">{{ plugin.description }}</p>
        <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt class="text-muted">{{ t('Marketplace') }}</dt>
          <dd class="min-w-0 truncate">{{ plugin.marketplace }}</dd>
          <dt class="text-muted">{{ t('Versión') }}</dt>
          <dd class="min-w-0 truncate font-mono text-[13px]">{{ plugin.version ?? '—' }}</dd>
          <dt class="text-muted">{{ t('Ámbito') }}</dt>
          <dd :title="scopeHint(plugin.scope)">{{ scopeLabel(plugin.scope) }}</dd>
        </dl>
        <p
          v-if="plugin.loadError"
          class="flex gap-2 rounded-item border border-border p-2 text-sm text-warning"
          role="alert"
        >
          <CircleAlert :size="16" :stroke-width="1.75" class="mt-0.5 shrink-0" />
          <span class="min-w-0 break-words">
            {{ t('No se pudo cargar: {message}', { message: plugin.loadError.message }) }}
          </span>
        </p>
      </section>

      <!-- Acciones. -->
      <section class="flex flex-col gap-2">
        <label class="flex items-center justify-between gap-3 text-sm">
          {{ t('Activado') }}
          <SettingSwitch v-model="enabled" :disabled="busy" :label="t('Activado')" />
        </label>
        <div class="flex flex-wrap gap-2">
          <button
            type="button"
            :disabled="busy"
            class="inline-flex h-8 items-center gap-2 rounded-item border border-border px-3 text-sm transition-colors duration-150 hover:bg-surface-hover disabled:opacity-50"
            @click="store.update(plugin.id)"
          >
            <component
              :is="busy ? LoaderCircle : RefreshCw"
              :size="16"
              :stroke-width="1.75"
              :class="busy ? 'motion-safe:animate-spin' : ''"
            />
            {{ t('Actualizar') }}
          </button>
          <button
            type="button"
            :disabled="busy"
            class="inline-flex h-8 items-center gap-2 rounded-item border border-border px-3 text-sm text-danger transition-colors duration-150 hover:bg-surface-hover disabled:opacity-50"
            @click="emit('uninstall')"
          >
            <Trash2 :size="16" :stroke-width="1.75" />
            {{ t('Desinstalar…') }}
          </button>
        </div>
      </section>

      <!-- Lo que incluye. -->
      <section class="flex flex-col gap-3" :aria-label="t('Qué incluye')">
        <h3 class="text-xs font-medium text-muted">{{ t('Qué incluye') }}</h3>
        <div
          v-if="!inventory && !inventoryError"
          class="h-24 animate-pulse rounded-item bg-surface-hover"
          aria-busy="true"
        />
        <p v-else-if="inventoryError" class="text-sm text-danger">{{ inventoryError }}</p>
        <template v-else-if="inventory">
          <p v-if="!inventory.known" class="text-sm text-muted">
            {{ t('No se pudo leer lo que incluye este plugin.') }}
          </p>
          <p v-else-if="empty" class="text-sm text-muted">
            {{ t('Este plugin no declara comandos, skills, agentes, hooks ni servidores MCP.') }}
          </p>
          <div v-for="g in groups" :key="g.label" class="flex flex-col gap-1">
            <h4
              :class="[
                'flex items-center gap-1.5 text-sm font-medium',
                g.risky ? 'text-warning' : ''
              ]"
            >
              <CircleAlert v-if="g.risky" :size="14" :stroke-width="1.75" aria-hidden="true" />
              {{ g.label }}
              <span class="text-xs text-muted tabular-nums">({{ g.items.length }})</span>
            </h4>
            <p v-if="g.risky" class="text-xs text-muted">
              {{ t('Ejecutan código en tu equipo.') }}
            </p>
            <ul class="flex flex-wrap gap-1">
              <li
                v-for="item in g.items"
                :key="item"
                class="max-w-full truncate rounded-item bg-surface-hover px-1.5 py-0.5 font-mono text-xs"
              >
                {{ item }}
              </li>
            </ul>
          </div>
          <p v-if="inventory.lsp" class="text-sm">
            {{ t('Incluye servidores de lenguaje (LSP).') }}
          </p>
          <p v-if="inventory.tokens !== undefined" class="text-sm text-muted">
            {{ t('Coste fijo en cada sesión: ~{n} tokens', { n: inventory.tokens }) }}
          </p>
        </template>
      </section>

      <!-- Opciones (nunca sus valores). -->
      <section v-if="plugin.hasOptions" class="flex flex-col gap-2" :aria-label="t('Opciones')">
        <h3 class="text-xs font-medium text-muted">{{ t('Opciones') }}</h3>
        <div
          v-if="options === null && !optionsError"
          class="h-12 animate-pulse rounded-item bg-surface-hover"
          aria-busy="true"
        />
        <p v-else-if="optionsError" class="text-sm text-danger">{{ optionsError }}</p>
        <template v-else-if="options">
          <ul class="flex flex-col gap-1.5">
            <li v-for="o in options" :key="o.key" class="flex items-start gap-2 text-sm">
              <span class="min-w-0 flex-1">
                <span class="block truncate">{{ o.title ?? o.key }}</span>
                <span v-if="o.description" class="block text-xs text-muted">{{
                  o.description
                }}</span>
              </span>
              <span
                :class="[
                  'shrink-0 rounded-full border border-border px-2 py-0.5 text-xs',
                  o.isSet ? 'text-muted' : 'text-warning'
                ]"
              >
                {{
                  o.isSet ? t('Configurada') : o.required ? t('Falta (obligatoria)') : t('Falta')
                }}
              </span>
            </li>
          </ul>
          <p class="text-xs text-muted">
            {{ t('Se configuran en la terminal; OpenClod no ve sus valores.') }}
          </p>
          <button
            type="button"
            :class="[
              'inline-flex h-8 items-center gap-2 self-start rounded-item px-3 text-sm transition-colors duration-150',
              missing > 0
                ? 'btn-primary bg-accent text-on-accent hover:bg-accent-hover'
                : 'border border-border hover:bg-surface-hover'
            ]"
            @click="store.configure(plugin.id)"
          >
            <Settings2 :size="16" :stroke-width="1.75" />
            {{ t('Configurar') }}
          </button>
        </template>
      </section>
    </div>
  </aside>
</template>

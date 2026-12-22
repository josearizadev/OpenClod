<script setup lang="ts">
import { t } from '../../i18n'
import {
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogOverlay,
  AlertDialogPortal,
  AlertDialogRoot,
  AlertDialogTitle
} from 'reka-ui'
import { CircleAlert } from 'lucide-vue-next'
import { computed, ref, watch } from 'vue'
import type { AvailablePlugin, PluginInventory } from '../../../../shared/plugins'
import { installWarnings, pluginTitle, sourceRows } from '../../lib/plugins'
import { usePluginsStore } from '../../stores/plugins'

/**
 * Confirmación antes de instalar: de dónde viene el plugin y, si se puede saber sin instalarlo,
 * lo que incluye. Los hooks, los servidores MCP y los marketplaces no oficiales van avisados.
 */
const open = defineModel<boolean>('open', { required: true })
const props = defineProps<{ plugin: AvailablePlugin | null }>()
const emit = defineEmits<{ install: [plugin: AvailablePlugin] }>()

const store = usePluginsStore()

const inventory = ref<PluginInventory | null>(null)
const inventoryError = ref<string | null>(null)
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

watch(
  () => (open.value ? props.plugin?.id : undefined),
  (id) => {
    if (id) void loadInventory(id)
  },
  { immediate: true }
)

const marketplaceSource = computed(
  () => store.marketplaces.find((m) => m.name === props.plugin?.marketplace)?.source
)
const source = computed(() => (props.plugin ? sourceRows(props.plugin.source) : []))
/** Con el inventario por llegar no se avisa aún de hooks ni MCP, pero sí del marketplace. */
const warnings = computed(() =>
  props.plugin ? installWarnings(props.plugin, inventory.value) : []
)

const groups = computed(() => {
  const inv = inventory.value
  if (!inv?.known) return []
  return [
    { label: t('Comandos'), items: inv.commands },
    { label: t('Skills'), items: inv.skills },
    { label: t('Agentes'), items: inv.agents },
    { label: t('Hooks'), items: inv.hooks, risky: true },
    { label: t('Servidores MCP'), items: inv.mcpServers, risky: true }
  ].filter((g) => g.items.length > 0)
})

function confirm(): void {
  if (props.plugin) emit('install', props.plugin)
  open.value = false
}
</script>

<template>
  <AlertDialogRoot v-model:open="open">
    <AlertDialogPortal>
      <AlertDialogOverlay class="fixed inset-0 z-40 bg-overlay" />
      <AlertDialogContent
        v-if="plugin"
        class="fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100vh-4rem)] w-[min(32rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col spot spot-dots rounded-dialog bg-surface p-5 text-text shadow-float"
      >
        <AlertDialogTitle class="font-serif text-lg">
          {{ t('¿Instalar «{name}»?', { name: pluginTitle(plugin) }) }}
        </AlertDialogTitle>
        <AlertDialogDescription class="mt-2 text-sm text-muted">
          {{ t('Se instala para ti, en todos los proyectos. Revisa de dónde viene antes.') }}
        </AlertDialogDescription>

        <div class="mt-4 flex min-h-0 flex-col gap-4 overflow-y-auto">
          <p v-if="plugin.description" class="text-sm">{{ plugin.description }}</p>

          <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt class="text-muted">{{ t('Id') }}</dt>
            <dd class="min-w-0 font-mono text-[13px] break-all">{{ plugin.id }}</dd>
            <dt class="text-muted">{{ t('Marketplace') }}</dt>
            <dd class="min-w-0 break-words">
              {{ plugin.marketplace }}
              <span v-if="marketplaceSource" class="font-mono text-[13px] text-muted break-all">
                · {{ marketplaceSource }}</span
              >
            </dd>
            <template v-for="row in source" :key="row.label">
              <dt class="text-muted">{{ row.label }}</dt>
              <dd :class="['min-w-0 break-all', row.mono ? 'font-mono text-[13px]' : '']">
                {{ row.value }}
              </dd>
            </template>
          </dl>

          <section class="flex flex-col gap-2" :aria-label="t('Qué incluye')">
            <h3 class="text-xs font-medium text-muted">{{ t('Qué incluye') }}</h3>
            <div
              v-if="!inventory && !inventoryError"
              class="h-16 animate-pulse rounded-item bg-surface-hover"
              aria-busy="true"
            />
            <p v-else-if="inventoryError" class="text-sm text-danger">{{ inventoryError }}</p>
            <p v-else-if="inventory && !inventory.known" class="text-sm text-muted">
              {{ t('No se puede saber qué incluye hasta instalarlo; al terminar verás su ficha.') }}
            </p>
            <p v-else-if="groups.length === 0 && !inventory?.lsp" class="text-sm text-muted">
              {{ t('Este plugin no declara comandos, skills, agentes, hooks ni servidores MCP.') }}
            </p>
            <template v-else>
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
              <p v-if="inventory?.lsp" class="text-sm">
                {{ t('Incluye servidores de lenguaje (LSP).') }}
              </p>
            </template>
          </section>

          <ul
            v-if="warnings.length > 0"
            class="flex flex-col gap-1.5 rounded-item border border-border p-3 text-sm text-warning"
            role="note"
          >
            <li v-for="w in warnings" :key="w" class="flex gap-2">
              <CircleAlert :size="16" :stroke-width="1.75" class="mt-0.5 shrink-0" />
              <span class="min-w-0">{{ w }}</span>
            </li>
          </ul>
        </div>

        <div class="mt-5 flex justify-end gap-2">
          <AlertDialogCancel
            class="h-8 rounded-item px-3 transition-colors duration-150 hover:bg-surface-hover"
          >
            {{ t('Cancelar') }}
          </AlertDialogCancel>
          <button
            type="button"
            class="btn-primary h-8 rounded-item bg-accent px-3 text-on-accent transition-colors duration-150 hover:bg-accent-hover"
            @click="confirm"
          >
            {{ t('Instalar') }}
          </button>
        </div>
      </AlertDialogContent>
    </AlertDialogPortal>
  </AlertDialogRoot>
</template>

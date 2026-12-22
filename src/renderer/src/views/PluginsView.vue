<script setup lang="ts">
import { t } from '../i18n'
import { LoaderCircle, RefreshCw, Search } from 'lucide-vue-next'
import { onMounted, onUnmounted, ref } from 'vue'
import type { InstalledPlugin } from '../../../shared/plugins'
import PluginDetailPanel from '../components/plugins/PluginDetailPanel.vue'
import PluginList from '../components/plugins/PluginList.vue'
import ConfirmDialog from '../components/ui/ConfirmDialog.vue'
import Expand from '../components/ui/Expand.vue'
import IconButton from '../components/ui/IconButton.vue'
import { usePluginsStore } from '../stores/plugins'

/**
 * Plugins de Claude Code: pestañas y, a la derecha, la ficha del plugin elegido. Todo cambio lo
 * hace Claude Code con `claude plugin …`.
 */
const store = usePluginsStore()

type Tab = 'installed'
const TABS: { id: Tab; label: string }[] = [{ id: 'installed', label: t('Instalados') }]
const tab = ref<Tab>('installed')

let stop: (() => void) | null = null
onMounted(() => (stop = store.watchView()))
onUnmounted(() => stop?.())

const removing = ref<InstalledPlugin | null>(null)
const removeOpen = ref(false)
const keepData = ref(false)

function askUninstall(plugin: InstalledPlugin): void {
  removing.value = plugin
  keepData.value = false
  removeOpen.value = true
}

function confirmUninstall(): void {
  if (removing.value) void store.uninstall(removing.value.id, keepData.value)
}
</script>

<template>
  <div class="flex h-full min-h-0">
    <div class="min-w-0 flex-1 overflow-y-auto">
      <div class="mx-auto flex max-w-chat flex-col gap-4 px-6 py-6">
        <div class="flex flex-wrap items-center gap-2">
          <div class="flex gap-0.5" role="tablist" :aria-label="t('Secciones de plugins')">
            <button
              v-for="item in TABS"
              :key="item.id"
              type="button"
              role="tab"
              :aria-selected="tab === item.id"
              class="rounded-item px-2 py-1 text-sm transition-colors duration-150"
              :class="
                tab === item.id
                  ? 'bg-surface-hover font-medium text-text'
                  : 'text-muted hover:text-text'
              "
              @click="tab = item.id"
            >
              {{ item.label }}
              <span
                v-if="item.id === 'installed' && store.loaded"
                class="text-xs text-muted tabular-nums"
              >
                ({{ store.installed.length }})
              </span>
            </button>
          </div>
          <span class="flex-1" />
          <label class="relative flex w-56 max-w-full items-center">
            <Search
              :size="16"
              :stroke-width="1.75"
              class="pointer-events-none absolute left-2 text-muted"
              aria-hidden="true"
            />
            <input
              v-model="store.query"
              type="search"
              :placeholder="t('Buscar plugins')"
              :aria-label="t('Buscar plugins')"
              class="h-8 w-full min-w-0 rounded-item border border-border bg-bg pr-2 pl-8 text-sm outline-none placeholder:text-muted focus-visible:border-accent"
            />
          </label>
          <IconButton
            :icon="store.loading ? LoaderCircle : RefreshCw"
            :label="t('Actualizar')"
            :disabled="store.loading"
            :class="store.loading ? '[&_svg]:motion-safe:animate-spin' : ''"
            @click="store.refresh()"
          />
        </div>

        <PluginList v-if="tab === 'installed'" role="tabpanel" @uninstall="askUninstall" />
      </div>
    </div>

    <Expand axis="x" from="translateX(12px)">
      <PluginDetailPanel
        v-if="store.selected"
        :plugin="store.selected"
        @close="store.selectedId = null"
        @uninstall="store.selected && askUninstall(store.selected)"
      />
    </Expand>

    <ConfirmDialog
      v-model:open="removeOpen"
      :title="t('¿Desinstalar «{name}»?', { name: removing?.name ?? '' })"
      :description="
        t('Claude Code lo quita de tus plugins; las sesiones abiertas dejan de usarlo.')
      "
      :confirm-label="t('Desinstalar')"
      danger
      @confirm="confirmUninstall"
    >
      <label class="mt-4 flex items-center gap-2 text-sm">
        <input v-model="keepData" type="checkbox" class="size-4 shrink-0 accent-accent" />
        {{ t('Conservar sus datos') }}
      </label>
    </ConfirmDialog>
  </div>
</template>

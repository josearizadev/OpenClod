<script setup lang="ts">
import { t } from '../i18n'
import { LoaderCircle, RefreshCw, Search } from 'lucide-vue-next'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import type { AvailablePlugin, InstalledPlugin } from '../../../shared/plugins'
import AvailableList from '../components/plugins/AvailableList.vue'
import CommandAcceptDialog from '../components/plugins/CommandAcceptDialog.vue'
import PluginDetailPanel from '../components/plugins/PluginDetailPanel.vue'
import PluginInstallDialog from '../components/plugins/PluginInstallDialog.vue'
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

type Tab = 'installed' | 'explore'
const TABS: { id: Tab; label: string }[] = [
  { id: 'installed', label: t('Instalados') },
  { id: 'explore', label: t('Explorar') }
]
const tab = ref<Tab>('installed')

function tabCount(id: Tab): number | null {
  if (id === 'installed') return store.loaded ? store.installed.length : null
  return store.availableLoaded && !store.availableError ? store.available.length : null
}

/** «Actualizar» vuelve a leer lo de la pestaña abierta; en Explorar, sin la caché del main. */
const refreshing = computed(() =>
  tab.value === 'explore' ? store.availableLoading : store.loading
)

function refreshTab(): void {
  if (tab.value === 'explore') void store.loadAvailable(true)
  else void store.refresh()
}

const installing = ref<AvailablePlugin | null>(null)
const installOpen = ref(false)

function askInstall(plugin: AvailablePlugin): void {
  installing.value = plugin
  installOpen.value = true
}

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
              <span v-if="tabCount(item.id) !== null" class="text-xs text-muted tabular-nums">
                ({{ tabCount(item.id) }})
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
            :icon="refreshing ? LoaderCircle : RefreshCw"
            :label="t('Actualizar')"
            :disabled="refreshing"
            :class="refreshing ? '[&_svg]:motion-safe:animate-spin' : ''"
            @click="refreshTab"
          />
        </div>

        <PluginList
          v-if="tab === 'installed'"
          role="tabpanel"
          @uninstall="askUninstall"
          @explore="tab = 'explore'"
        />
        <AvailableList v-else-if="tab === 'explore'" role="tabpanel" @install="askInstall" />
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

    <PluginInstallDialog
      v-model:open="installOpen"
      :plugin="installing"
      @install="store.install($event)"
    />
    <CommandAcceptDialog />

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

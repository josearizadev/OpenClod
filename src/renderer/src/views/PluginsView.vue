<script setup lang="ts">
import { t } from '../i18n'
import { LoaderCircle, RefreshCw, Search } from 'lucide-vue-next'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import type { AvailablePlugin, InstalledPlugin, Marketplace } from '../../../shared/plugins'
import AvailableDetailPanel from '../components/plugins/AvailableDetailPanel.vue'
import AvailableList from '../components/plugins/AvailableList.vue'
import CommandAcceptDialog from '../components/plugins/CommandAcceptDialog.vue'
import PluginDetailPanel from '../components/plugins/PluginDetailPanel.vue'
import PluginInstallDialog from '../components/plugins/PluginInstallDialog.vue'
import MarketplaceAddDialog from '../components/plugins/MarketplaceAddDialog.vue'
import MarketplaceList from '../components/plugins/MarketplaceList.vue'
import PluginList from '../components/plugins/PluginList.vue'
import ConfirmDialog from '../components/ui/ConfirmDialog.vue'
import Expand from '../components/ui/Expand.vue'
import IconButton from '../components/ui/IconButton.vue'
import { pluginsFromMarketplace } from '../lib/plugins'
import { usePluginsStore } from '../stores/plugins'

/**
 * Plugins de Claude Code: pestañas y, a la derecha, la ficha del plugin elegido. Todo cambio lo
 * hace Claude Code con `claude plugin …`.
 */
const store = usePluginsStore()

type Tab = 'installed' | 'explore' | 'marketplaces'
const TABS: { id: Tab; label: string }[] = [
  { id: 'installed', label: t('Instalados') },
  { id: 'explore', label: t('Explorar') },
  { id: 'marketplaces', label: t('Marketplaces') }
]
const tab = ref<Tab>('installed')

function tabCount(id: Tab): number | null {
  if (id === 'installed') return store.loaded ? store.installed.length : null
  if (id === 'marketplaces') return store.marketplacesLoaded ? store.marketplaces.length : null
  return store.exploreLoaded && store.catalogSize > 0 ? store.catalogSize : null
}

/** «Actualizar» vuelve a leer lo de la pestaña abierta; en Explorar, sin la caché del main. */
const refreshing = computed(() => {
  if (tab.value === 'explore') return store.exploreLoading || store.catalogStale
  if (tab.value === 'marketplaces') return store.marketplacesLoading
  return store.loading
})

function refreshTab(): void {
  if (tab.value === 'explore') void store.loadExplore({ refresh: true })
  else if (tab.value === 'marketplaces') void store.loadMarketplaces()
  else void store.refresh()
}

const searchLabel = computed(() =>
  tab.value === 'marketplaces' ? t('Buscar marketplaces') : t('Buscar plugins')
)

const addOpen = ref(false)

const removingMarketplace = ref<Marketplace | null>(null)
const removeMarketplaceOpen = ref(false)
/** Claude Code los desinstala al quitar el marketplace. */
const affected = computed(() =>
  removingMarketplace.value
    ? pluginsFromMarketplace(store.installed, removingMarketplace.value.name)
    : []
)

function askRemoveMarketplace(marketplace: Marketplace): void {
  removingMarketplace.value = marketplace
  removeMarketplaceOpen.value = true
}

function confirmRemoveMarketplace(): void {
  if (removingMarketplace.value) void store.removeMarketplace(removingMarketplace.value.name)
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
              :placeholder="searchLabel"
              :aria-label="searchLabel"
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
        <MarketplaceList
          v-else
          role="tabpanel"
          @add="addOpen = true"
          @remove="askRemoveMarketplace"
        />
      </div>
    </div>

    <!-- Cambiar de plugin reutiliza el panel; cambiar de tipo de ficha cierra uno y abre el otro. -->
    <Expand axis="x" from="translateX(12px)" mode="out-in">
      <AvailableDetailPanel
        v-if="tab === 'explore' && store.exploreSelected"
        :plugin="store.exploreSelected"
        @close="store.exploreSelected = null"
        @install="store.exploreSelected && askInstall(store.exploreSelected)"
      />
      <PluginDetailPanel
        v-else-if="store.selected"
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
    <MarketplaceAddDialog v-model:open="addOpen" />

    <ConfirmDialog
      v-model:open="removeMarketplaceOpen"
      :title="t('¿Quitar «{name}»?', { name: removingMarketplace?.name ?? '' })"
      :description="
        affected.length > 0
          ? t(
              'Claude Code desinstala también los plugins que vienen de él y borra sus opciones y datos:'
            )
          : t('Sus plugins dejan de aparecer en Explorar. Puedes volver a añadirlo cuando quieras.')
      "
      :confirm-label="t('Quitar')"
      danger
      @confirm="confirmRemoveMarketplace"
    >
      <ul
        v-if="affected.length > 0"
        class="mt-3 flex max-h-40 flex-col gap-1 overflow-y-auto text-sm"
        :aria-label="t('Plugins que se desinstalan')"
      >
        <li v-for="p in affected" :key="p.id" class="truncate font-mono text-[13px]">
          {{ p.id }}
        </li>
      </ul>
    </ConfirmDialog>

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

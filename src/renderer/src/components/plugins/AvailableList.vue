<script setup lang="ts">
import { t } from '../../i18n'
import { ToggleGroupItem, ToggleGroupRoot } from 'reka-ui'
import { BadgeCheck, Check, Download, LoaderCircle } from 'lucide-vue-next'
import { computed, onMounted, ref, watch } from 'vue'
import type { AvailablePlugin } from '../../../../shared/plugins'
import {
  ALL_MARKETPLACES,
  availableMarketplaces,
  installCountLabel,
  type AvailableSort
} from '../../lib/plugins'
import { usePluginsStore } from '../../stores/plugins'

/**
 * Pestaña «Explorar»: los plugins de los marketplaces añadidos. La lista se pide al abrirla y
 * el main la guarda en memoria; mientras llega, el resto de la pantalla sigue usable.
 */
const store = usePluginsStore()
const emit = defineEmits<{ install: [plugin: AvailablePlugin] }>()

onMounted(() => {
  if (!store.availableLoaded) void store.loadAvailable()
})

const SORTS: { value: AvailableSort; label: string }[] = [
  { value: 'installs', label: t('Más instalados') },
  { value: 'name', label: t('Nombre') }
]

const sortModel = computed({
  get: () => store.exploreSort,
  // Reka manda `undefined` al volver a pulsar la opción activa: se queda como está.
  set: (value: AvailableSort | undefined) => {
    if (value) store.exploreSort = value
  }
})

const marketplaceNames = computed(() => availableMarketplaces(store.available))

/** El catálogo trae miles de entradas: se pintan por tandas. */
const PAGE = 50
const limit = ref(PAGE)
const shown = computed(() => store.filteredAvailable.slice(0, limit.value))
watch(
  () => [store.query, store.exploreMarketplace, store.exploreSort],
  () => (limit.value = PAGE)
)

const segmentItem =
  'h-6 rounded-[6px] px-2 text-xs text-muted transition-colors duration-150 hover:text-text data-[state=on]:bg-surface data-[state=on]:text-text data-[state=on]:shadow-float'
const select =
  'h-8 max-w-56 rounded-item border border-border bg-surface px-2 text-sm outline-none focus-visible:border-accent'
</script>

<template>
  <div class="flex flex-col gap-3">
    <div class="flex flex-wrap items-center gap-2">
      <select
        v-model="store.exploreMarketplace"
        :aria-label="t('Filtrar por marketplace')"
        :class="select"
        :disabled="marketplaceNames.length === 0"
      >
        <option :value="ALL_MARKETPLACES">{{ t('Todos los marketplaces') }}</option>
        <option v-for="name in marketplaceNames" :key="name" :value="name">{{ name }}</option>
      </select>
      <span class="flex-1" />
      <ToggleGroupRoot
        v-model="sortModel"
        type="single"
        :aria-label="t('Ordenar')"
        class="flex gap-0.5 rounded-item bg-surface-hover p-0.5"
      >
        <ToggleGroupItem v-for="s in SORTS" :key="s.value" :value="s.value" :class="segmentItem">
          {{ s.label }}
        </ToggleGroupItem>
      </ToggleGroupRoot>
    </div>

    <!-- Error al leer el catálogo. -->
    <div
      v-if="store.availableError && store.available.length === 0"
      class="flex flex-col items-start gap-3 rounded-dialog bg-surface p-4 shadow-float"
      role="alert"
    >
      <p class="text-danger">{{ store.availableError }}</p>
      <button
        type="button"
        class="btn-primary h-8 rounded-item bg-accent px-3 text-on-accent transition-colors duration-150 hover:bg-accent-hover"
        @click="store.loadAvailable(true)"
      >
        {{ t('Reintentar') }}
      </button>
    </div>

    <!-- Cargando por primera vez. -->
    <ul
      v-else-if="!store.availableLoaded || (store.availableLoading && store.available.length === 0)"
      class="flex flex-col gap-1"
      aria-busy="true"
      :aria-label="t('Cargando plugins disponibles')"
    >
      <li v-for="n in 6" :key="n" class="h-16 animate-pulse rounded-item bg-surface-hover" />
    </ul>

    <p v-else-if="store.available.length === 0" class="py-8 text-center text-muted">
      {{ t('Tus marketplaces no ofrecen ningún plugin') }}
    </p>

    <p v-else-if="store.filteredAvailable.length === 0" class="py-8 text-center text-muted">
      {{ t('Ningún plugin coincide con el filtro') }}
    </p>

    <template v-else>
      <ul class="flex flex-col gap-0.5" :aria-label="t('Plugins disponibles')">
        <li
          v-for="plugin in shown"
          :key="plugin.id"
          class="flex items-center gap-3 rounded-item px-3 py-2 transition-colors duration-150 hover:bg-surface-hover"
        >
          <div class="min-w-0 flex-1">
            <span class="flex min-w-0 items-center gap-2">
              <span class="truncate font-medium" :title="plugin.id">{{ plugin.name }}</span>
              <span
                v-if="plugin.official"
                class="inline-flex shrink-0 items-center gap-1 rounded-full border border-border px-2 py-0.5 text-xs text-muted"
              >
                <BadgeCheck :size="12" :stroke-width="1.75" aria-hidden="true" />
                {{ t('Oficial') }}
              </span>
            </span>
            <p v-if="plugin.description" class="line-clamp-2 text-sm text-muted">
              {{ plugin.description }}
            </p>
            <span class="block truncate text-xs text-muted">
              {{ plugin.marketplace
              }}<template v-if="plugin.installCount !== undefined">
                · {{ installCountLabel(plugin.installCount) }}</template
              >
            </span>
          </div>

          <span
            v-if="store.isInstalled(plugin)"
            class="inline-flex h-8 shrink-0 items-center gap-1.5 px-3 text-sm text-muted"
          >
            <Check :size="16" :stroke-width="1.75" aria-hidden="true" />
            {{ t('Instalado') }}
          </span>
          <button
            v-else
            type="button"
            :disabled="store.isBusy(plugin.id)"
            :aria-label="t('Instalar {name}', { name: plugin.name })"
            class="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-item border border-border px-3 text-sm transition-colors duration-150 hover:bg-surface-hover disabled:opacity-50"
            @click="emit('install', plugin)"
          >
            <component
              :is="store.isBusy(plugin.id) ? LoaderCircle : Download"
              :size="16"
              :stroke-width="1.75"
              :class="store.isBusy(plugin.id) ? 'motion-safe:animate-spin' : ''"
              aria-hidden="true"
            />
            {{ store.isBusy(plugin.id) ? t('Instalando…') : t('Instalar') }}
          </button>
        </li>
      </ul>
      <button
        v-if="shown.length < store.filteredAvailable.length"
        type="button"
        class="h-8 self-center rounded-item px-3 text-sm text-muted transition-colors duration-150 hover:bg-surface-hover hover:text-text"
        @click="limit += PAGE"
      >
        {{
          t('Mostrar más ({n} de {total})', {
            n: shown.length,
            total: store.filteredAvailable.length
          })
        }}
      </button>
    </template>

    <!-- Hay lista, pero falló el último refresco. -->
    <p
      v-if="store.availableError && store.available.length > 0"
      class="text-sm text-danger"
      role="alert"
    >
      {{ t('No se pudo actualizar la lista: {error}', { error: store.availableError }) }}
    </p>
  </div>
</template>

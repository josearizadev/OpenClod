<script setup lang="ts">
import { t, tag } from '../../i18n'
import { ToggleGroupItem, ToggleGroupRoot } from 'reka-ui'
import { LoaderCircle, ShieldCheck } from 'lucide-vue-next'
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import type { AvailablePlugin, AvailableSort } from '../../../../shared/plugins'
import { relativeTime } from '../../lib/dates'
import {
  ALL_CATEGORIES,
  ALL_MARKETPLACES,
  categoryLabel,
  pluginCountLabel
} from '../../lib/plugins'
import { usePluginsStore } from '../../stores/plugins'
import AvailableRow from './AvailableRow.vue'

/**
 * Pestaña «Explorar»: los plugins de los marketplaces añadidos. El main filtra y ordena el
 * catálogo y manda páginas; las siguientes llegan solas al acercarse al final de la lista.
 */
const store = usePluginsStore()
const emit = defineEmits<{ install: [plugin: AvailablePlugin] }>()

onMounted(() => store.ensureExplore())

const SORTS: { value: AvailableSort; label: string; hint: string }[] = [
  {
    value: 'installs',
    label: t('Populares'),
    hint: t('Por instalaciones; solo algunos marketplaces dan el dato')
  },
  { value: 'recent', label: t('Recientes'), hint: t('Por fecha de actualización') },
  { value: 'name', label: t('Nombre'), hint: t('Por orden alfabético') }
]

/** Sin ningún plugin con fecha (o con instalaciones), ese orden no se ofrece. */
const sorts = computed(() =>
  store.exploreLoaded ? SORTS.filter((s) => store.sortAvailable(s.value)) : SORTS
)

const sortModel = computed({
  get: () => store.exploreSort,
  // Reka manda `undefined` al volver a pulsar la opción activa: se queda como está.
  set: (value: AvailableSort | undefined) => {
    if (value) store.exploreSort = value
  }
})

const marketplaces = computed(() =>
  [...store.exploreFacets.marketplaces].sort((a, b) => a.name.localeCompare(b.name))
)
const categories = computed(() =>
  [...store.exploreFacets.categories].sort((a, b) =>
    categoryLabel(a.name).localeCompare(categoryLabel(b.name))
  )
)

const filtering = computed(
  () =>
    store.query.trim() !== '' ||
    store.exploreMarketplace !== ALL_MARKETPLACES ||
    store.exploreCategory !== ALL_CATEGORIES ||
    store.exploreReviewed
)

function clearFilters(): void {
  store.query = ''
  store.exploreMarketplace = ALL_MARKETPLACES
  store.exploreCategory = ALL_CATEGORIES
  store.exploreReviewed = false
}

/** Para las fechas relativas («hace 3 días»); se renueva con cada página. */
const now = ref(new Date())
watch(
  () => store.exploreItems,
  () => (now.value = new Date())
)

// Scroll infinito: un centinela al final de la lista pide la página siguiente al acercarse.
const sentinel = ref<HTMLElement | null>(null)
let observer: IntersectionObserver | null = null

onMounted(() => {
  observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) void store.loadMoreExplore()
    },
    { rootMargin: '600px 0px' }
  )
})
onUnmounted(() => observer?.disconnect())
watch(sentinel, (el, before) => {
  if (before) observer?.unobserve(before)
  if (el) observer?.observe(el)
})
// Si tras una página el centinela sigue a la vista, el observador no vuelve a avisar: se le
// vuelve a dar para que mire otra vez.
watch(
  () => store.exploreItems.length,
  () =>
    void nextTick(() => {
      const el = sentinel.value
      if (!el || !observer) return
      observer.unobserve(el)
      observer.observe(el)
    })
)

const numbers = new Intl.NumberFormat(tag)

/** «12 plugins», o «12 de 6.943» con un filtro puesto. */
const summary = computed(() =>
  filtering.value
    ? t('{n} de {total}', {
        n: numbers.format(store.exploreTotal),
        total: numbers.format(store.catalogSize)
      })
    : pluginCountLabel(store.catalogSize)
)

const fetchedLabel = computed(() =>
  store.catalogFetchedAt
    ? relativeTime(new Date(store.catalogFetchedAt).toISOString(), now.value)
    : null
)

const segmentItem =
  'h-6 rounded-[6px] px-2 text-xs text-muted transition-colors duration-150 hover:text-text data-[state=on]:bg-surface data-[state=on]:text-text data-[state=on]:shadow-float'
const select =
  'h-8 max-w-48 rounded-item border border-border bg-surface px-2 text-sm outline-none focus-visible:border-accent disabled:opacity-50'
</script>

<template>
  <div class="flex flex-col gap-3">
    <div class="flex flex-wrap items-center gap-2">
      <select
        v-model="store.exploreMarketplace"
        :aria-label="t('Filtrar por marketplace')"
        :class="select"
        :disabled="marketplaces.length === 0"
      >
        <option :value="ALL_MARKETPLACES">{{ t('Todos los marketplaces') }}</option>
        <option v-for="m in marketplaces" :key="m.name" :value="m.name">
          {{ m.name }} ({{ m.count }})
        </option>
      </select>
      <select
        v-model="store.exploreCategory"
        :aria-label="t('Filtrar por categoría')"
        :class="select"
        :disabled="categories.length === 0"
      >
        <option :value="ALL_CATEGORIES">{{ t('Todas las categorías') }}</option>
        <option v-for="c in categories" :key="c.name" :value="c.name">
          {{ categoryLabel(c.name) }} ({{ c.count }})
        </option>
      </select>
      <label
        class="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-item border border-border px-2 text-sm transition-colors duration-150 hover:bg-surface-hover has-[:checked]:border-accent has-[:checked]:text-accent-text"
        :title="t('Solo los que ha revisado Anthropic o un socio')"
      >
        <input v-model="store.exploreReviewed" type="checkbox" class="sr-only" />
        <ShieldCheck :size="14" :stroke-width="1.75" aria-hidden="true" />
        {{ t('Revisados') }}
      </label>
      <span class="flex-1" />
      <ToggleGroupRoot
        v-model="sortModel"
        type="single"
        :aria-label="t('Ordenar')"
        class="flex gap-0.5 rounded-item bg-surface-hover p-0.5"
      >
        <ToggleGroupItem
          v-for="s in sorts"
          :key="s.value"
          :value="s.value"
          :title="s.hint"
          :class="segmentItem"
        >
          {{ s.label }}
        </ToggleGroupItem>
      </ToggleGroupRoot>
    </div>

    <!-- Error al leer el catálogo. -->
    <div
      v-if="store.exploreError && store.exploreItems.length === 0"
      class="flex flex-col items-start gap-3 rounded-dialog bg-surface p-4 shadow-float"
      role="alert"
    >
      <p class="text-danger">{{ store.exploreError }}</p>
      <button
        type="button"
        class="btn-primary h-8 rounded-item bg-accent px-3 text-on-accent transition-colors duration-150 hover:bg-accent-hover"
        @click="store.loadExplore({ refresh: true })"
      >
        {{ t('Reintentar') }}
      </button>
    </div>

    <!-- Cargando por primera vez. -->
    <ul
      v-else-if="!store.exploreLoaded"
      class="flex flex-col gap-1"
      aria-busy="true"
      :aria-label="t('Cargando plugins disponibles')"
    >
      <li v-for="n in 6" :key="n" class="h-[4.5rem] animate-pulse rounded-item bg-surface-hover" />
    </ul>

    <p v-else-if="store.catalogSize === 0" class="py-8 text-center text-muted">
      {{ t('Tus marketplaces no ofrecen ningún plugin') }}
    </p>

    <template v-else>
      <div class="flex items-center gap-2 px-3 text-xs text-muted">
        <span class="tabular-nums">{{ summary }}</span>
        <button
          v-if="filtering"
          type="button"
          class="rounded-item px-1 hover:text-text"
          @click="clearFilters"
        >
          {{ t('Quitar filtros') }}
        </button>
        <span class="flex-1" />
        <span v-if="store.catalogStale" class="inline-flex items-center gap-1">
          <LoaderCircle :size="12" class="motion-safe:animate-spin" aria-hidden="true" />
          {{ t('Actualizando el catálogo…') }}
        </span>
        <span v-else-if="fetchedLabel">{{ t('Catálogo de {when}', { when: fetchedLabel }) }}</span>
      </div>

      <p v-if="store.exploreTotal === 0" class="py-8 text-center text-muted">
        {{ t('Ningún plugin coincide con el filtro') }}
      </p>

      <ul
        v-else
        :class="[
          'flex flex-col gap-0.5 transition-opacity duration-150',
          store.exploreLoading ? 'opacity-60' : ''
        ]"
        :aria-label="t('Plugins disponibles')"
        :aria-busy="store.exploreLoading"
      >
        <AvailableRow
          v-for="plugin in store.exploreItems"
          :key="plugin.id"
          :plugin="plugin"
          :now="now"
          :selected="store.exploreSelected?.id === plugin.id"
          @open="store.exploreSelected = plugin"
          @install="emit('install', plugin)"
        />
      </ul>

      <div v-if="store.exploreHasMore" ref="sentinel" class="flex justify-center py-2">
        <button
          type="button"
          :disabled="store.exploreLoadingMore"
          class="inline-flex h-8 items-center gap-1.5 rounded-item px-3 text-sm text-muted transition-colors duration-150 hover:bg-surface-hover hover:text-text"
          @click="store.loadMoreExplore()"
        >
          <LoaderCircle
            v-if="store.exploreLoadingMore"
            :size="14"
            class="motion-safe:animate-spin"
            aria-hidden="true"
          />
          {{
            t('Mostrar más ({n} de {total})', {
              n: store.exploreItems.length,
              total: store.exploreTotal
            })
          }}
        </button>
      </div>
    </template>

    <!-- Hay lista, pero falló la última lectura. -->
    <p
      v-if="store.exploreError && store.exploreItems.length > 0"
      class="text-sm text-danger"
      role="alert"
    >
      {{ t('No se pudo actualizar la lista: {error}', { error: store.exploreError }) }}
    </p>
  </div>
</template>

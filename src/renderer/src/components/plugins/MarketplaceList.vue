<script setup lang="ts">
import { t } from '../../i18n'
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuRoot,
  DropdownMenuTrigger
} from 'reka-ui'
import { BadgeCheck, LoaderCircle, MoreHorizontal, Plus, RefreshCw, Trash2 } from 'lucide-vue-next'
import { computed, onMounted } from 'vue'
import type { Marketplace } from '../../../../shared/plugins'
import { pluginCountLabel, sortMarketplaces } from '../../lib/plugins'
import { UPDATE_ALL, usePluginsStore } from '../../stores/plugins'

/**
 * Pestaña «Marketplaces»: los añadidos y el que trae Claude Code de serie. Cada cambio vuelve a
 * leer el catálogo de Explorar.
 */
const store = usePluginsStore()
const emit = defineEmits<{ add: []; remove: [marketplace: Marketplace] }>()

onMounted(() => {
  void store.loadMarketplaces()
  // Para contar los plugins de cada uno: los da cualquier página de Explorar.
  store.ensureExplore()
})

const counts = computed(() =>
  store.exploreLoaded
    ? new Map(store.exploreFacets.marketplaces.map((m) => [m.name, m.count]))
    : null
)

const list = computed(() => {
  const text = store.query.trim().toLocaleLowerCase()
  return sortMarketplaces(store.marketplaces).filter(
    (m) =>
      !text ||
      m.name.toLocaleLowerCase().includes(text) ||
      m.source.toLocaleLowerCase().includes(text)
  )
})

function count(m: Marketplace): number | undefined {
  return counts.value?.get(m.name) ?? m.pluginCount
}

const busy = computed(() => store.marketplaceBusy !== null)
const updatingAll = computed(() => store.marketplaceBusy === UPDATE_ALL)
const canUpdateAll = computed(() => store.marketplaces.some((m) => !m.builtIn))

const itemClass =
  'flex h-8 cursor-default items-center gap-2 rounded-item px-2 outline-none select-none data-[highlighted]:bg-surface-hover data-[disabled]:opacity-50'
</script>

<template>
  <div class="flex flex-col gap-3">
    <div class="flex flex-wrap items-center gap-2">
      <button
        type="button"
        :disabled="busy"
        class="btn-primary inline-flex h-8 items-center gap-2 rounded-item bg-accent px-3 text-sm text-on-accent transition-colors duration-150 hover:bg-accent-hover disabled:opacity-50"
        @click="emit('add')"
      >
        <Plus :size="16" :stroke-width="1.75" aria-hidden="true" />
        {{ t('Añadir marketplace') }}
      </button>
      <span class="flex-1" />
      <button
        v-if="canUpdateAll"
        type="button"
        :disabled="busy"
        class="inline-flex h-8 items-center gap-2 rounded-item px-3 text-sm transition-colors duration-150 hover:bg-surface-hover disabled:opacity-50"
        @click="store.updateMarketplace()"
      >
        <component
          :is="updatingAll ? LoaderCircle : RefreshCw"
          :size="16"
          :stroke-width="1.75"
          :class="updatingAll ? 'motion-safe:animate-spin' : ''"
          aria-hidden="true"
        />
        {{ updatingAll ? t('Actualizando…') : t('Actualizar todos') }}
      </button>
    </div>

    <!-- Error al leer la lista. -->
    <div
      v-if="store.marketplacesError && store.marketplaces.length === 0"
      class="flex flex-col items-start gap-3 rounded-dialog bg-surface p-4 shadow-float"
      role="alert"
    >
      <p class="text-danger">{{ store.marketplacesError }}</p>
      <button
        type="button"
        class="btn-primary h-8 rounded-item bg-accent px-3 text-on-accent transition-colors duration-150 hover:bg-accent-hover"
        @click="store.loadMarketplaces()"
      >
        {{ t('Reintentar') }}
      </button>
    </div>

    <!-- Cargando por primera vez. -->
    <ul
      v-else-if="!store.marketplacesLoaded && store.marketplaces.length === 0"
      class="flex flex-col gap-1"
      aria-busy="true"
      :aria-label="t('Cargando marketplaces')"
    >
      <li v-for="n in 3" :key="n" class="h-12 animate-pulse rounded-item bg-surface-hover" />
    </ul>

    <p v-else-if="list.length === 0" class="py-8 text-center text-muted">
      {{
        store.marketplaces.length === 0
          ? t('No tienes ningún marketplace')
          : t('Ningún marketplace coincide con el filtro')
      }}
    </p>

    <ul v-else class="flex flex-col gap-0.5" :aria-label="t('Marketplaces')">
      <li
        v-for="m in list"
        :key="m.name"
        class="flex items-center gap-3 rounded-item px-3 py-2 transition-colors duration-150 hover:bg-surface-hover"
      >
        <div class="min-w-0 flex-1">
          <span class="flex min-w-0 items-center gap-2">
            <span class="truncate font-medium">{{ m.name }}</span>
            <span
              v-if="m.official"
              class="inline-flex shrink-0 items-center gap-1 rounded-full border border-border px-2 py-0.5 text-xs text-muted"
            >
              <BadgeCheck :size="12" :stroke-width="1.75" aria-hidden="true" />
              {{ t('Oficial') }}
            </span>
            <span
              v-if="m.builtIn"
              class="shrink-0 rounded-full border border-border px-2 py-0.5 text-xs text-muted"
              :title="t('Viene con Claude Code y no se puede quitar')"
            >
              {{ t('De serie') }}
            </span>
          </span>
          <span class="block truncate text-xs text-muted" :title="m.source">
            <span class="font-mono">{{ m.source }}</span
            ><template v-if="count(m) !== undefined"> · {{ pluginCountLabel(count(m)!) }}</template>
          </span>
        </div>

        <LoaderCircle
          v-if="store.marketplaceBusy === m.name"
          :size="16"
          :stroke-width="1.75"
          class="shrink-0 text-muted motion-safe:animate-spin"
          :aria-label="t('En curso…')"
        />

        <DropdownMenuRoot v-if="!m.builtIn">
          <DropdownMenuTrigger
            :aria-label="t('Más acciones de {name}', { name: m.name })"
            :title="t('Más acciones')"
            class="inline-flex size-8 shrink-0 items-center justify-center rounded-item text-muted transition-colors duration-150 hover:bg-surface-hover hover:text-text data-[state=open]:bg-surface-hover data-[state=open]:text-text"
          >
            <MoreHorizontal :size="18" :stroke-width="1.75" />
          </DropdownMenuTrigger>
          <DropdownMenuPortal>
            <DropdownMenuContent
              align="end"
              side="bottom"
              :side-offset="4"
              :collision-padding="8"
              class="z-30 min-w-48 rounded-menu bg-surface p-1 text-text shadow-float"
            >
              <DropdownMenuItem
                :class="itemClass"
                :disabled="busy"
                @select="store.updateMarketplace(m.name)"
              >
                <RefreshCw :size="16" :stroke-width="1.75" class="shrink-0" />
                {{ t('Actualizar') }}
              </DropdownMenuItem>
              <DropdownMenuItem
                :class="[itemClass, 'text-danger']"
                :disabled="busy"
                @select="emit('remove', m)"
              >
                <Trash2 :size="16" :stroke-width="1.75" class="shrink-0" />
                {{ t('Quitar…') }}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenuPortal>
        </DropdownMenuRoot>
        <span v-else class="size-8 shrink-0" aria-hidden="true" />
      </li>
    </ul>

    <!-- Hay lista, pero falló el último refresco. -->
    <p
      v-if="store.marketplacesError && store.marketplaces.length > 0"
      class="text-sm text-danger"
      role="alert"
    >
      {{ t('No se pudo actualizar la lista: {error}', { error: store.marketplacesError }) }}
    </p>
  </div>
</template>

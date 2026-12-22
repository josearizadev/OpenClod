<script setup lang="ts">
import { t } from '../../i18n'
import { ToggleGroupItem, ToggleGroupRoot } from 'reka-ui'
import { LoaderCircle, RefreshCw } from 'lucide-vue-next'
import { computed } from 'vue'
import type { InstalledPlugin } from '../../../../shared/plugins'
import { UPDATE_ALL, usePluginsStore, type InstalledFilter } from '../../stores/plugins'
import PluginRow from './PluginRow.vue'

/** Pestaña «Instalados»: filtro por estado, «Actualizar todos» y una fila por plugin. */
const store = usePluginsStore()
const emit = defineEmits<{ uninstall: [plugin: InstalledPlugin]; explore: [] }>()

const FILTERS: { value: InstalledFilter; label: string }[] = [
  { value: 'all', label: t('Todos') },
  { value: 'enabled', label: t('Activados') },
  { value: 'disabled', label: t('Desactivados') }
]

const filterModel = computed({
  get: () => store.filter,
  // Reka manda `undefined` al volver a pulsar la opción activa: se queda como está.
  set: (value: InstalledFilter | undefined) => {
    if (value) store.filter = value
  }
})

const updatingAll = computed(() => store.busy.has(UPDATE_ALL))

function select(id: string): void {
  store.selectedId = store.selectedId === id ? null : id
}

const segmentItem =
  'h-6 rounded-[6px] px-2 text-xs text-muted transition-colors duration-150 hover:text-text data-[state=on]:bg-surface data-[state=on]:text-text data-[state=on]:shadow-float'
</script>

<template>
  <div class="flex flex-col gap-3">
    <div class="flex flex-wrap items-center gap-2">
      <ToggleGroupRoot
        v-model="filterModel"
        type="single"
        :aria-label="t('Filtrar por estado')"
        class="flex gap-0.5 rounded-item bg-surface-hover p-0.5"
      >
        <ToggleGroupItem v-for="f in FILTERS" :key="f.value" :value="f.value" :class="segmentItem">
          {{ f.label }}
        </ToggleGroupItem>
      </ToggleGroupRoot>
      <span class="flex-1" />
      <button
        v-if="store.installed.length > 0"
        type="button"
        :disabled="updatingAll"
        class="inline-flex h-8 items-center gap-2 rounded-item px-3 text-sm transition-colors duration-150 hover:bg-surface-hover disabled:opacity-50"
        @click="store.update()"
      >
        <component
          :is="updatingAll ? LoaderCircle : RefreshCw"
          :size="16"
          :stroke-width="1.75"
          :class="updatingAll ? 'motion-safe:animate-spin' : ''"
        />
        {{ updatingAll ? t('Actualizando…') : t('Actualizar todos') }}
      </button>
    </div>

    <!-- Error al leer la lista. -->
    <div
      v-if="store.error && store.installed.length === 0"
      class="flex flex-col items-start gap-3 rounded-dialog bg-surface p-4 shadow-float"
      role="alert"
    >
      <p class="text-danger">{{ store.error }}</p>
      <button
        type="button"
        class="btn-primary h-8 rounded-item bg-accent px-3 text-on-accent transition-colors duration-150 hover:bg-accent-hover"
        @click="store.refresh()"
      >
        {{ t('Reintentar') }}
      </button>
    </div>

    <!-- Cargando por primera vez. -->
    <ul v-else-if="!store.loaded" class="flex flex-col gap-1" aria-busy="true">
      <li v-for="n in 4" :key="n" class="h-12 animate-pulse rounded-item bg-surface-hover" />
    </ul>

    <div v-else-if="store.installed.length === 0" class="flex flex-col items-center gap-3 py-8">
      <p class="text-muted">{{ t('Aún no tienes plugins') }}</p>
      <button
        type="button"
        class="btn-primary h-8 rounded-item bg-accent px-3 text-on-accent transition-colors duration-150 hover:bg-accent-hover"
        @click="emit('explore')"
      >
        {{ t('Explorar plugins') }}
      </button>
    </div>

    <p v-else-if="store.filtered.length === 0" class="py-8 text-center text-muted">
      {{ t('Ningún plugin coincide con el filtro') }}
    </p>

    <ul v-else class="flex flex-col gap-0.5" :aria-label="t('Plugins instalados')">
      <PluginRow
        v-for="plugin in store.filtered"
        :key="plugin.id"
        :plugin="plugin"
        :busy="store.isBusy(plugin.id)"
        :selected="store.selectedId === plugin.id"
        :missing="store.missingOptions[plugin.id] ?? 0"
        @select="select(plugin.id)"
        @toggle="store.setEnabled(plugin.id, $event)"
        @update="store.update(plugin.id)"
        @configure="store.configure(plugin.id)"
        @uninstall="emit('uninstall', plugin)"
      />
    </ul>

    <!-- Hay lista, pero falló el último refresco. -->
    <p v-if="store.error && store.installed.length > 0" class="text-sm text-danger" role="alert">
      {{ t('No se pudo actualizar la lista: {error}', { error: store.error }) }}
    </p>
  </div>
</template>

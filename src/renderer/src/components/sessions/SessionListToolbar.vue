<script setup lang="ts">
import { t } from '../../i18n'
import { RefreshCw } from 'lucide-vue-next'
import { computed } from 'vue'
import { useSessionsStore } from '../../stores/sessions'
import ListViewSwitch from './ListViewSwitch.vue'
import ListFilter from './ListFilter.vue'

/**
 * Barra de la lista, pegada arriba al desplazarse: «Activas · Archivadas (N)» (si hay algo
 * archivado), «Filtrar» (por estado o etiqueta) y «Actualizar». `stuck`: la lista ha hecho
 * scroll y la barra lleva borde inferior.
 */
defineProps<{ archived: number; stuck: boolean }>()

const sessions = useSessionsStore()
const running = computed(() => sessions.status?.running ?? false)
</script>

<template>
  <div
    class="sticky top-0 z-10 -mx-3 flex h-10 items-center gap-1.5 border-b bg-bg-sidebar px-3 transition-colors duration-150"
    :class="stuck ? 'border-border' : 'border-transparent'"
    :data-stuck="stuck || undefined"
  >
    <ListViewSwitch v-if="archived > 0" :archived="archived" />
    <span v-if="archived === 0" class="flex-1" aria-hidden="true" />
    <ListFilter />
    <button
      type="button"
      :disabled="sessions.refreshing"
      :aria-label="running ? t('Actualizando sesiones') : t('Actualizar sesiones')"
      :title="running ? t('Actualizando…') : t('Actualizar')"
      class="no-drag inline-flex size-7 items-center justify-center rounded-item text-muted transition-colors duration-150 hover:bg-surface-hover hover:text-text disabled:pointer-events-none"
      @click="sessions.refresh()"
    >
      <RefreshCw
        :size="14"
        :stroke-width="1.75"
        :class="running || sessions.refreshing ? 'animate-spin' : ''"
      />
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { t } from '../../i18n'
import { pillView } from '../../lib/delineante'
import { useDelineanteStore } from '../../stores/delineante'
import DelineanteAvatar from './DelineanteAvatar.vue'

/**
 * Píldora del Delineante en la cabecera: sin configurar, sin servidor, libre, trabajando (con la
 * cola) o encargos por revisar. Abre y cierra su panel; sin perfil lleva a Ajustes → IA local.
 * En cabeceras estrechas queda el avatar con la insignia.
 */
const delineante = useDelineanteStore()

const name = computed(() => delineante.agent?.name ?? t('Delineante'))
const view = computed(() => pillView(delineante.status, name.value))

function onClick(): void {
  if (delineante.status?.state === 'unconfigured' && !delineante.panelOpen) {
    delineante.openSettings()
  } else delineante.togglePanel()
}
</script>

<template>
  <button
    type="button"
    class="no-drag relative mr-1 flex h-8 items-center gap-1.5 rounded-item px-1.5 text-xs transition-colors duration-150 hover:bg-surface-hover"
    :class="[
      view.muted ? 'text-muted opacity-70 hover:opacity-100' : 'text-text',
      delineante.panelOpen ? 'bg-surface-hover' : ''
    ]"
    :aria-label="view.aria"
    :title="view.aria"
    :aria-pressed="delineante.panelOpen"
    data-delineante-pill
    @click="onClick"
  >
    <span class="relative inline-flex">
      <DelineanteAvatar :size="22" />
      <span
        v-if="view.dot"
        class="absolute -right-0.5 -bottom-0.5 size-2 rounded-full ring-2 ring-bg"
        :class="view.dot === 'working' ? 'pill-working bg-delineante' : 'bg-muted'"
        aria-hidden="true"
      />
    </span>
    <span v-if="view.text" class="hidden whitespace-nowrap tabular-nums @3xl:inline">{{
      view.text
    }}</span>
    <span
      v-if="view.badge !== null"
      class="min-w-4 rounded-full bg-delineante-soft px-1 text-center text-[11px] leading-4 font-medium text-delineante tabular-nums"
      :class="delineante.status?.state === 'review' ? '@3xl:hidden' : ''"
      aria-hidden="true"
      >{{ view.badge }}</span
    >
  </button>
</template>

<style scoped>
/* El punto late mientras trabaja; sin animaciones queda fijo. */
.pill-working {
  animation: pill-pulse 1.6s ease-in-out infinite;
}

@keyframes pill-pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.35;
  }
}

@media (prefers-reduced-motion: reduce) {
  .pill-working {
    animation: none;
  }
}
</style>

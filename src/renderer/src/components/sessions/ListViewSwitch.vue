<script setup lang="ts">
import { t } from '../../i18n'
import { computed } from 'vue'
import { useSessionsStore } from '../../stores/sessions'

/** Control segmentado «Activas · Archivadas (N)»: qué vista pinta la lista. */
defineProps<{ archived: number }>()

const sessions = useSessionsStore()
const options = computed(() => [
  { value: 'active' as const, label: t('Activas') },
  { value: 'archived' as const, label: t('Archivadas') }
])

/** Flechas izquierda/derecha: cambia de opción, como un grupo de radios. */
function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
  event.preventDefault()
  sessions.view = sessions.view === 'active' ? 'archived' : 'active'
  const group = event.currentTarget as HTMLElement
  requestAnimationFrame(() => group.querySelector<HTMLElement>('[aria-checked="true"]')?.focus())
}
</script>

<template>
  <div
    role="radiogroup"
    :aria-label="t('Vista de la lista')"
    class="no-drag inline-flex h-6 items-center rounded-item bg-surface-hover p-0.5"
    @keydown="onKeydown"
  >
    <button
      v-for="option in options"
      :key="option.value"
      type="button"
      role="radio"
      :aria-checked="sessions.view === option.value"
      :tabindex="sessions.view === option.value ? 0 : -1"
      class="inline-flex h-5 items-center gap-1 rounded-[6px] px-2 text-xs transition-colors duration-150"
      :class="
        sessions.view === option.value
          ? 'bg-surface text-text shadow-float'
          : 'text-muted hover:text-text'
      "
      @click="sessions.view = option.value"
    >
      {{ option.label }}
      <span v-if="option.value === 'archived'" class="tabular-nums">{{ archived }}</span>
    </button>
  </div>
</template>

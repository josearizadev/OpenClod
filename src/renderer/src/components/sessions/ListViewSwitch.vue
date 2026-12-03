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
    class="no-drag flex h-7 min-w-0 flex-1 items-center rounded-item bg-surface-hover p-0.5"
    @keydown="onKeydown"
  >
    <button
      v-for="option in options"
      :key="option.value"
      type="button"
      role="radio"
      :aria-checked="sessions.view === option.value"
      :tabindex="sessions.view === option.value ? 0 : -1"
      class="inline-flex h-6 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-[6px] px-2 text-xs transition-colors duration-150"
      :class="
        sessions.view === option.value
          ? 'bg-surface text-text shadow-float'
          : 'text-muted hover:text-text'
      "
      @click="sessions.view = option.value"
    >
      <span class="truncate">{{ option.label }}</span>
      <span
        v-if="option.value === 'archived'"
        class="inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-border px-1 text-[10px] leading-none font-medium text-text tabular-nums"
        >{{ archived }}</span
      >
    </button>
  </div>
</template>

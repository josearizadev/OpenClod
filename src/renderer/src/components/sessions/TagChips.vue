<script setup lang="ts">
import { computed } from 'vue'

/**
 * Etiquetas de una carpeta o sesión: chips y «+N», con todas en el `title`. Cuántos chips caben
 * lo decide el ancho de la fila (contenedor `@container` del padre): 1 si es estrecha, 2 si no.
 * Se encogen antes que el nombre o la fecha, sin bajar de un mínimo para que siempre se vea alguna.
 */
const props = defineProps<{
  tags: readonly string[]
  /** Chips de 16 px: caben en una línea `text-xs` sin cambiar su alto. */
  compact?: boolean
}>()

const first = computed(() => props.tags[0])
const second = computed(() => props.tags[1])
/** Ocultas con 1 chip (fila estrecha) y con 2 (fila ancha). */
const restNarrow = computed(() => props.tags.length - 1)
const restWide = computed(() => props.tags.length - 2)
const all = computed(() => props.tags.join(', '))

const chip = computed(
  () =>
    `rounded-full bg-surface-hover px-1.5 text-[11px] text-muted ${props.compact ? 'leading-4' : 'leading-[18px]'}`
)
</script>

<template>
  <span
    v-if="first"
    class="flex min-w-[min(5.5rem,35%)] shrink-[100] items-center gap-1 overflow-hidden"
    :title="all"
  >
    <span :class="chip" class="max-w-24 min-w-0 truncate">{{ first }}</span>
    <span
      v-if="second"
      :class="chip"
      class="hidden max-w-24 min-w-0 shrink-[4] truncate @xs:inline"
      >{{ second }}</span
    >
    <span v-if="restNarrow > 0" :class="chip" class="shrink-0 tabular-nums @xs:hidden"
      >+{{ restNarrow }}</span
    >
    <span v-if="restWide > 0" :class="chip" class="hidden shrink-0 tabular-nums @xs:inline"
      >+{{ restWide }}</span
    >
  </span>
</template>

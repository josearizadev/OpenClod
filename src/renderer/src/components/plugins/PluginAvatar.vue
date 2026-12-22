<script setup lang="ts">
import { computed } from 'vue'
import { PROJECT_COLOR_CLASSES } from '../../lib/project-look'
import { monogram, monogramColor } from '../../lib/plugins'

/**
 * Icono de un plugin. Ningún catálogo trae iconos: un monograma con sus iniciales sobre un color
 * estable sacado del id, para reconocerlo de un vistazo sin pedir nada a la red.
 */
const props = withDefaults(defineProps<{ id: string; name: string; size?: 'md' | 'lg' }>(), {
  size: 'md'
})

const letters = computed(() => monogram(props.name))
const color = computed(() => PROJECT_COLOR_CLASSES[monogramColor(props.id)].text)
</script>

<template>
  <span
    :class="[
      'relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-item font-medium select-none',
      size === 'lg' ? 'size-10 text-base' : 'size-9 text-sm',
      color
    ]"
    aria-hidden="true"
  >
    <span class="absolute inset-0 bg-current opacity-15" />
    <span class="relative">{{ letters }}</span>
  </span>
</template>

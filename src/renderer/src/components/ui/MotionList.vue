<script setup lang="ts">
import { sizeHooks, type Axis } from '../../lib/motion'

/**
 * Lista cuyas entradas aparecen y se van con suavidad (un `v-for` con `key` dentro del slot):
 * cada una crece en su eje y llega desde la izquierda y algo más pequeña. Sin `tag` no añade
 * ningún elemento (los hijos quedan dentro del contenedor que ya tengas).
 */
const props = defineProps<{ tag?: string; axis?: Axis; from?: string }>()

const hooks = sizeHooks({
  axis: props.axis ?? 'y',
  from: props.from ?? 'translateX(-8px) scale(0.98)'
})
</script>

<template>
  <TransitionGroup :tag="tag" :css="false" v-bind="hooks">
    <slot />
  </TransitionGroup>
</template>

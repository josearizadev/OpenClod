<script setup lang="ts">
import { sizeHooks, type Axis } from '../../lib/motion'

/**
 * Contenido que se despliega y se pliega (un `v-if` dentro del slot): crece en alto (o en ancho,
 * `axis="x"`) mientras aparece y baja un poco; al irse, lo contrario.
 */
const props = defineProps<{
  axis?: Axis
  from?: string
  appear?: boolean
  /** Al cambiar de contenido: `out-in` saca el anterior antes de meter el nuevo. */
  mode?: 'out-in' | 'in-out'
}>()

const hooks = sizeHooks({
  ...(props.axis ? { axis: props.axis } : {}),
  ...(props.from ? { from: props.from } : {})
})
</script>

<template>
  <Transition :css="false" :appear="appear" :mode="mode" v-bind="hooks">
    <slot />
  </Transition>
</template>

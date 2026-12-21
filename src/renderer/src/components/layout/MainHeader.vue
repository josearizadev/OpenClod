<script setup lang="ts">
import { ref } from 'vue'
import { useTruncated } from '../../composables/useTruncated'
import { useUiStore } from '../../stores/ui'
import DelineantePill from '../delineante/DelineantePill.vue'
import GitChip from '../git/GitChip.vue'
import UsageMeter from '../usage/UsageMeter.vue'

const props = defineProps<{
  title: string
}>()

const ui = useUiStore()
const titleEl = ref<HTMLElement | null>(null)
const truncated = useTruncated(titleEl, () => props.title)
</script>

<template>
  <!--
    Rejilla [Git] [título] [uso + acciones]: los laterales nunca bajan de su contenido y se
    reparten el sobrante a partes iguales, así el título va centrado mientras cabe, se desplaza
    lo mínimo cuando no y, si aun así no cabe, se recorta con «…».
    Toda la cabecera arrastra la ventana; el título solo deja de hacerlo cuando está recortado,
    para que se vea su tooltip.
  -->
  <header class="main-header drag-region @container grid h-12 shrink-0 items-center gap-x-3 px-4">
    <GitChip />
    <h1
      ref="titleEl"
      class="col-start-2 row-start-1 min-w-0 truncate text-sm font-medium"
      :class="truncated ? 'no-drag' : 'pointer-events-none'"
      :title="truncated ? title : undefined"
    >
      {{ title }}
    </h1>
    <div class="header-end col-start-3 row-start-1 flex items-center justify-self-end">
      <DelineantePill v-if="ui.paulaEnabled" />
      <UsageMeter />
      <slot name="actions" />
    </div>
  </header>
</template>

<style scoped>
.main-header {
  grid-template-columns: minmax(max-content, 1fr) minmax(0, max-content) minmax(max-content, 1fr);
}

/* Hueco de los botones nativos (titleBarOverlay); sin overlay vale 0. */
.header-end {
  margin-right: calc(100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, 100vw));
}
</style>

<script setup lang="ts">
import { DraftingCompass } from 'lucide-vue-next'

/** Avatar del Delineante: compás de dibujo sobre su color suave, distinto del de Claude. */
withDefaults(defineProps<{ size?: number }>(), { size: 24 })
</script>

<template>
  <span
    class="inline-flex shrink-0 items-center justify-center rounded-full bg-delineante-soft text-delineante"
    :style="{ width: `${size}px`, height: `${size}px` }"
    aria-hidden="true"
  >
    <DraftingCompass :size="Math.round(size * 0.6)" :stroke-width="1.75" />
  </span>
</template>

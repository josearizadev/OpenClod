<script setup lang="ts">
/** Avatar de Paula: su inicial sobre su color, distinto del de Claude. */
withDefaults(defineProps<{ size?: number }>(), { size: 24 })
</script>

<template>
  <span
    class="inline-flex shrink-0 items-center justify-center rounded-full bg-paula leading-none font-semibold text-on-paula select-none"
    :style="{ width: `${size}px`, height: `${size}px`, fontSize: `${Math.round(size * 0.5)}px` }"
    aria-hidden="true"
    >P</span
  >
</template>

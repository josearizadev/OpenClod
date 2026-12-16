<script setup lang="ts">
import { t } from '../../i18n'
import { computed } from 'vue'
import type { Fit } from '../../../../shared/local-ai'

/** «¿Cabe en el equipo?» en texto llano, con un punto de color; `null` = aún se calcula. */
const props = defineProps<{ fit: Fit | null }>()

const LOOK: Record<Fit, { text: string; title: string; dot: string }> = {
  good: {
    text: t('Cabe bien'),
    title: t('Cabe entero en la gráfica: irá rápido.'),
    dot: 'bg-diff-add'
  },
  slow: {
    text: t('Cabe pero irá lento'),
    title: t('Solo cabe repartido entre la gráfica y la memoria del equipo.'),
    dot: 'bg-warning'
  },
  none: {
    text: t('No cabe'),
    title: t('No cabe en este equipo: irá muy lento o no cargará.'),
    dot: 'bg-danger'
  },
  unknown: {
    text: t('No sé si cabe'),
    title: t('El servidor no da datos para calcularlo.'),
    dot: 'bg-muted'
  }
}

const look = computed(() =>
  props.fit
    ? LOOK[props.fit]
    : { text: t('Calculando…'), title: t('Calculando…'), dot: 'bg-muted motion-safe:animate-pulse' }
)
</script>

<template>
  <span
    class="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border px-2 text-xs whitespace-nowrap text-muted"
    :title="look.title"
  >
    <span class="size-1.5 shrink-0 rounded-full" :class="look.dot" aria-hidden="true" />
    {{ look.text }}
  </span>
</template>

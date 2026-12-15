<script setup lang="ts">
import { computed } from 'vue'
import { t } from '../../i18n'
import type { JobSummary } from '../../../../shared/local-ai'
import { TONE_CLASS, jobDuration, statusLabel, statusTone } from '../../lib/delineante'
import DelineanteAvatar from './DelineanteAvatar.vue'

/**
 * Fila de un encargo en la cola, por revisar o en el historial: avatar, título, plantilla, estado,
 * duración y archivos. Al pulsarla se abre su detalle; `#actions` va a la derecha (p. ej. quitar).
 */
const props = defineProps<{ job: JobSummary; now: number }>()
const emit = defineEmits<{ open: [] }>()

const duration = computed(() => jobDuration(props.job, props.now))
const tone = computed(() => TONE_CLASS[statusTone(props.job.status)])
const files = computed(() =>
  props.job.files.length === 1 ? t('1 archivo') : t('{n} archivos', { n: props.job.files.length })
)
</script>

<template>
  <div
    class="group flex min-w-0 items-center gap-1 rounded-item transition-colors duration-150 hover:bg-surface-hover"
  >
    <slot name="handle" />
    <button
      type="button"
      class="flex min-w-0 flex-1 items-start gap-2 px-2 py-1.5 text-left"
      :title="job.title"
      @click="emit('open')"
    >
      <DelineanteAvatar :size="20" class="mt-0.5" />
      <span class="flex min-w-0 flex-1 flex-col">
        <span class="truncate text-sm">{{ job.title }}</span>
        <span class="flex min-w-0 items-center gap-1.5 text-xs text-muted">
          <span class="shrink-0 whitespace-nowrap" :class="tone">{{
            statusLabel(job.status)
          }}</span>
          <template v-if="job.template">
            <span aria-hidden="true">·</span>
            <span class="max-w-[10ch] shrink-0 truncate font-mono">{{ job.template }}</span>
          </template>
          <template v-if="job.files.length > 0">
            <span aria-hidden="true">·</span>
            <span class="min-w-0 truncate tabular-nums">{{ files }}</span>
          </template>
          <template v-if="duration">
            <span aria-hidden="true">·</span>
            <span class="shrink-0 tabular-nums">{{ duration }}</span>
          </template>
        </span>
      </span>
    </button>
    <slot name="actions" />
  </div>
</template>

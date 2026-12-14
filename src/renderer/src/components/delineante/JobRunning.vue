<script setup lang="ts">
import { Square } from 'lucide-vue-next'
import { computed } from 'vue'
import { t } from '../../i18n'
import type { JobPhase, JobStepEvent, JobSummary } from '../../../../shared/local-ai'
import { formatDuration } from '../../lib/dates'
import { jobElapsedMs, phaseLabel, stepLabel } from '../../lib/delineante'
import DelineanteAvatar from './DelineanteAvatar.vue'

/**
 * Encargo en marcha: fase y ronda, último paso, archivos tocados, tiempo y «Parar». El paso llega
 * del main como mucho cada 100 ms; el tiempo avanza con `now` entre paso y paso.
 */
const props = defineProps<{
  job: JobSummary
  step: JobStepEvent | null
  /** Cuándo llegó `step` (ms). */
  stepAt: number
  now: number
  /** Nombre del proyecto si no es el activo. */
  project?: string | null
}>()
const emit = defineEmits<{ stop: []; open: [] }>()

const phase = computed(() => {
  if (props.step) return phaseLabel(props.step)
  const status = props.job.status
  const fallback: JobPhase =
    status === 'working' || status === 'checking' || status === 'preparing' ? status : 'preparing'
  return phaseLabel({ phase: fallback, round: { kind: 'initial', n: 0, retries: 0 } })
})
const last = computed(() => (props.step?.step ? stepLabel(props.step.step) : null))
const files = computed(() => props.step?.files ?? props.job.files.length)
const elapsed = computed(() => {
  const ms = props.step
    ? props.step.elapsedMs + Math.max(0, props.now - props.stepAt)
    : jobElapsedMs(props.job, props.now)
  return ms === null ? null : formatDuration(ms)
})
</script>

<template>
  <div class="flex flex-col gap-2 rounded-item bg-surface p-3" role="status" aria-live="polite">
    <div class="flex min-w-0 items-start gap-2">
      <DelineanteAvatar :size="24" class="running-avatar mt-0.5" />
      <button
        type="button"
        class="min-w-0 flex-1 text-left"
        :title="job.title"
        @click="emit('open')"
      >
        <span class="block truncate text-sm font-medium">{{ job.title }}</span>
        <span class="block text-xs text-delineante">{{ phase }}</span>
      </button>
      <button
        type="button"
        class="inline-flex h-7 shrink-0 items-center gap-1 rounded-item border border-border px-2 text-xs transition-colors duration-150 hover:bg-surface-hover"
        @click="emit('stop')"
      >
        <Square :size="12" :stroke-width="2" aria-hidden="true" />
        {{ t('Parar') }}
      </button>
    </div>
    <p v-if="last" class="truncate font-mono text-xs text-muted" :title="last">{{ last }}</p>
    <p class="flex items-center gap-1.5 text-xs text-muted tabular-nums">
      <span>{{ files === 1 ? t('1 archivo') : t('{n} archivos', { n: files }) }}</span>
      <template v-if="elapsed">
        <span aria-hidden="true">·</span>
        <span>{{ elapsed }}</span>
      </template>
      <template v-if="project">
        <span aria-hidden="true">·</span>
        <span class="truncate">{{ project }}</span>
      </template>
    </p>
  </div>
</template>

<style scoped>
.running-avatar {
  animation: running-pulse 1.6s ease-in-out infinite;
}

@keyframes running-pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.55;
  }
}

@media (prefers-reduced-motion: reduce) {
  .running-avatar {
    animation: none;
  }
}
</style>

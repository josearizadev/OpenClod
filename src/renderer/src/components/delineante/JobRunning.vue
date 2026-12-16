<script setup lang="ts">
import { Square } from 'lucide-vue-next'
import { computed, ref, watch } from 'vue'
import { t } from '../../i18n'
import type { JobPhase, JobStepEvent, JobSummary } from '../../../../shared/local-ai'
import { formatDuration } from '../../lib/dates'
import { jobElapsedMs, phaseLabel, stepLabel } from '../../lib/delineante'
import PaulaAvatar from './PaulaAvatar.vue'

/**
 * Encargo en marcha: fase y ronda, último paso, archivos tocados, tiempo y «Parar». El paso llega
 * del main como mucho cada 100 ms; el tiempo avanza con `now` entre paso y paso. Si otro modelo
 * ocupa la gráfica, pregunta antes de liberarlo.
 */
const props = defineProps<{
  job: JobSummary
  step: JobStepEvent | null
  /** Cuándo llegó `step` (ms). */
  stepAt: number
  now: number
  /** Nombre del proyecto si no es el activo. */
  project?: string | null
  /** Servidor que se enciende o cerebro que se carga («LM Studio», «Coder»). */
  label?: string | null
}>()
const emit = defineEmits<{ stop: []; open: []; free: [free: boolean] }>()

/** Modelos ajenos que ocupan la gráfica, mientras se espera la respuesta. */
const blocked = computed(() =>
  props.step?.phase === 'blocked' ? (props.step.blocked?.foreign ?? []) : null
)
/** Ya se respondió: los botones se apagan hasta que llegue la fase siguiente. */
const answered = ref(false)
watch(blocked, () => (answered.value = false))
function answer(free: boolean): void {
  answered.value = true
  emit('free', free)
}

const phase = computed(() => {
  if (props.step) return phaseLabel(props.step, props.label ?? undefined)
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
      <PaulaAvatar :size="24" class="running-avatar mt-0.5" />
      <button
        type="button"
        class="min-w-0 flex-1 text-left"
        :title="job.title"
        @click="emit('open')"
      >
        <span class="block truncate text-sm font-medium">{{ job.title }}</span>
        <span class="block text-xs text-paula">{{ phase }}</span>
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
    <div
      v-if="blocked"
      class="flex flex-col gap-2 rounded-item border border-border bg-bg p-2.5 text-sm"
      role="alert"
    >
      <p>
        {{
          t('Hay otro modelo ocupando la gráfica ({name}). ¿Lo libero?', {
            name: blocked.join(', ')
          })
        }}
      </p>
      <div class="flex gap-2">
        <button
          type="button"
          class="h-8 rounded-item bg-paula px-3 font-medium text-on-paula transition-opacity duration-150 hover:opacity-90 disabled:opacity-40"
          :disabled="answered"
          @click="answer(true)"
        >
          {{ t('Liberar y seguir') }}
        </button>
        <button
          type="button"
          class="h-8 rounded-item border border-border px-3 transition-colors duration-150 hover:bg-surface-hover disabled:opacity-40"
          :disabled="answered"
          @click="answer(false)"
        >
          {{ t('Cancelar') }}
        </button>
      </div>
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

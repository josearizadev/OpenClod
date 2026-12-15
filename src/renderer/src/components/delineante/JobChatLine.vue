<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { t } from '../../i18n'
import type { JobSummary } from '../../../../shared/local-ai'
import { TONE_CLASS, jobDuration, statusLabel, statusTone } from '../../lib/delineante'
import { useDelineanteStore } from '../../stores/delineante'
import DelineanteAvatar from './DelineanteAvatar.vue'

/**
 * Un encargo al Delineante hecho desde la sesión: avatar, «Delineante · título», estado y duración.
 * No es parte de la conversación con Claude; al pulsarla se abre el encargo en el panel.
 */
const props = defineProps<{ job: JobSummary }>()

const delineante = useDelineanteStore()
const name = computed(() => delineante.agent?.name ?? t('Delineante'))
const tone = computed(() => TONE_CLASS[statusTone(props.job.status)])
const active = computed(() => ['preparing', 'working', 'checking'].includes(props.job.status))

// El tiempo corre mientras trabaja.
const now = ref(Date.now())
let timer: ReturnType<typeof setInterval> | null = null
watch(
  active,
  (on) => {
    if (timer) clearInterval(timer)
    timer = on ? setInterval(() => (now.value = Date.now()), 1000) : null
    now.value = Date.now()
  },
  { immediate: true }
)
onBeforeUnmount(() => {
  if (timer) clearInterval(timer)
})
const duration = computed(() => jobDuration(props.job, now.value))
</script>

<template>
  <button
    type="button"
    class="flex w-full min-w-0 items-center gap-2 rounded-item px-2 py-1.5 text-left text-sm transition-colors duration-150 hover:bg-surface-hover"
    :title="t('Abrir el encargo en el panel del Delineante')"
    data-job-line
    @click="delineante.openPanel(job.id)"
  >
    <DelineanteAvatar :size="22" />
    <span class="min-w-0 flex-1 truncate">
      <span class="font-medium text-delineante">{{ name }}</span>
      <span class="text-muted" aria-hidden="true"> · </span>
      <span>{{ job.title }}</span>
    </span>
    <span class="shrink-0 text-xs whitespace-nowrap" :class="tone">{{
      statusLabel(job.status)
    }}</span>
    <span v-if="duration" class="shrink-0 text-xs text-muted tabular-nums">{{ duration }}</span>
  </button>
</template>

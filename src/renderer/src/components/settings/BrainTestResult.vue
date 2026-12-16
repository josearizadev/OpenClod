<script setup lang="ts">
import { t } from '../../i18n'
import { Check, LoaderCircle, Minus, TriangleAlert, X } from 'lucide-vue-next'
import { computed } from 'vue'
import type { BrainTestStep } from '../../../../shared/local-ai'

/**
 * Resultado de «Probar» un cerebro: los cuatro pasos en orden, con su tiempo y su explicación. Si
 * otro modelo ocupa la gráfica, ofrece liberarlo y repetir la prueba.
 */
const props = defineProps<{
  steps: BrainTestStep[] | null
  running: boolean
  /** Qué está haciendo ahora («Encendiendo LM Studio…»). */
  activity?: string | null
}>()
const emit = defineEmits<{ freeAndRetry: [] }>()

const LABELS: Record<BrainTestStep['key'], string> = {
  server: t('Servidor accesible'),
  load: t('Cerebro cargado'),
  reply: t('Respuesta corta'),
  tools: t('Trabajo con archivos')
}

function seconds(ms: number): string {
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`
}

const blocked = computed(() => props.steps?.find((step) => step.blocked?.length) ?? null)

/** Veredicto de la prueba de herramientas, si se llegó a hacer. */
const verdict = computed(() => {
  const status = props.steps?.find((step) => step.key === 'tools')?.status
  if (status === 'ok' || status === 'warn') return 'ok'
  if (status === 'fail') return 'failed'
  return null
})
</script>

<template>
  <div class="flex flex-col gap-1.5" role="status" :aria-busy="running">
    <p v-if="running" class="flex items-center gap-1.5 text-sm text-muted">
      <LoaderCircle
        :size="14"
        :stroke-width="2"
        class="motion-safe:animate-spin"
        aria-hidden="true"
      />
      {{ activity || t('Probando el cerebro… Cargarlo puede tardar un poco.') }}
    </p>
    <template v-else-if="steps">
      <ol class="flex flex-col gap-1.5">
        <li
          v-for="(step, i) in steps"
          :key="step.key"
          class="flex min-w-0 items-start gap-2 text-sm"
        >
          <span class="mt-0.5 shrink-0">
            <Check
              v-if="step.status === 'ok'"
              :size="16"
              :stroke-width="2"
              class="text-diff-add"
              :aria-label="t('Correcto')"
            />
            <TriangleAlert
              v-else-if="step.status === 'warn'"
              :size="16"
              :stroke-width="2"
              class="text-warning"
              :aria-label="t('Con aviso')"
            />
            <X
              v-else-if="step.status === 'fail'"
              :size="16"
              :stroke-width="2"
              class="text-danger"
              :aria-label="t('Falla')"
            />
            <Minus
              v-else
              :size="16"
              :stroke-width="2"
              class="text-muted"
              :aria-label="t('Sin probar')"
            />
          </span>
          <span class="min-w-0 flex-1">
            <span class="flex items-baseline gap-2">
              <span :class="step.status === 'skipped' ? 'text-muted' : ''">
                {{ i + 1 }}. {{ LABELS[step.key] }}
              </span>
              <span v-if="step.ms !== null" class="text-xs text-muted tabular-nums">
                {{ seconds(step.ms) }}
              </span>
            </span>
            <span
              v-if="step.status !== 'skipped' && step.message !== LABELS[step.key]"
              class="block text-xs"
              :class="step.status === 'fail' ? 'text-danger' : 'text-muted'"
            >
              {{ step.message }}
            </span>
          </span>
        </li>
      </ol>
      <div v-if="blocked">
        <button
          type="button"
          class="inline-flex h-7 items-center rounded-item border border-border px-2.5 text-sm transition-colors duration-150 hover:bg-surface-hover"
          @click="emit('freeAndRetry')"
        >
          {{ t('Liberar y reintentar') }}
        </button>
      </div>
      <p v-if="verdict === 'ok'" class="text-sm text-diff-add">
        {{ t('Sabe trabajar con archivos.') }}
      </p>
      <p v-else-if="verdict === 'failed'" class="text-sm text-danger">
        {{ t('No sirve para Paula: no sabe trabajar con archivos.') }}
      </p>
    </template>
  </div>
</template>

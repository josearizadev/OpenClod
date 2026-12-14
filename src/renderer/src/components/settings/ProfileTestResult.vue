<script setup lang="ts">
import { t } from '../../i18n'
import { Check, LoaderCircle, Minus, TriangleAlert, X } from 'lucide-vue-next'
import type { ProfileTestResult, ProfileTestStepKey } from '../../../../shared/local-ai'

/** Resultado de «Probar perfil»: los cuatro pasos en orden, con su tiempo y su explicación. */
defineProps<{ result: ProfileTestResult | null; running: boolean }>()

const LABELS: Record<ProfileTestStepKey, string> = {
  server: t('Servidor accesible'),
  model: t('Modelo disponible'),
  reply: t('Respuesta corta'),
  tools: t('Llamada a herramienta')
}

function seconds(ms: number): string {
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`
}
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
      {{
        t('Probando el perfil… La primera respuesta puede tardar si el modelo se está cargando.')
      }}
    </p>
    <ol v-else-if="result" class="flex flex-col gap-1.5">
      <li
        v-for="(step, i) in result.steps"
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
  </div>
</template>

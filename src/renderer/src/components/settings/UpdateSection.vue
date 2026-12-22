<script setup lang="ts">
import { t } from '../../i18n'
import { BellRing, Download, RefreshCw, RotateCw } from 'lucide-vue-next'
import { computed, onScopeDispose, ref, watch } from 'vue'
import { useUpdateText } from '../../composables/useUpdateText'
import { relativeTime } from '../../lib/dates'
import { useUpdateStore } from '../../stores/update'

/**
 * «Actualizaciones», la primera sección de Ajustes: estado, versión instalada, última
 * comprobación y las acciones (buscar, reiniciar, instalar la omitida o volver a avisar).
 * Los errores de búsqueda o descarga se ven solo aquí.
 */
const props = defineProps<{ version: string | null }>()

const update = useUpdateStore()
const { text, icon, canCheck } = useUpdateText()

/** «hace 2 min» se pone al día con cada comprobación y cada 30 s mientras la sección está abierta. */
const now = ref(new Date())
const timer = setInterval(() => (now.value = new Date()), 30_000)
onScopeDispose(() => clearInterval(timer))
watch(
  () => update.checkedAt,
  () => (now.value = new Date())
)

const state = computed(() => update.status.state)
/** Versión omitida que se está descargando o ya está lista. */
const skipped = computed(() => {
  const s = update.status
  return (s.state === 'downloading' || s.state === 'ready') && s.skipped ? s.version : null
})
const percent = computed(() =>
  update.status.state === 'downloading' ? Math.round(update.status.percent) : null
)

const details = computed(() => {
  const parts = [t('Versión instalada: {version}', { version: props.version ?? '…' })]
  if (update.checkedAt && state.value !== 'disabled') {
    parts.push(
      t('Última comprobación: {when}', { when: relativeTime(update.checkedAt, now.value) })
    )
  }
  return parts.join(' · ')
})

const sectionTitle = 'mb-1 font-serif text-lg'
const section =
  'spot spot-dots relative isolate divide-y divide-border rounded-item border border-border bg-surface px-4'
const button =
  'inline-flex h-8 items-center gap-1.5 rounded-item border border-border px-3 text-sm hover:bg-surface-hover disabled:opacity-50 disabled:hover:bg-transparent'
const ghost =
  'inline-flex h-8 items-center gap-1.5 rounded-item px-2 text-sm hover:bg-surface-hover'
const primary =
  'btn-primary inline-flex h-8 items-center gap-1.5 rounded-item bg-accent px-3 text-sm text-on-accent transition-colors duration-150 hover:bg-accent-hover'
</script>

<template>
  <section aria-labelledby="ajustes-actualizaciones">
    <h2 id="ajustes-actualizaciones" :class="sectionTitle">{{ t('Actualizaciones') }}</h2>
    <div :class="section">
      <div class="flex min-w-0 items-center gap-4 py-3">
        <component
          :is="icon"
          :size="18"
          :stroke-width="1.75"
          aria-hidden="true"
          :class="[
            'shrink-0',
            state === 'error' ? 'text-danger' : 'text-accent-text',
            state === 'checking' ? 'motion-safe:animate-spin' : ''
          ]"
        />
        <div class="min-w-0 flex-1" aria-live="polite">
          <p class="text-sm" :class="state === 'error' ? 'text-danger' : ''">
            {{ text || t('Comprueba si hay una versión nueva.') }}
          </p>
          <p class="text-xs text-muted">{{ details }}</p>
          <div
            v-if="percent !== null"
            class="mt-2 h-1.5 overflow-hidden rounded-full bg-meter-track"
            role="progressbar"
            :aria-label="t('Progreso de la descarga')"
            :aria-valuenow="percent"
            aria-valuemin="0"
            aria-valuemax="100"
          >
            <div
              class="meter-fill h-full rounded-full bg-accent transition-[width] duration-200"
              :style="{ width: `${percent}%` }"
            />
          </div>
        </div>
        <div class="flex shrink-0 items-center gap-2">
          <button
            v-if="state === 'ready' && !skipped"
            type="button"
            :class="primary"
            @click="update.install()"
          >
            <RotateCw :size="16" :stroke-width="1.75" aria-hidden="true" />
            {{ t('Reiniciar y actualizar') }}
          </button>
          <button
            v-else-if="state !== 'ready'"
            type="button"
            :class="button"
            :disabled="!canCheck"
            @click="update.check()"
          >
            <RefreshCw :size="16" :stroke-width="1.75" aria-hidden="true" />
            {{ t('Buscar actualizaciones') }}
          </button>
        </div>
      </div>

      <div v-if="skipped" class="flex min-w-0 items-center gap-4 py-3">
        <div class="min-w-0 flex-1">
          <p class="text-sm">{{ t('Has omitido la {version}', { version: skipped }) }}</p>
          <p class="text-xs text-muted">
            {{ t('No se avisará ni se instalará al salir. Una versión posterior sí se avisa.') }}
          </p>
        </div>
        <div class="flex shrink-0 items-center gap-2">
          <button type="button" :class="ghost" @click="update.skip(null)">
            <BellRing :size="16" :stroke-width="1.75" aria-hidden="true" />
            {{ t('Volver a avisarme') }}
          </button>
          <button v-if="state === 'ready'" type="button" :class="primary" @click="update.install()">
            <Download :size="16" :stroke-width="1.75" aria-hidden="true" />
            {{ t('Instalar igualmente') }}
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

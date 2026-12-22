<script setup lang="ts">
import { t } from '../../i18n'
import {
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogRoot,
  DialogTitle
} from 'reka-ui'
import { ArrowRight, CircleAlert, Download, LoaderCircle, RotateCw } from 'lucide-vue-next'
import { computed, ref, watch } from 'vue'
import { useUpdateStore } from '../../stores/update'

/**
 * «Hay una versión nueva»: la abre el store `update` al detectar una versión sin omitir ni
 * aplazar. Cerrarla (también con Esc) equivale a «Más tarde».
 */
const update = useUpdateStore()

const installed = ref<string | null>(null)
watch(
  () => update.dialogOpen,
  async (open) => {
    if (!open || installed.value) return
    const result = await window.api.system.info()
    if (result.ok) installed.value = result.data.app
  },
  { immediate: true }
)

const open = computed({
  get: () => update.dialogOpen,
  set: (value) => {
    if (!value) update.later()
  }
})

const state = computed(() => update.status.state)
const version = computed(() => update.dialogVersion ?? '')
const percent = computed(() =>
  update.status.state === 'downloading' ? Math.round(update.status.percent) : null
)
const error = computed(() => (update.status.state === 'error' ? update.status.message : null))

const statusText = computed(() => {
  if (error.value) return error.value
  if (update.installPending) return t('Se reiniciará al terminar la descarga…')
  if (percent.value !== null) return t('Descargando… {pct} %', { pct: percent.value })
  if (state.value === 'ready') return t('Descargada y lista para instalarse.')
  return ''
})

const ghost =
  'inline-flex h-8 items-center rounded-item px-3 text-sm transition-colors duration-150 hover:bg-surface-hover'
const primary =
  'btn-primary inline-flex h-8 items-center gap-1.5 rounded-item bg-accent px-4 text-sm text-on-accent transition-colors duration-150 hover:bg-accent-hover disabled:opacity-60 disabled:hover:bg-accent'
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogPortal>
      <DialogOverlay class="fixed inset-0 z-40 bg-overlay" />
      <DialogContent
        class="fixed top-1/2 left-1/2 z-50 flex w-[min(30rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col gap-5 spot spot-dots rounded-dialog bg-surface p-6 text-text shadow-float"
        @open-auto-focus.prevent
      >
        <header class="flex items-start gap-4">
          <span
            class="inline-flex size-10 shrink-0 items-center justify-center rounded-item bg-bg-sidebar text-accent-text"
            aria-hidden="true"
          >
            <Download :size="20" :stroke-width="1.75" />
          </span>
          <div class="min-w-0">
            <DialogTitle class="font-serif text-xl leading-tight">
              {{ t('Hay una versión nueva') }}
            </DialogTitle>
            <DialogDescription
              class="mt-1 flex items-center gap-1.5 font-mono text-[13px] text-muted"
            >
              <span>{{ installed ?? '…' }}</span>
              <ArrowRight :size="13" :stroke-width="1.75" aria-hidden="true" />
              <span class="text-text">{{ version }}</span>
            </DialogDescription>
          </div>
        </header>

        <section
          v-if="statusText"
          class="flex flex-col gap-2 rounded-menu bg-bg-sidebar px-3 py-2.5 text-sm"
          aria-live="polite"
        >
          <p class="flex items-center gap-2" :class="error ? 'text-danger' : 'text-muted'">
            <CircleAlert
              v-if="error"
              :size="15"
              :stroke-width="1.75"
              class="shrink-0"
              aria-hidden="true"
            />
            <LoaderCircle
              v-else-if="update.installPending"
              :size="15"
              :stroke-width="1.75"
              class="shrink-0 text-accent-text motion-safe:animate-spin"
              aria-hidden="true"
            />
            {{ statusText }}
          </p>
          <div
            v-if="percent !== null"
            class="h-1.5 overflow-hidden rounded-full bg-meter-track"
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
        </section>

        <footer class="flex flex-wrap items-center justify-end gap-2">
          <template v-if="error">
            <button type="button" :class="primary" @click="update.later()">
              {{ t('Cerrar') }}
            </button>
          </template>
          <template v-else>
            <button
              type="button"
              :class="[ghost, 'mr-auto text-muted']"
              @click="update.skip(version)"
            >
              {{ t('Omitir esta versión') }}
            </button>
            <button type="button" :class="ghost" @click="update.later()">
              {{ t('Más tarde') }}
            </button>
            <button
              type="button"
              :class="primary"
              :disabled="update.installPending"
              @click="update.installNow()"
            >
              <RotateCw :size="15" :stroke-width="1.75" aria-hidden="true" />
              {{ t('Actualizar ahora') }}
            </button>
          </template>
        </footer>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

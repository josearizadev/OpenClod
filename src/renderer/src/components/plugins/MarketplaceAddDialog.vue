<script setup lang="ts">
import { t } from '../../i18n'
import {
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogOverlay,
  AlertDialogPortal,
  AlertDialogRoot,
  AlertDialogTitle
} from 'reka-ui'
import { CircleAlert, LoaderCircle } from 'lucide-vue-next'
import { computed, ref, watch } from 'vue'
import { MARKETPLACE_SOURCE_MAX } from '../../../../shared/plugins'
import { marketplaceSourceError } from '../../lib/plugins'
import { ADD_MARKETPLACE, usePluginsStore } from '../../stores/plugins'

/**
 * Añadir un marketplace por `owner/repo`, URL de git o ruta. Avisa de que Anthropic no revisa sus
 * plugins y enseña junto al campo por qué no se pudo añadir; se cierra solo si sale bien.
 */
const open = defineModel<boolean>('open', { required: true })
const store = usePluginsStore()

const source = ref('')
const error = ref<string | null>(null)
/** El error de forma se enseña tras el primer intento, no mientras se escribe la primera vez. */
const tried = ref(false)

watch(open, (value) => {
  if (!value) return
  source.value = ''
  error.value = null
  tried.value = false
})

watch(source, () => {
  error.value = tried.value ? marketplaceSourceError(source.value) : null
})

const adding = computed(() => store.marketplaceBusy === ADD_MARKETPLACE)

async function submit(): Promise<void> {
  if (adding.value) return
  tried.value = true
  error.value = marketplaceSourceError(source.value)
  if (error.value) return
  const failure = await store.addMarketplace(source.value)
  if (failure) error.value = failure
  else open.value = false
}
</script>

<template>
  <AlertDialogRoot v-model:open="open">
    <AlertDialogPortal>
      <AlertDialogOverlay class="fixed inset-0 z-40 bg-overlay" />
      <AlertDialogContent
        class="fixed top-1/2 left-1/2 z-50 w-[min(32rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 spot spot-dots rounded-dialog bg-surface p-5 text-text shadow-float"
        @escape-key-down="adding && $event.preventDefault()"
      >
        <AlertDialogTitle class="font-serif text-lg">
          {{ t('Añadir marketplace') }}
        </AlertDialogTitle>
        <AlertDialogDescription class="mt-2 text-sm text-muted">
          {{ t('Claude Code lo descarga y sus plugins aparecen en Explorar.') }}
        </AlertDialogDescription>

        <form class="mt-4 flex flex-col gap-4" novalidate @submit.prevent="submit">
          <div class="flex flex-col gap-1">
            <label for="marketplace-source" class="text-sm font-medium">{{ t('Origen') }}</label>
            <input
              id="marketplace-source"
              v-model="source"
              type="text"
              autocomplete="off"
              spellcheck="false"
              :maxlength="MARKETPLACE_SOURCE_MAX"
              :disabled="adding"
              :placeholder="t('owner/repo, URL de git o ruta de una carpeta')"
              :aria-invalid="error ? 'true' : undefined"
              :aria-describedby="error ? 'marketplace-source-error' : 'marketplace-source-hint'"
              :class="[
                'h-8 w-full min-w-0 rounded-item border bg-bg px-2 font-mono text-[13px] outline-none placeholder:font-sans placeholder:text-muted disabled:opacity-50',
                error ? 'border-danger' : 'border-border focus-visible:border-accent'
              ]"
            />
            <p
              v-if="error"
              id="marketplace-source-error"
              class="max-h-32 overflow-y-auto text-sm break-words whitespace-pre-line text-danger"
              role="alert"
            >
              {{ error }}
            </p>
            <p v-else id="marketplace-source-hint" class="text-xs text-muted">
              {{ t('Por ejemplo, anthropics/claude-plugins-official') }}
            </p>
          </div>

          <p
            class="flex gap-2 rounded-item border border-border p-3 text-sm text-warning"
            role="note"
          >
            <CircleAlert :size="16" :stroke-width="1.75" class="mt-0.5 shrink-0" />
            <span class="min-w-0">
              {{
                t(
                  'Nadie de Anthropic revisa los plugins de los marketplaces que añades. Pueden ejecutar código en tu equipo: añade solo los de fuentes en las que confíes.'
                )
              }}
            </span>
          </p>

          <div class="flex justify-end gap-2">
            <AlertDialogCancel
              :disabled="adding"
              class="h-8 rounded-item px-3 transition-colors duration-150 hover:bg-surface-hover disabled:opacity-50"
            >
              {{ t('Cancelar') }}
            </AlertDialogCancel>
            <button
              type="submit"
              :disabled="adding"
              class="btn-primary inline-flex h-8 items-center gap-2 rounded-item bg-accent px-3 text-on-accent transition-colors duration-150 hover:bg-accent-hover disabled:opacity-50"
            >
              <LoaderCircle
                v-if="adding"
                :size="16"
                :stroke-width="1.75"
                class="motion-safe:animate-spin"
                aria-hidden="true"
              />
              {{ adding ? t('Añadiendo…') : t('Añadir') }}
            </button>
          </div>
        </form>
      </AlertDialogContent>
    </AlertDialogPortal>
  </AlertDialogRoot>
</template>

<script setup lang="ts">
import {
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogRoot,
  DialogTitle
} from 'reka-ui'
import { computed, nextTick, ref, watch } from 'vue'
import { FEEDBACK_MAX } from '../../../../shared/local-ai'
import { t } from '../../i18n'

/**
 * «Corregir»: la indicación con la que el Delineante reanuda el mismo encargo. Conserva las copias
 * originales y vuelve a pasar las comprobaciones.
 */
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ send: [feedback: string] }>()

const text = ref('')
const input = ref<HTMLTextAreaElement | null>(null)
const ready = computed(() => text.value.trim().length > 0 && text.value.length <= FEEDBACK_MAX)

watch(open, async (now) => {
  if (!now) return
  text.value = ''
  await nextTick()
  input.value?.focus()
})

function send(): void {
  if (!ready.value) return
  emit('send', text.value.trim())
  open.value = false
}

function onKey(event: KeyboardEvent): void {
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault()
    send()
  }
}
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogPortal>
      <DialogOverlay class="fixed inset-0 z-40 bg-overlay" />
      <DialogContent
        class="fixed top-1/2 left-1/2 z-50 w-[min(30rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 spot spot-dots rounded-dialog bg-surface p-5 text-text shadow-float"
        @open-auto-focus.prevent="input?.focus()"
      >
        <DialogTitle class="font-serif text-lg">{{ t('Corregir el encargo') }}</DialogTitle>
        <DialogDescription class="mt-1 text-sm text-muted">
          {{
            t(
              'El Delineante sigue con el mismo encargo y esta indicación. Después se repiten las comprobaciones.'
            )
          }}
        </DialogDescription>
        <form class="mt-4 flex flex-col gap-2" @submit.prevent="send">
          <textarea
            ref="input"
            v-model="text"
            rows="5"
            :maxlength="FEEDBACK_MAX"
            :aria-label="t('Indicación para el Delineante')"
            :placeholder="t('Por ejemplo: usa camelCase en los campos.')"
            class="w-full resize-y rounded-item border border-border bg-bg px-3 py-2 text-sm text-text outline-none focus-visible:border-accent"
            @keydown="onKey"
          />
          <div class="mt-3 flex justify-end gap-2">
            <DialogClose
              type="button"
              class="h-8 rounded-item px-3 transition-colors duration-150 hover:bg-surface-hover"
            >
              {{ t('Cancelar') }}
            </DialogClose>
            <button
              type="submit"
              :disabled="!ready"
              class="btn-primary h-8 rounded-item bg-accent px-3 text-on-accent transition-colors duration-150 hover:bg-accent-hover disabled:opacity-60"
            >
              {{ t('Corregir') }}
            </button>
          </div>
        </form>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

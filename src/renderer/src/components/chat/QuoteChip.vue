<script setup lang="ts">
import { t } from '../../i18n'
import { TextQuote, X } from 'lucide-vue-next'
import { computed } from 'vue'
import type { Quote } from '../../lib/quotes'

/**
 * Ficha de una cita en el compositor: quién lo escribió y el principio del texto; el texto
 * entero al pasar el ratón y ✕ para quitarla, como un adjunto.
 */
const props = defineProps<{ quote: Quote }>()
const emit = defineEmits<{ remove: [] }>()

const author = computed(() => (props.quote.author === 'user' ? t('Tú') : 'Claude'))
const preview = computed(() => props.quote.text.replace(/\s+/g, ' '))
/** El `title` no necesita el texto entero si es enorme. */
const hint = computed(() =>
  props.quote.text.length > 2000 ? `${props.quote.text.slice(0, 2000)}…` : props.quote.text
)
</script>

<template>
  <li
    class="group relative flex h-14 max-w-64 min-w-0 items-center gap-2 rounded-item bg-surface-hover pr-7 pl-2"
    :title="hint"
  >
    <span
      class="inline-flex size-10 shrink-0 items-center justify-center rounded-[6px] bg-surface text-muted"
      aria-hidden="true"
    >
      <TextQuote :size="18" :stroke-width="1.75" />
    </span>
    <span class="flex min-w-0 flex-col">
      <span class="text-xs text-muted">{{ author }}</span>
      <span class="truncate text-sm">{{ preview }}</span>
    </span>
    <button
      type="button"
      :aria-label="t('Quitar la cita')"
      class="absolute top-1 right-1 inline-flex size-5 items-center justify-center rounded-full text-muted opacity-0 transition-opacity duration-150 group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-surface hover:text-text focus-visible:opacity-100"
      @click="emit('remove')"
    >
      <X :size="12" :stroke-width="2" />
    </button>
  </li>
</template>

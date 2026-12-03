<script setup lang="ts">
import { t } from '../../i18n'
import { Image } from 'lucide-vue-next'
import { computed } from 'vue'
import { splitQuotes } from '../../lib/quotes'
import MessageActions from '../transcript/MessageActions.vue'

const props = defineProps<{
  text: string
  /** Imágenes adjuntas: solo el número, su contenido no está disponible. */
  images?: number
  timestamp?: string
  /** Entregado pero aún no recibido por Claude: atenuado y sin acciones. */
  pending?: boolean
}>()

/** Las citas (`> …`) se pintan como bloques; el resto, tal cual. */
const segments = computed(() =>
  props.text.includes('>') ? splitQuotes(props.text) : [{ kind: 'text' as const, text: props.text }]
)
</script>

<template>
  <!-- Burbuja a la derecha, sans 16 px, texto tal cual. Acciones al pasar o con foco. -->
  <div class="group relative flex flex-col items-end">
    <div
      class="max-w-[80%] rounded-bubble bg-bubble-user px-4 py-2.5 text-base leading-relaxed whitespace-pre-wrap transition-opacity duration-300 [overflow-wrap:anywhere] motion-reduce:transition-none"
      :class="props.pending ? 'opacity-50' : ''"
    >
      <span
        v-if="props.images"
        class="mb-1 flex items-center gap-1.5 text-sm whitespace-normal text-muted"
      >
        <Image :size="14" :stroke-width="1.75" aria-hidden="true" />
        {{ props.images === 1 ? t('1 imagen') : t('{n} imágenes', { n: props.images }) }}
      </span>
      <!-- `v-text`: sin los espacios de la plantilla, que `pre-wrap` mostraría. -->
      <span data-quote="user" class="flex flex-col gap-2">
        <template v-for="(segment, index) in segments" :key="index">
          <span
            v-if="segment.kind === 'quote'"
            class="flex flex-col border-l-2 border-border pl-3 text-muted"
          >
            <span v-if="segment.label" class="text-sm font-medium" v-text="segment.label" />
            <span v-text="segment.text" />
          </span>
          <span v-else v-text="segment.text" />
        </template>
      </span>
    </div>
    <p v-if="props.pending" class="mt-1 text-xs text-muted" role="status">{{ t('Enviando…') }}</p>
    <MessageActions
      v-else
      :text="props.text"
      :timestamp="props.timestamp"
      :label="t('Copiar mensaje')"
      align="end"
    />
  </div>
</template>

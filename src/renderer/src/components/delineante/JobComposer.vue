<script setup lang="ts">
import { X } from 'lucide-vue-next'
import { computed, ref } from 'vue'
import type { ChatAttachment } from '../../../../shared/chat'
import { t } from '../../i18n'
import { delegationDraft, useDelegate } from '../../composables/useDelegate'
import type { Delegation } from '../../lib/delineante'
import Composer from '../chat/Composer.vue'
import IconButton from '../ui/IconButton.vue'
import OverlapDialog from './OverlapDialog.vue'

/**
 * «Nuevo encargo» en el panel del Delineante: el compositor de siempre en modo encargo (todo lo
 * escrito es encargo; si empieza por el nombre de una plantilla, la usa). No va ligado a ninguna
 * sesión.
 */
const emit = defineEmits<{ close: [] }>()

const { local, overlap, delegate } = useDelegate({ sessionId: () => null })

const text = ref('')
const attachments = ref<ChatAttachment[]>([])

const placeholder = computed(() => {
  const names = local.value?.templates.map((tpl) => tpl.name) ?? []
  return names.length > 0
    ? t('Describe el encargo. Empieza por {names} para usar esa plantilla.', {
        names: names.join(', ')
      })
    : t('Describe el encargo…')
})

async function onDelegate(job: Delegation): Promise<void> {
  if (await delegate(job)) return emit('close')
  const back = delegationDraft(job)
  text.value = back.text
  attachments.value = back.attachments
}
</script>

<template>
  <section
    class="mb-2 flex flex-col gap-1"
    :aria-label="t('Nuevo encargo')"
    @keydown.esc.stop="emit('close')"
  >
    <div class="flex items-center justify-between px-2">
      <h3 class="text-xs font-medium text-muted">{{ t('Nuevo encargo') }}</h3>
      <IconButton :icon="X" :label="t('Cancelar el encargo nuevo')" @click="emit('close')" />
    </div>
    <Composer
      v-if="local"
      v-model="text"
      v-model:attachments="attachments"
      :local="local"
      job-only
      hide-pickers
      :placeholder="placeholder"
      @delegate="onDelegate"
    />
    <OverlapDialog :overlap="overlap" />
  </section>
</template>

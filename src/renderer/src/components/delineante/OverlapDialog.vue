<script setup lang="ts">
import { computed } from 'vue'
import { t } from '../../i18n'
import type { PendingOverlap } from '../../composables/useDelegate'
import ConfirmDialog from '../ui/ConfirmDialog.vue'

/** El encargo nuevo toca archivos de otro que aún no se ha revisado: encargar igualmente o no. */
const props = defineProps<{ overlap: PendingOverlap | null }>()

const open = computed({
  get: () => props.overlap !== null,
  set: (value: boolean) => {
    // «Encargar igualmente» cierra el diálogo antes de avisar: se espera por si es eso.
    const pending = props.overlap
    if (!value && pending) setTimeout(() => pending.resolve(false))
  }
})
</script>

<template>
  <ConfirmDialog
    v-model:open="open"
    :title="t('Archivos de otro encargo')"
    :description="
      t(
        'Otro encargo pendiente ya toca {files}. Si encargas este, los cambios de los dos se mezclan en esos archivos.',
        { files: overlap?.paths.join(', ') ?? '' }
      )
    "
    :confirm-label="t('Encargar igualmente')"
    @confirm="overlap?.resolve(true)"
  />
</template>

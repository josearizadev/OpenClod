<script setup lang="ts">
import { t } from '../../i18n'
import { computed } from 'vue'
import { useSelectionStore } from '../../stores/selection'
import ConfirmDialog from '../ui/ConfirmDialog.vue'

/** Confirmación de «Eliminar…» con carpetas y sesiones seleccionadas a la vez. */
const selection = useSelectionStore()

const open = computed({
  get: () => selection.removeRequest !== null,
  set: (value) => {
    if (!value) selection.removeRequest = null
  }
})

const request = computed(() => selection.removeRequest ?? { folders: [], sessions: [] })
const total = computed(() => request.value.folders.length + request.value.sessions.length)
const description = computed(() => {
  const s = request.value.sessions.length
  const f = request.value.folders.length
  const sessionsText =
    s === 1
      ? t('La sesión va a la papelera del sistema.')
      : t('Las {n} sesiones van a la papelera del sistema.', { n: s })
  const foldersText =
    f === 1
      ? t('La carpeta se elimina; sus demás sesiones vuelven a la lista.')
      : t('Las {n} carpetas se eliminan; sus demás sesiones vuelven a la lista.', { n: f })
  return `${sessionsText} ${foldersText}`
})
</script>

<template>
  <ConfirmDialog
    v-model:open="open"
    :title="t('¿Eliminar {n} elementos?', { n: total })"
    :description="description"
    :confirm-label="t('Eliminar')"
    danger
    @confirm="selection.confirmRemove()"
  />
</template>

<script setup lang="ts">
import { t } from '../../i18n'
import { computed } from 'vue'
import { useFoldersStore } from '../../stores/folders'
import ConfirmDialog from '../ui/ConfirmDialog.vue'

/** Confirmación de «Eliminar carpeta…» (una o varias): sus sesiones se quedan, sin carpeta. */
const folders = useFoldersStore()

const open = computed({
  get: () => folders.removing !== null || folders.removingMany !== null,
  set: (value) => {
    if (value) return
    folders.removing = null
    folders.removingMany = null
  }
})

const title = computed(() =>
  folders.removingMany
    ? t('¿Eliminar {n} carpetas?', { n: folders.removingMany.length })
    : t('¿Eliminar la carpeta «{name}»?', { name: folders.removing?.name ?? '' })
)

async function confirm(): Promise<void> {
  const folder = folders.removing
  const many = folders.removingMany
  folders.removing = null
  folders.removingMany = null
  if (many) await folders.removeMany(many)
  else if (folder) await folders.removeMany([folder.id])
}
</script>

<template>
  <ConfirmDialog
    v-model:open="open"
    :title="title"
    :description="
      folders.removingMany
        ? t(
            'Sus sesiones no se eliminan: vuelven a la lista del proyecto. Se pierde el contexto de las carpetas.'
          )
        : t(
            'Sus sesiones no se eliminan: vuelven a la lista del proyecto. Se pierde el contexto de la carpeta.'
          )
    "
    :confirm-label="t('Eliminar')"
    danger
    @confirm="confirm"
  />
</template>

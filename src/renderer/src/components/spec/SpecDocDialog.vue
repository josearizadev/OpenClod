<script setup lang="ts">
import { t } from '../../i18n'
import {
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogRoot,
  DialogTitle
} from 'reka-ui'
import { ExternalLink, X } from 'lucide-vue-next'
import { computed, ref, watch } from 'vue'
import type { FilePreview } from '../../../../shared/files'
import { useUiStore } from '../../stores/ui'
import FilePreviewView from '../files/FilePreview.vue'
import IconButton from '../ui/IconButton.vue'

/**
 * Documento de la spec en la vista previa de archivos (solo lectura). Se relee al cambiar
 * (`version` sube con cada `spec:changed`).
 */
const props = defineProps<{ folderId: string; version: number }>()
/** Ruta relativa a la raíz de la spec (proyecto o almacén), o `null` para cerrar. */
const file = defineModel<string | null>({ required: true })

const ui = useUiStore()
const preview = ref<FilePreview | null>(null)
const error = ref<string | null>(null)
let seq = 0

async function load(): Promise<void> {
  const path = file.value
  const mine = ++seq
  if (!path) return
  const result = await window.api.files.read({ target: { specFolderId: props.folderId }, path })
  if (mine !== seq) return
  error.value = result.ok ? null : result.error.message
  preview.value = result.ok ? result.data : null
}

watch(
  () => [file.value, props.folderId] as const,
  () => {
    preview.value = null
    error.value = null
    void load()
  },
  { immediate: true }
)
watch(
  () => props.version,
  () => void load()
)

const open = computed({
  get: () => file.value !== null,
  set: (value: boolean) => {
    if (!value) file.value = null
  }
})

async function openInEditor(): Promise<void> {
  if (!file.value) return
  const result = await window.api.files.open({
    target: { specFolderId: props.folderId },
    path: file.value,
    how: 'editor'
  })
  if (!result.ok) ui.toast(result.error.message, { tone: 'danger' })
}
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogPortal>
      <DialogOverlay class="fixed inset-0 z-40 bg-overlay" />
      <DialogContent
        class="fixed top-1/2 left-1/2 z-50 flex h-[min(48rem,calc(100vh-2rem))] w-[min(52rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col rounded-dialog bg-surface text-text shadow-float"
      >
        <div class="flex shrink-0 items-center gap-2 border-b border-border px-4 py-2">
          <DialogTitle class="min-w-0 flex-1 truncate font-mono text-sm">{{ file }}</DialogTitle>
          <DialogDescription class="sr-only">{{ t('Documento de la spec') }}</DialogDescription>
          <IconButton :icon="ExternalLink" :label="t('Abrir en el editor')" @click="openInEditor" />
          <DialogClose as-child>
            <IconButton :icon="X" :label="t('Cerrar')" />
          </DialogClose>
        </div>
        <div class="min-h-0 flex-1 overflow-y-auto p-4">
          <p v-if="error" class="text-sm text-danger" role="alert">{{ error }}</p>
          <FilePreviewView v-else-if="preview" :preview="preview" />
          <div v-else class="h-24 animate-pulse rounded-item bg-surface-hover" aria-busy="true" />
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

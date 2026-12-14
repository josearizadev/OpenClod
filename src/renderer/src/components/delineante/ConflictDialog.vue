<script setup lang="ts">
import {
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogOverlay,
  AlertDialogPortal,
  AlertDialogRoot,
  AlertDialogTitle
} from 'reka-ui'
import { t } from '../../i18n'

/**
 * Rechazar con archivos que han cambiado después del Delineante: los demás ya se han restaurado.
 * «Restaurar igualmente» los pisa; «Dejar esos como están» los acepta tal como están ahora.
 */
const open = defineModel<boolean>('open', { required: true })
const props = defineProps<{ files: string[] }>()
/** Llevan la lista: al cerrarse, el padre la vacía. */
const emit = defineEmits<{ force: [files: string[]]; keep: [files: string[]] }>()
</script>

<template>
  <AlertDialogRoot v-model:open="open">
    <AlertDialogPortal>
      <AlertDialogOverlay class="fixed inset-0 z-40 bg-overlay" />
      <AlertDialogContent
        class="fixed top-1/2 left-1/2 z-50 w-[min(30rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 spot spot-dots rounded-dialog bg-surface p-5 text-text shadow-float"
      >
        <AlertDialogTitle class="font-serif text-lg">
          {{ t('Hay archivos que han cambiado') }}
        </AlertDialogTitle>
        <AlertDialogDescription class="mt-2 text-sm text-muted">
          {{
            t(
              'Estos archivos se han editado después del Delineante. Si los restauras, se pierden esos cambios. El resto ya está restaurado.'
            )
          }}
        </AlertDialogDescription>
        <ul class="mt-3 max-h-48 overflow-y-auto rounded-item bg-bg p-2">
          <li v-for="file in files" :key="file" class="truncate font-mono text-xs" :title="file">
            {{ file }}
          </li>
        </ul>
        <div class="mt-5 flex flex-wrap justify-end gap-2">
          <AlertDialogCancel
            class="h-8 rounded-item px-3 transition-colors duration-150 hover:bg-surface-hover"
            @click="emit('keep', [...props.files])"
          >
            {{ t('Dejar esos como están') }}
          </AlertDialogCancel>
          <AlertDialogAction
            class="h-8 rounded-item bg-danger px-3 text-on-accent transition-colors duration-150 hover:opacity-90"
            @click="emit('force', [...props.files])"
          >
            {{ t('Restaurar igualmente') }}
          </AlertDialogAction>
        </div>
      </AlertDialogContent>
    </AlertDialogPortal>
  </AlertDialogRoot>
</template>

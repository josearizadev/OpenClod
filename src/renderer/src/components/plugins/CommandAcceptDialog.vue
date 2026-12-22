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
import { computed } from 'vue'
import { usePluginsStore } from '../../stores/plugins'

/**
 * Comando que el marketplace quiere ejecutar para instalar un plugin. Solo se acepta este,
 * tal como se ve; cerrar el diálogo es no aceptarlo.
 */
const store = usePluginsStore()

const open = computed({
  get: () => store.commandPrompt !== null,
  set: (value: boolean) => {
    if (!value) store.answerCommand(false)
  }
})
</script>

<template>
  <AlertDialogRoot v-model:open="open">
    <AlertDialogPortal>
      <AlertDialogOverlay class="fixed inset-0 z-40 bg-overlay" />
      <AlertDialogContent
        v-if="store.commandPrompt"
        class="fixed top-1/2 left-1/2 z-50 w-[min(32rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 spot spot-dots rounded-dialog bg-surface p-5 text-text shadow-float"
      >
        <AlertDialogTitle class="font-serif text-lg">
          {{ t('¿Ejecutar este comando?') }}
        </AlertDialogTitle>
        <AlertDialogDescription class="mt-2 text-sm text-muted">
          {{
            t(
              'Para instalar {id}, el marketplace pide ejecutar este comando en tu equipo, con tus permisos. Acéptalo solo si sabes lo que hace.',
              { id: store.commandPrompt.id }
            )
          }}
        </AlertDialogDescription>
        <pre
          class="mt-4 max-h-48 overflow-auto rounded-item bg-code-bg p-3 font-mono text-[13px] whitespace-pre-wrap break-all"
          >{{ store.commandPrompt.command }}</pre>
        <div class="mt-5 flex justify-end gap-2">
          <AlertDialogCancel
            class="h-8 rounded-item px-3 transition-colors duration-150 hover:bg-surface-hover"
          >
            {{ t('Cancelar') }}
          </AlertDialogCancel>
          <button
            type="button"
            class="h-8 rounded-item bg-danger px-3 text-on-accent transition-colors duration-150 hover:opacity-90"
            @click="store.answerCommand(true)"
          >
            {{ t('Ejecutar e instalar') }}
          </button>
        </div>
      </AlertDialogContent>
    </AlertDialogPortal>
  </AlertDialogRoot>
</template>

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
import { TriangleAlert } from 'lucide-vue-next'
import { computed, ref } from 'vue'
import { isLive } from '../../lib/live'
import { useProjectsStore } from '../../stores/projects'
import { useSessionsStore } from '../../stores/sessions'
import { useUiStore } from '../../stores/ui'

/**
 * Confirmación de «Cambiar carpeta…»: ruta anterior, nueva y conversaciones que se moverán a la
 * carpeta de Claude Code de la nueva. Uno solo, en la barra lateral (`projects.relocateRequest`).
 */
const projects = useProjectsStore()
const sessions = useSessionsStore()
const ui = useUiStore()
const running = ref(false)

const request = computed(() => projects.relocateRequest)
const open = computed({
  get: () => request.value !== null,
  set: (value: boolean) => {
    if (!value && !running.value) projects.relocateRequest = null
  }
})

function conversations(n: number): string {
  return n === 1 ? t('1 conversación') : t('{n} conversaciones', { n })
}

const summary = computed(() => {
  const check = request.value?.check
  if (!check) return ''
  if (check.sameFolder) {
    return t('Se volverá a intentar mover {conversations} que quedaron pendientes.', {
      conversations: conversations(check.conversations)
    })
  }
  return check.conversations === 0
    ? t('El proyecto no tiene conversaciones que mover.')
    : t('Se moverán {conversations} y la memoria de Claude a la carpeta nueva.', {
        conversations: conversations(check.conversations)
      })
})

/** Escrita hace poco: puede tenerla abierta una terminal con `claude`. */
const recent = computed(() => isLive(request.value?.check.lastWriteAt, sessions.clock))

async function confirm(): Promise<void> {
  const current = request.value
  if (!current || running.value) return
  running.value = true
  const result = await projects.relocate(current.project.id, current.check.path)
  running.value = false
  projects.relocateRequest = null
  if (!result.ok) return ui.toast(result.error, { tone: 'danger' })
  await sessions.load()
  const { moved, skipped, memory } = result.data
  const parts = [
    moved.length > 0
      ? t('Carpeta cambiada · {conversations} movidas', {
          conversations: conversations(moved.length)
        })
      : t('Carpeta cambiada')
  ]
  if (skipped.length > 0) {
    parts.push(
      t('{n} no se pudieron mover: vuelve a elegir la misma carpeta para reintentarlo', {
        n: skipped.length
      })
    )
  }
  if (memory === 'conflict') {
    parts.push(t('La carpeta nueva ya tenía memoria; la anterior sigue en su sitio'))
  } else if (memory === 'failed') {
    parts.push(t('No se pudo mover la memoria'))
  }
  ui.toast(parts.join(' · '), skipped.length > 0 || memory === 'failed' ? { tone: 'danger' } : {})
}
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogPortal>
      <DialogOverlay class="fixed inset-0 z-40 bg-overlay" />
      <DialogContent
        class="fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100vh-2rem)] w-[min(30rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col spot spot-dots rounded-dialog bg-surface p-5 text-text shadow-float"
      >
        <DialogTitle class="font-serif text-lg">{{
          t('Cambiar carpeta del proyecto')
        }}</DialogTitle>
        <DialogDescription class="mt-1 text-sm text-muted">
          {{
            t(
              'Se conservan el nombre, el aspecto, las carpetas de sesiones y el contexto. La carpeta real no se toca.'
            )
          }}
        </DialogDescription>

        <dl v-if="request" class="mt-4 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          <dt class="text-muted">{{ t('Antes') }}</dt>
          <dd class="truncate font-mono text-xs leading-5" :title="request.project.path">
            {{ request.project.path }}
          </dd>
          <dt class="text-muted">{{ t('Ahora') }}</dt>
          <dd class="truncate font-mono text-xs leading-5" :title="request.check.path">
            {{ request.check.path }}
          </dd>
        </dl>
        <p class="mt-3 text-sm">{{ summary }}</p>

        <p v-if="recent" class="mt-3 flex gap-2 text-sm text-warning" role="alert">
          <TriangleAlert :size="16" :stroke-width="1.75" class="mt-0.5 shrink-0" />
          {{
            t(
              'Se ha escrito hace menos de 2 minutos: si está abierta en una terminal con claude, ciérrala antes o la conversación se partirá en dos.'
            )
          }}
        </p>

        <div class="mt-4 flex justify-end gap-2">
          <DialogClose
            type="button"
            :disabled="running"
            class="h-8 rounded-item px-3 transition-colors duration-150 hover:bg-surface-hover"
          >
            {{ t('Cancelar') }}
          </DialogClose>
          <button
            type="button"
            :disabled="running"
            class="btn-primary h-8 rounded-item bg-accent px-3 text-on-accent transition-colors duration-150 hover:bg-accent-hover disabled:opacity-60"
            @click="confirm"
          >
            {{ t('Cambiar') }}
          </button>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

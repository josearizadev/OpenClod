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
import { computed, ref, watch } from 'vue'
import { commonTags } from '../../lib/session-tags'
import { useFoldersStore } from '../../stores/folders'
import { useSessionsStore } from '../../stores/sessions'
import TagInput from '../ui/TagInput.vue'

/**
 * «Etiquetas…» de una o varias sesiones, guardadas por conversación en `state.json`. Con varias,
 * el campo muestra las comunes: lo que se añade o quita vale para todas y el resto de etiquetas
 * de cada una no cambia. Hay uno solo en la app (`App.vue`), abierto con `sessions.tagsRequest`.
 */
const sessions = useSessionsStore()
const folders = useFoldersStore()

const open = computed({
  get: () => sessions.tagsRequest !== null,
  set: (value) => {
    if (!value) sessions.tagsRequest = null
  }
})
const tags = ref<string[]>([])
/** Las que mostraba el campo al abrir (las comunes, con varias). */
let initial: string[] = []
const saving = ref(false)

const targets = computed(() => sessions.tagsRequest ?? [])
const many = computed(() => targets.value.length > 1)
const first = computed(() => sessions.items.find((i) => i.sessionId === targets.value[0]))

watch(targets, (ids) => {
  if (ids.length === 0) return
  const lists = ids.map((id) => sessions.items.find((i) => i.sessionId === id)?.tags)
  initial = ids.length === 1 && sessions.tagsSeed ? [...sessions.tagsSeed] : commonTags(lists)
  tags.value = [...initial]
})

async function save(): Promise<void> {
  if (saving.value || targets.value.length === 0) return
  saving.value = true
  if (many.value) await sessions.setTagsMany(targets.value, initial, tags.value)
  else await sessions.update(targets.value[0] as string, { tags: tags.value })
  saving.value = false
  sessions.tagsRequest = null
}
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogPortal>
      <DialogOverlay class="fixed inset-0 z-40 bg-overlay" />
      <DialogContent
        class="fixed top-1/2 left-1/2 z-50 max-h-[calc(100vh-2rem)] w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto spot spot-dots rounded-dialog bg-surface p-5 text-text shadow-float"
      >
        <DialogTitle class="font-serif text-lg">
          {{
            many
              ? t('Etiquetas de {n} sesiones', { n: targets.length })
              : t('Etiquetas de la sesión')
          }}
        </DialogTitle>
        <DialogDescription class="mt-1 text-sm text-muted" :class="many ? '' : 'truncate'">
          {{
            many
              ? t(
                  'Lo que añadas o quites se aplica a todas; las demás etiquetas de cada una no cambian.'
                )
              : first?.title
          }}
        </DialogDescription>
        <form class="mt-4 flex flex-col gap-4" @submit.prevent="save">
          <div class="flex flex-col gap-1.5">
            <span id="session-tags" class="text-sm font-medium">{{ t('Etiquetas') }}</span>
            <TagInput v-model="tags" :suggestions="folders.projectTags" labelledby="session-tags" />
          </div>
          <p v-if="sessions.error" class="text-sm text-danger" role="alert">
            {{ sessions.error }}
          </p>
          <div class="flex justify-end gap-2">
            <DialogClose
              type="button"
              class="h-8 rounded-item px-3 transition-colors duration-150 hover:bg-surface-hover"
            >
              {{ t('Cancelar') }}
            </DialogClose>
            <button
              type="submit"
              :disabled="saving"
              class="btn-primary h-8 rounded-item bg-accent px-3 text-on-accent transition-colors duration-150 hover:bg-accent-hover disabled:opacity-60"
            >
              {{ t('Guardar') }}
            </button>
          </div>
        </form>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

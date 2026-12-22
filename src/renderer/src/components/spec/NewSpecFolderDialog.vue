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
import { ClipboardList } from 'lucide-vue-next'
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import type { SpecCandidate } from '../../../../shared/spec'
import { useFoldersStore } from '../../stores/folders'
import { useProjectsStore } from '../../stores/projects'
import { useSpecStore } from '../../stores/spec'

/**
 * Elegir una spec de la carpeta de specs del proyecto: «Nueva carpeta SDD…» crea la carpeta de la
 * elegida; «Enlazar a otra spec…» cambia la spec de una carpeta. Las specs que ya tienen carpeta
 * no se pueden elegir. Uno solo en la app (`App.vue`).
 */
const spec = useSpecStore()
const projects = useProjectsStore()
const folders = useFoldersStore()
const router = useRouter()

const candidates = ref<SpecCandidate[] | null>(null)
const specsDir = ref('')
const error = ref<string | null>(null)
/** Clave de la elegida: `app:` o `project:` y su `dir`. */
const target = ref<string | null>(null)
const keyOf = (item: SpecCandidate): string => `${item.store ?? 'project'}:${item.dir}`
const busy = ref(false)

const relinking = computed(() => {
  const request = spec.picker
  return request?.mode === 'relink' ? folders.byId(request.folderId) : null
})

watch(
  () => spec.picker,
  async (request) => {
    candidates.value = null
    error.value = null
    target.value = null
    const projectId = projects.activeId
    if (!request || !projectId) return
    const [list, next] = await Promise.all([
      window.api.spec.candidates(projectId),
      window.api.spec.nextNumber(projectId)
    ])
    if (spec.picker !== request) return
    if (next.ok) specsDir.value = next.data.specsDir
    if (list.ok) candidates.value = list.data
    else error.value = list.error.message
  }
)

const open = computed({
  get: () => spec.picker !== null,
  set: (value: boolean) => {
    if (!value) spec.picker = null
  }
})

/** «33» de `docs/specs/33-modo-sdd`. */
function numberOf(dir: string): string {
  return /^(\d+)-/.exec(dir.slice(dir.lastIndexOf('/') + 1))?.[1] ?? ''
}

async function confirm(): Promise<void> {
  const item = candidates.value?.find((c) => keyOf(c) === target.value)
  const request = spec.picker
  if (!item || !request || busy.value) return
  busy.value = true
  if (request.mode === 'relink') {
    const ok = await spec.relink(request.folderId, item.dir, item.store)
    busy.value = false
    if (ok) spec.picker = null
    return
  }
  const folder = await spec.createFolder(item.dir, item.store)
  busy.value = false
  if (!folder) return
  spec.picker = null
  void router.push({ name: 'spec', params: { id: folder.id } })
}
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogPortal>
      <DialogOverlay class="fixed inset-0 z-40 bg-overlay" />
      <DialogContent
        class="fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100vh-2rem)] w-[min(32rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col spot spot-dots rounded-dialog bg-surface p-5 text-text shadow-float"
      >
        <DialogTitle class="font-serif text-lg">
          {{
            relinking
              ? t('Enlazar «{name}» a otra spec', { name: relinking.name })
              : t('Nueva carpeta SDD')
          }}
        </DialogTitle>
        <DialogDescription class="mt-1 text-sm text-muted">
          {{
            relinking
              ? t('Sus sesiones se quedan en la carpeta; la vista pasa a seguir la spec elegida.')
              : t(
                  'Elige una spec de {dir}: su carpeta reunirá el plan y los chats de sus tareas.',
                  { dir: specsDir || '…' }
                )
          }}
        </DialogDescription>

        <div
          role="radiogroup"
          :aria-label="t('Spec')"
          class="mt-4 -mx-1 min-h-0 flex-1 overflow-y-auto px-1"
        >
          <p v-if="error" class="px-2 py-2 text-sm text-danger" role="alert">{{ error }}</p>
          <div v-else-if="!candidates" class="flex flex-col gap-1" aria-busy="true">
            <div v-for="i in 3" :key="i" class="h-10 animate-pulse rounded-item bg-surface-hover" />
          </div>
          <p v-else-if="candidates.length === 0" class="px-2 py-2 text-sm text-muted">
            {{
              t('No hay specs en {dir}. Puedes cambiar la carpeta en los Ajustes del proyecto.', {
                dir: specsDir
              })
            }}
          </p>
          <button
            v-for="item in candidates ?? []"
            :key="keyOf(item)"
            type="button"
            role="radio"
            :aria-checked="target === keyOf(item)"
            :disabled="item.hasFolder"
            class="flex min-h-10 w-full items-center gap-2.5 rounded-item px-2 py-1 text-left transition-colors duration-150 enabled:hover:bg-surface-hover disabled:opacity-50"
            :class="target === keyOf(item) ? 'bg-surface-hover ring-1 ring-accent' : ''"
            @click="target = keyOf(item)"
            @dblclick="confirm"
          >
            <ClipboardList
              :size="16"
              :stroke-width="1.75"
              class="shrink-0 text-muted"
              aria-hidden="true"
            />
            <span class="w-8 shrink-0 text-sm text-muted tabular-nums">{{
              numberOf(item.dir)
            }}</span>
            <span class="min-w-0 flex-1">
              <span class="block truncate">{{ item.title }}</span>
              <span class="block truncate font-mono text-xs text-muted" :title="item.dir">
                {{ item.dir }}
              </span>
            </span>
            <span
              v-if="item.store === 'app'"
              class="shrink-0 rounded-full border border-border px-1.5 text-xs text-muted"
              :title="t('Guardada en OpenClod: no depende de la rama')"
              >OpenClod</span
            >
            <span v-if="item.hasFolder" class="shrink-0 text-xs text-muted">
              {{ t('Ya tiene carpeta') }}
            </span>
          </button>
        </div>

        <div class="mt-4 flex justify-end gap-2">
          <DialogClose
            type="button"
            class="h-8 rounded-item px-3 transition-colors duration-150 hover:bg-surface-hover"
          >
            {{ t('Cancelar') }}
          </DialogClose>
          <button
            type="button"
            :disabled="!target || busy"
            class="btn-primary h-8 rounded-item bg-accent px-3 text-on-accent transition-colors duration-150 hover:bg-accent-hover disabled:opacity-60"
            @click="confirm"
          >
            {{ relinking ? t('Enlazar') : t('Crear carpeta') }}
          </button>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

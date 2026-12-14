<script setup lang="ts">
import { t } from '../../i18n'
import { ListChecks } from 'lucide-vue-next'
import { computed, watch } from 'vue'
import type { SddRole } from '../../../../shared/spec'
import { taskFor } from '../../lib/spec-links'
import { useFoldersStore } from '../../stores/folders'
import { useSpecStore } from '../../stores/spec'

/**
 * «Tarea 4 · Título» en la cabecera de un chat de tarea, con el número y el título actuales del
 * plan (si se renumeró, el nuevo). Lleva a la vista de la spec de su carpeta.
 */
const props = defineProps<{
  role: Extract<SddRole, { role: 'task' }>
  folderId: string | null | undefined
}>()

const folders = useFoldersStore()
const spec = useSpecStore()

const folder = computed(() => folders.byId(props.folderId))
watch(
  () => [folder.value?.id, folder.value?.spec?.dir] as const,
  ([id, dir]) => {
    if (id && dir) spec.ensure(id)
  },
  { immediate: true }
)

/** La tarea del plan actual; sin plan leído, la que se guardó al empezar. */
const task = computed(() => {
  const view = folder.value?.spec ? spec.viewOf(folder.value.id) : null
  const current = view && !view.missing ? taskFor(view.tasks, props.role) : null
  return current ?? (view && !view.missing ? null : props.role)
})
const text = computed(() =>
  task.value
    ? t('Tarea {n} · {title}', { n: task.value.n, title: task.value.title })
    : t('Tarea quitada del plan · {title}', { title: props.role.title })
)
const to = computed(() =>
  folder.value?.spec ? { name: 'spec', params: { id: folder.value.id } } : null
)
const chip =
  'inline-flex max-w-72 min-w-0 shrink items-center gap-1 rounded-full bg-selected px-1.5 font-medium text-accent-text'
</script>

<template>
  <RouterLink
    v-if="to"
    :to="to"
    :class="chip"
    class="hover:underline"
    :title="t('{task} — ver la spec', { task: text })"
  >
    <ListChecks :size="12" :stroke-width="1.75" class="shrink-0" aria-hidden="true" />
    <span class="min-w-0 truncate">{{ text }}</span>
  </RouterLink>
  <span v-else :class="chip" :title="text">
    <ListChecks :size="12" :stroke-width="1.75" class="shrink-0" aria-hidden="true" />
    <span class="min-w-0 truncate">{{ text }}</span>
  </span>
</template>

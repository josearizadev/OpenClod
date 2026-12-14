<script setup lang="ts">
import { t } from '../i18n'
import { Check, Circle, CircleCheck, CircleDashed, CircleDot, ClipboardList } from 'lucide-vue-next'
import { computed, onBeforeUnmount, watch, type Component } from 'vue'
import { useRoute } from 'vue-router'
import type { SpecStage, StageKey, StageState } from '../../../shared/spec'
import { progressOf } from '../lib/spec-links'
import { useFoldersStore } from '../stores/folders'
import { useSpecStore } from '../stores/spec'
import { useUiStore } from '../stores/ui'

/**
 * Vista de la spec de una carpeta SDD: etapas, progreso y tareas, leídas de sus `.md` y
 * actualizadas al cambiar. Solo lectura.
 */
const route = useRoute()
const folders = useFoldersStore()
const spec = useSpecStore()
const ui = useUiStore()

const folderId = computed(() => String(route.params['id'] ?? ''))
const folder = computed(() => folders.byId(folderId.value))
const view = computed(() => spec.viewOf(folderId.value))

watch(
  () => [folderId.value, folder.value?.spec?.dir] as const,
  ([id, dir]) => {
    if (id && dir) void spec.load(id)
  },
  { immediate: true }
)
watch(
  () => folder.value?.name,
  (name) => (ui.pageTitle = name ?? null),
  { immediate: true }
)
onBeforeUnmount(() => (ui.pageTitle = null))

const STAGE_NAMES: Record<StageKey, string> = {
  requirements: t('Requisitos'),
  design: t('Diseño'),
  tasks: t('Tareas'),
  implementation: t('Implementación')
}
/** «Estado: …» concuerda con cualquier etapa; el icono lo resume a la vista. */
const STATES: Record<StageState, { label: string; icon: Component; tone: string }> = {
  pending: { label: t('Estado: pendiente'), icon: Circle, tone: 'text-muted' },
  draft: { label: t('Estado: borrador'), icon: CircleDashed, tone: 'text-text' },
  written: { label: t('Estado: redactado'), icon: CircleDot, tone: 'text-text' },
  approved: { label: t('Estado: aprobado'), icon: CircleCheck, tone: 'text-accent-text' },
  'in-progress': { label: t('Estado: en curso'), icon: CircleDot, tone: 'text-accent-text' },
  done: { label: t('Estado: hecho'), icon: CircleCheck, tone: 'text-accent-text' }
}

function stageTitle(stage: SpecStage): string {
  const state = STATES[stage.state].label
  return stage.label ? `${state} · ${stage.label}` : state
}

const progress = computed(() => (view.value ? progressOf(view.value.tasks) : null))
const chats = computed(() => spec.chatsOf(folderId.value))

/** Tareas por bloque, en el orden del archivo; las de antes del primer bloque van sin título. */
const groups = computed(() => {
  const current = view.value
  if (!current) return []
  const out: { title: string | null; tasks: typeof current.tasks }[] = []
  for (const task of current.tasks) {
    const title = task.block >= 0 ? (current.blocks[task.block] ?? null) : null
    const last = out[out.length - 1]
    if (last && last.title === title) last.tasks.push(task)
    else out.push({ title, tasks: [task] })
  }
  return out
})

function taskState(n: string, done: boolean): 'done' | 'in-progress' | 'pending' {
  if (done) return 'done'
  return chats.value.byTask.has(n) ? 'in-progress' : 'pending'
}
</script>

<template>
  <div class="h-full overflow-y-auto px-6 py-8">
    <div class="mx-auto flex max-w-chat flex-col gap-6">
      <p v-if="!folder" class="text-sm text-muted">{{ t('Carpeta no encontrada') }}</p>
      <p v-else-if="!folder.spec" class="text-sm text-muted">
        {{ t('Esta carpeta no está enlazada a ninguna spec.') }}
      </p>
      <template v-else>
        <header class="flex items-start gap-3">
          <ClipboardList
            :size="24"
            :stroke-width="1.75"
            class="mt-1 shrink-0 text-muted"
            aria-hidden="true"
          />
          <div class="min-w-0">
            <h2 class="font-serif text-2xl leading-tight">{{ view?.title ?? folder.name }}</h2>
            <p class="mt-1 truncate font-mono text-xs text-muted">{{ folder.spec.dir }}</p>
          </div>
        </header>

        <p v-if="!view" class="text-sm text-muted" role="status">{{ t('Cargando…') }}</p>
        <div
          v-else-if="view.missing"
          class="rounded-item border border-border p-4 text-sm"
          role="alert"
        >
          <p class="font-medium">{{ t('Spec no encontrada') }}</p>
          <p class="mt-1 text-muted">
            {{ t('La carpeta de la spec no existe o no se puede leer. Sus sesiones siguen aquí.') }}
          </p>
        </div>
        <template v-else>
          <ol class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <li
              v-for="(stage, i) in view.stages"
              :key="stage.key"
              class="flex items-center gap-1.5"
              :title="stageTitle(stage)"
            >
              <span v-if="i > 0" class="text-border" aria-hidden="true">──</span>
              <component
                :is="STATES[stage.state].icon"
                :size="16"
                :stroke-width="1.75"
                class="shrink-0"
                :class="STATES[stage.state].tone"
                :aria-label="STATES[stage.state].label"
              />
              <span class="font-medium" :class="stage.state === 'pending' ? 'text-muted' : ''">
                {{ STAGE_NAMES[stage.key] }}
              </span>
            </li>
          </ol>

          <div v-if="progress && progress.total > 0" class="flex items-center gap-3">
            <div
              class="h-2 flex-1 overflow-hidden rounded-full bg-meter-track"
              role="meter"
              :aria-label="t('{done} de {total} tareas hechas', progress)"
              :aria-valuenow="progress.done"
              aria-valuemin="0"
              :aria-valuemax="progress.total"
            >
              <div
                class="meter-fill h-full rounded-full bg-accent transition-[width] duration-200"
                :style="{ width: `${Math.round((progress.done / progress.total) * 100)}%` }"
              />
            </div>
            <span class="shrink-0 text-sm text-muted tabular-nums">
              {{ progress.done }}/{{ progress.total }}
            </span>
          </div>

          <p v-if="view.tasksUnreadable" class="text-sm text-warning">
            {{ t('tasks.md no tiene tareas reconocibles.') }}
          </p>
          <p v-else-if="view.tasks.length === 0" class="text-sm text-muted">
            {{ t('Aún no hay tareas.') }}
          </p>

          <section v-for="(group, gi) in groups" :key="gi" class="flex flex-col gap-1">
            <h3 v-if="group.title" class="mb-1 text-sm font-medium text-muted">
              {{ group.title }}
            </h3>
            <ul class="flex flex-col">
              <li
                v-for="task in group.tasks"
                :key="task.n"
                class="flex items-center gap-2 rounded-item px-2 py-1.5 text-sm"
              >
                <Check
                  v-if="taskState(task.n, task.done) === 'done'"
                  :size="16"
                  :stroke-width="2"
                  class="shrink-0 text-accent-text"
                  :aria-label="t('hecha')"
                />
                <CircleDot
                  v-else-if="taskState(task.n, task.done) === 'in-progress'"
                  :size="16"
                  :stroke-width="1.75"
                  class="shrink-0 text-accent-text"
                  :aria-label="t('en curso')"
                />
                <Circle
                  v-else
                  :size="16"
                  :stroke-width="1.75"
                  class="shrink-0 text-muted"
                  :aria-label="t('pendiente')"
                />
                <span class="w-8 shrink-0 text-muted tabular-nums">{{ task.n }}</span>
                <span class="min-w-0" :class="task.done ? 'text-muted' : ''">{{ task.title }}</span>
              </li>
            </ul>
          </section>
        </template>
      </template>
    </div>
  </div>
</template>

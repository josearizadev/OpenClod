<script setup lang="ts">
import { t } from '../i18n'
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuRoot,
  DropdownMenuTrigger
} from 'reka-ui'
import {
  ClipboardList,
  Ellipsis,
  FileText,
  FolderInput,
  FolderOpen,
  Link2,
  MessageSquare,
  RefreshCw,
  SquarePen,
  TriangleAlert
} from 'lucide-vue-next'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import type { SpecTask } from '../../../shared/spec'
import IconButton from '../components/ui/IconButton.vue'
import SpecDocDialog from '../components/spec/SpecDocDialog.vue'
import SpecStages from '../components/spec/SpecStages.vue'
import SpecTaskRow from '../components/spec/SpecTaskRow.vue'
import MotionList from '../components/ui/MotionList.vue'
import { relativeTime } from '../lib/dates'
import { progressOf } from '../lib/spec-links'
import { useFoldersStore } from '../stores/folders'
import { useSpecStore } from '../stores/spec'
import { useUiStore } from '../stores/ui'

/**
 * Vista de la spec de una carpeta SDD: etapas, progreso, chat de planificación y tareas por
 * bloque, leídas de sus `.md` y actualizadas al cambiar. Solo lectura: los documentos se abren
 * en la vista previa de archivos.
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

const progress = computed(() => (view.value ? progressOf(view.value.tasks) : null))
const chats = computed(() => spec.chatsOf(folderId.value))
/** Chat de planificación: el más reciente de la carpeta. */
const planChat = computed(() => chats.value.plan[0] ?? null)
const now = ref(new Date())

/** Tareas por bloque, en el orden del archivo; las de antes del primer bloque van sin título. */
const groups = computed(() => {
  const current = view.value
  if (!current) return []
  const out: { title: string | null; tasks: SpecTask[] }[] = []
  for (const task of current.tasks) {
    const title = task.block >= 0 ? (current.blocks[task.block] ?? null) : null
    const last = out[out.length - 1]
    if (last && last.title === title) last.tasks.push(task)
    else out.push({ title, tasks: [task] })
  }
  return out
})

/** Ruta de `tasks.md` si existe. */
const tasksFile = computed(() => view.value?.stages.find((s) => s.key === 'tasks')?.file ?? null)

// --- Documentos ---------------------------------------------------------------
const doc = ref<string | null>(null)
/** Sube con cada lectura de la spec: el documento abierto se relee. */
const docVersion = ref(0)
watch(view, () => {
  docVersion.value += 1
  now.value = new Date()
})

// --- Enlace con la spec ---------------------------------------------------------
function relinkTo(id: string): void {
  spec.picker = { mode: 'relink', folderId: id }
}

const action =
  'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-item border border-border px-3 transition-colors duration-150 hover:bg-surface-hover'
const menuItem =
  'flex h-8 cursor-default items-center gap-2 rounded-item px-2 text-sm outline-none select-none data-[highlighted]:bg-surface-hover'
</script>

<template>
  <div class="h-full overflow-y-auto px-6 py-8">
    <div class="mx-auto flex max-w-chat flex-col gap-6">
      <p v-if="!folder" class="text-sm text-muted">{{ t('Carpeta no encontrada') }}</p>
      <div v-else-if="!folder.spec" class="flex flex-col items-start gap-3 text-sm">
        <p class="text-muted">{{ t('Esta carpeta no está enlazada a ninguna spec.') }}</p>
        <button type="button" :class="action" @click="relinkTo(folder.id)">
          <Link2 :size="14" :stroke-width="1.75" aria-hidden="true" />
          {{ t('Enlazar a una spec…') }}
        </button>
      </div>
      <template v-else>
        <header class="flex items-start gap-3">
          <ClipboardList
            :size="24"
            :stroke-width="1.75"
            class="mt-1 shrink-0 text-muted"
            aria-hidden="true"
          />
          <div class="min-w-0 flex-1">
            <h2 class="font-serif text-2xl leading-tight">{{ view?.title ?? folder.name }}</h2>
            <p
              class="mt-1 truncate font-mono text-xs text-muted"
              :title="view?.absolute ?? folder.spec.dir"
            >
              <span
                v-if="folder.spec.store === 'app'"
                class="mr-1.5 rounded-full border border-border px-1.5 py-px font-sans"
                :title="t('Guardada en OpenClod: no depende de la rama')"
                >OpenClod</span
              >{{ view?.absolute ?? folder.spec.dir }}
            </p>
          </div>
          <button
            v-if="view && !view.missing"
            type="button"
            class="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-item border border-border px-3 text-sm transition-colors duration-150 hover:bg-surface-hover"
            :title="
              planChat
                ? t('Abrir el chat de planificación')
                : t('Nuevo chat en esta carpeta para revisar el plan')
            "
            @click="spec.replan(folder.id)"
          >
            <RefreshCw :size="14" :stroke-width="1.75" aria-hidden="true" />
            {{ t('Replanificar') }}
          </button>
          <DropdownMenuRoot>
            <DropdownMenuTrigger as-child>
              <IconButton :icon="Ellipsis" :label="t('Acciones de la carpeta SDD')" />
            </DropdownMenuTrigger>
            <DropdownMenuPortal>
              <DropdownMenuContent
                align="end"
                :side-offset="4"
                :collision-padding="8"
                class="z-30 min-w-56 rounded-menu bg-surface p-1 text-text shadow-float"
              >
                <DropdownMenuItem :class="menuItem" @select="folders.newSessionIn(folder.id)">
                  <SquarePen :size="16" :stroke-width="1.75" aria-hidden="true" />
                  {{ t('Nueva sesión en esta carpeta') }}
                </DropdownMenuItem>
                <DropdownMenuItem :class="menuItem" @select="relinkTo(folder.id)">
                  <Link2 :size="16" :stroke-width="1.75" aria-hidden="true" />
                  {{ t('Enlazar a otra spec…') }}
                </DropdownMenuItem>
                <DropdownMenuItem :class="menuItem" @select="spec.relink(folder.id, null)">
                  <FolderOpen :size="16" :stroke-width="1.75" aria-hidden="true" />
                  {{ t('Convertir en carpeta normal') }}
                </DropdownMenuItem>
                <DropdownMenuItem
                  v-if="folder.spec.store !== 'app' && view && !view.missing"
                  :class="menuItem"
                  @select="spec.copyToStore(folder.id)"
                >
                  <FolderInput :size="16" :stroke-width="1.75" aria-hidden="true" />
                  {{ t('Llevar a OpenClod') }}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenuPortal>
          </DropdownMenuRoot>
        </header>

        <!-- Cargando: esqueleto con la forma de la vista. -->
        <div v-if="!view" class="flex flex-col gap-4" aria-busy="true" role="status">
          <span class="sr-only">{{ t('Cargando…') }}</span>
          <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div v-for="i in 4" :key="i" class="h-14 animate-pulse rounded-item bg-surface-hover" />
          </div>
          <div class="h-2 animate-pulse rounded-full bg-surface-hover" />
          <div v-for="i in 4" :key="i" class="h-8 animate-pulse rounded-item bg-surface-hover" />
        </div>

        <div
          v-else-if="view.missing"
          class="flex flex-col gap-3 rounded-item border border-warning p-4 text-sm"
          role="alert"
        >
          <p class="flex items-center gap-2 font-medium">
            <TriangleAlert
              :size="16"
              :stroke-width="1.75"
              class="text-warning"
              aria-hidden="true"
            />
            {{ t('Spec no encontrada') }}
          </p>
          <p class="text-muted">
            {{ t('La carpeta de la spec no existe o no se puede leer. Sus sesiones siguen aquí.') }}
          </p>
          <div class="flex flex-wrap gap-2">
            <button type="button" :class="action" @click="relinkTo(folder.id)">
              <Link2 :size="14" :stroke-width="1.75" aria-hidden="true" />
              {{ t('Enlazar a otra spec…') }}
            </button>
            <button type="button" :class="action" @click="spec.relink(folder.id, null)">
              <FolderOpen :size="14" :stroke-width="1.75" aria-hidden="true" />
              {{ t('Convertir en carpeta normal') }}
            </button>
          </div>
        </div>

        <template v-else>
          <SpecStages :stages="view.stages" :progress="progress" @open="doc = $event" />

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

          <button
            v-if="planChat"
            type="button"
            class="flex min-h-10 items-center gap-2 rounded-item border border-border px-3 py-2 text-left text-sm transition-colors duration-150 hover:bg-surface-hover"
            @click="spec.openChat(planChat.sessionId)"
          >
            <MessageSquare
              :size="16"
              :stroke-width="1.75"
              class="shrink-0 text-muted"
              aria-hidden="true"
            />
            <span class="font-medium">{{ t('Chat de planificación') }}</span>
            <span class="min-w-0 flex-1 truncate text-muted" :title="planChat.title">
              · {{ planChat.title }}
            </span>
            <span v-if="planChat.updatedAt" class="shrink-0 text-xs text-muted">
              {{ relativeTime(planChat.updatedAt, now) }}
            </span>
          </button>

          <div
            v-if="view.tasksUnreadable"
            class="flex flex-wrap items-center gap-3 rounded-item border border-warning px-3 py-2 text-sm"
            role="alert"
          >
            <span class="min-w-0 flex-1">
              {{ t('tasks.md no tiene tareas reconocibles.') }}
              <span class="text-muted">{{
                t('Cada tarea es una casilla sin sangría con su número: «- [ ] **1. Título**».')
              }}</span>
            </span>
            <button
              v-if="tasksFile"
              type="button"
              class="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-item border border-border px-3 transition-colors duration-150 hover:bg-surface-hover"
              @click="doc = tasksFile"
            >
              <FileText :size="14" :stroke-width="1.75" aria-hidden="true" />
              {{ t('Abrir tasks.md') }}
            </button>
          </div>
          <p v-else-if="view.tasks.length === 0" class="text-sm text-muted">
            {{
              tasksFile
                ? t('Aún no hay tareas.')
                : t('Aún no hay tareas: aparecerán cuando se escriba tasks.md.')
            }}
          </p>

          <section v-for="(group, gi) in groups" :key="gi" class="flex flex-col">
            <h3 v-if="group.title" class="mb-1 px-2 text-sm font-medium text-muted">
              {{ group.title }}
            </h3>
            <ul class="flex flex-col">
              <MotionList>
                <li v-for="task in group.tasks" :key="task.n">
                  <SpecTaskRow
                    :task="task"
                    :chats="chats.byTask.get(task.n) ?? []"
                    :now="now"
                    @start="spec.startTask(folder.id, task)"
                    @open="spec.openChat"
                  />
                </li>
              </MotionList>
            </ul>
          </section>

          <details v-if="chats.orphans.length > 0" class="text-sm">
            <summary class="cursor-default px-2 text-muted">
              {{ t('Chats de tareas quitadas del plan ({n})', { n: chats.orphans.length }) }}
            </summary>
            <ul class="mt-1 flex flex-col">
              <li v-for="item in chats.orphans" :key="item.sessionId">
                <button
                  type="button"
                  class="flex min-h-9 w-full items-center gap-2 rounded-item px-2 py-1 text-left transition-colors duration-150 hover:bg-surface-hover"
                  @click="spec.openChat(item.sessionId)"
                >
                  <MessageSquare
                    :size="16"
                    :stroke-width="1.75"
                    class="shrink-0 text-muted"
                    aria-hidden="true"
                  />
                  <span
                    v-if="item.sdd?.role === 'task'"
                    class="w-8 shrink-0 text-muted tabular-nums"
                    >{{ item.sdd.n }}</span
                  >
                  <span class="min-w-0 flex-1 truncate" :title="item.title">{{ item.title }}</span>
                  <span v-if="item.updatedAt" class="shrink-0 text-xs text-muted">
                    {{ relativeTime(item.updatedAt, now) }}
                  </span>
                </button>
              </li>
            </ul>
          </details>
        </template>

        <SpecDocDialog v-model="doc" :folder-id="folder.id" :version="docVersion" />
      </template>
    </div>
  </div>
</template>

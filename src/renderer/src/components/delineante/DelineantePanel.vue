<script setup lang="ts">
import { GripVertical, Plus, X } from 'lucide-vue-next'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { PAULA_NAME } from '../../../../shared/local-ai'
import { t } from '../../i18n'
import { HISTORY_FILTERS, groupJobs, moveBefore, type HistoryFilter } from '../../lib/delineante'
import { useDelineanteStore } from '../../stores/delineante'
import { labelOf, usePaulaStore } from '../../stores/paula'
import { useProjectsStore } from '../../stores/projects'
import IconButton from '../ui/IconButton.vue'
import PaulaAvatar from './PaulaAvatar.vue'
import JobComposer from './JobComposer.vue'
import JobDetail from './JobDetail.vue'
import JobRow from './JobRow.vue'
import JobRunning from './JobRunning.vue'

/**
 * Panel derecho de Paula: el encargo en curso, la cola (se arrastra para reordenar), los
 * encargos por revisar y el historial del proyecto activo, con filtro por estado.
 */
const emit = defineEmits<{ close: [] }>()

const delineante = useDelineanteStore()
const paula = usePaulaStore()
const projects = useProjectsStore()

const name = PAULA_NAME
/** Cerebro por defecto: el último usado. */
const brain = computed(() => paula.defaultBrain)
const unconfigured = computed(() => delineante.status?.state === 'unconfigured')
const project = computed(() => projects.active)
const computer = computed(() => project.value?.kind === 'computer')

/** «Nuevo encargo» abierto arriba de la lista. */
const composing = ref(false)
watch(project, () => (composing.value = false))

function newJob(): void {
  delineante.openJobId = null
  composing.value = !composing.value
}

// Cerebro por defecto: la configuración solo se lee al abrir Ajustes o aquí.
if (!paula.config) void paula.load()

const filter = ref<HistoryFilter>('all')
const groups = computed(() => groupJobs(delineante.jobs, delineante.status, filter.value))
/** Hay encargos en el proyecto (sin contar el filtro del historial). */
const empty = computed(() => delineante.jobs.length === 0 && !delineante.running)
const runningProject = computed(() => {
  const job = delineante.running
  if (!job || job.projectId === delineante.jobsProject) return null
  return projects.projects.find((p) => p.id === job.projectId)?.name ?? null
})

// Reloj de los tiempos: solo mientras algo está en marcha.
const now = ref(Date.now())
let timer: ReturnType<typeof setInterval> | null = null
watch(
  () => delineante.running !== null,
  (on) => {
    if (timer) clearInterval(timer)
    timer = on ? setInterval(() => (now.value = Date.now()), 1000) : null
    now.value = Date.now()
  },
  { immediate: true }
)
onBeforeUnmount(() => {
  if (timer) clearInterval(timer)
})

function open(jobId: string): void {
  delineante.openJobId = jobId
}

/** El de otro proyecto no se puede abrir aquí: su ficha es de aquel proyecto. */
function openRunning(): void {
  const job = delineante.running
  if (job && job.projectId === delineante.jobsProject) open(job.id)
}

/* ── Cola: arrastrar o Alt+↑/↓ para reordenar ── */

const dragging = ref<string | null>(null)
const dropBefore = ref<string | null | undefined>(undefined)

function reorderTo(id: string, before: string | null): void {
  const projectId = delineante.jobsProject
  if (!projectId) return
  const ids = groups.value.queue.map((j) => j.id)
  const next = moveBefore(ids, id, before)
  if (next.join() !== ids.join()) void delineante.reorder(projectId, next)
}

function onDragStart(event: DragEvent, id: string): void {
  dragging.value = id
  event.dataTransfer?.setData('text/plain', id)
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
}

function onDragOver(event: DragEvent, index: number): void {
  if (!dragging.value) return
  event.preventDefault()
  const row = event.currentTarget as HTMLElement
  const box = row.getBoundingClientRect()
  const after = event.clientY > box.top + box.height / 2
  const queue = groups.value.queue
  dropBefore.value = after ? (queue[index + 1]?.id ?? null) : (queue[index]?.id ?? null)
}

function onDrop(): void {
  const id = dragging.value
  const before = dropBefore.value
  dragging.value = null
  dropBefore.value = undefined
  if (id && before !== undefined) reorderTo(id, before)
}

function onDragEnd(): void {
  dragging.value = null
  dropBefore.value = undefined
}

function onQueueKey(event: KeyboardEvent, index: number): void {
  if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
  event.preventDefault()
  const queue = groups.value.queue
  const id = queue[index]?.id
  if (!id) return
  if (event.key === 'ArrowUp' && index > 0) reorderTo(id, queue[index - 1]!.id)
  if (event.key === 'ArrowDown' && index < queue.length - 1) {
    reorderTo(id, queue[index + 2]?.id ?? null)
  }
}

const sectionTitle = 'px-2 pt-3 pb-1 text-xs font-medium text-muted'
</script>

<template>
  <aside
    class="flex h-full w-80 shrink-0 flex-col border-l border-border bg-bg"
    :aria-label="t('Panel de Paula')"
    data-delineante-panel
  >
    <header class="flex h-12 shrink-0 items-center gap-2 border-b border-border px-3">
      <PaulaAvatar :size="24" />
      <div class="min-w-0 flex-1">
        <h2 class="truncate text-sm font-medium">{{ name }}</h2>
        <p v-if="brain" class="truncate text-[11px] text-muted" :title="brain.model">
          {{ labelOf(brain) }}
        </p>
      </div>
      <IconButton
        :icon="Plus"
        :label="t('Nuevo encargo')"
        :aria-pressed="composing"
        :disabled="!project || computer"
        :class="composing ? 'bg-surface-hover text-text' : ''"
        @click="newJob"
      />
      <IconButton :icon="X" :label="t('Cerrar el panel de Paula')" @click="emit('close')" />
    </header>

    <JobDetail
      v-if="delineante.openJobId && delineante.jobsProject"
      :project-id="delineante.jobsProject"
      :job-id="delineante.openJobId"
      @back="delineante.openJobId = null"
    />

    <div v-else class="min-h-0 flex-1 overflow-y-auto p-2">
      <JobComposer v-if="composing && project && !computer" @close="composing = false" />
      <div
        v-if="unconfigured"
        class="mb-2 flex flex-col items-start gap-2 rounded-item bg-surface p-3 text-sm"
      >
        <p class="text-muted">
          {{ t('Paula aún no tiene cerebro: añade uno para hacer encargos.') }}
        </p>
        <button
          type="button"
          class="h-8 rounded-item border border-border px-3 transition-colors duration-150 hover:bg-surface-hover"
          @click="delineante.openSettings()"
        >
          {{ t('Ir a Ajustes → Paula') }}
        </button>
      </div>

      <JobRunning
        v-if="delineante.running"
        :job="delineante.running"
        :step="delineante.step?.jobId === delineante.running.id ? delineante.step : null"
        :step-at="delineante.stepAt"
        :now="now"
        :project="runningProject"
        :label="delineante.status?.label"
        @stop="delineante.stop(delineante.running.id)"
        @open="openRunning"
        @free="delineante.freeMemory(delineante.running.id, $event)"
      />

      <p v-if="computer" class="p-2 text-sm text-muted">
        {{ t('Paula no trabaja en «Mi PC»: abre la carpeta de un proyecto.') }}
      </p>
      <p v-else-if="!project" class="p-2 text-sm text-muted">
        {{ t('Elige un proyecto para ver sus encargos.') }}
      </p>
      <p v-else-if="empty && !delineante.jobsLoading" class="p-2 text-sm text-muted">
        {{ t('Sin encargos todavía. Escribe @local en el chat o pulsa Nuevo encargo.') }}
      </p>

      <template v-else>
        <section v-if="groups.queue.length > 0" :aria-label="t('Cola')">
          <h3 :class="sectionTitle">{{ t('Cola') }} · {{ groups.queue.length }}</h3>
          <ul @dragleave.self="dropBefore = undefined">
            <li
              v-for="(job, index) in groups.queue"
              :key="job.id"
              class="relative"
              :class="dragging === job.id ? 'opacity-50' : ''"
              draggable="true"
              @dragstart="onDragStart($event, job.id)"
              @dragover="onDragOver($event, index)"
              @drop.prevent="onDrop"
              @dragend="onDragEnd"
              @keydown="onQueueKey($event, index)"
            >
              <span
                v-if="dragging && dropBefore === job.id"
                class="absolute inset-x-2 -top-px h-0.5 rounded-full bg-paula"
                aria-hidden="true"
              />
              <span
                v-if="dragging && dropBefore === null && index === groups.queue.length - 1"
                class="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-paula"
                aria-hidden="true"
              />
              <JobRow :job="job" :now="now" @open="open(job.id)">
                <template #handle>
                  <GripVertical
                    class="ml-1 shrink-0 cursor-grab text-muted"
                    :size="14"
                    :stroke-width="1.75"
                    :aria-label="t('Arrastra o usa Alt+↑/↓ para reordenar')"
                  />
                </template>
                <template #actions>
                  <IconButton
                    :icon="X"
                    :label="t('Quitar de la cola')"
                    class="opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
                    @click="delineante.dequeue(job.id)"
                  />
                </template>
              </JobRow>
            </li>
          </ul>
        </section>

        <section v-if="groups.review.length > 0" :aria-label="t('Por revisar')">
          <h3 :class="sectionTitle">{{ t('Por revisar') }} · {{ groups.review.length }}</h3>
          <ul>
            <li v-for="job in groups.review" :key="job.id">
              <JobRow :job="job" :now="now" @open="open(job.id)" />
            </li>
          </ul>
        </section>

        <section :aria-label="t('Historial')">
          <div class="flex flex-col gap-1 px-2 pt-3 pb-1">
            <h3 class="text-xs font-medium text-muted">{{ t('Historial') }}</h3>
            <div class="flex flex-wrap gap-0.5" role="radiogroup" :aria-label="t('Filtro')">
              <button
                v-for="f in HISTORY_FILTERS"
                :key="f.id"
                type="button"
                role="radio"
                :aria-checked="filter === f.id"
                class="rounded-item px-1.5 py-0.5 text-[11px] transition-colors duration-150"
                :class="
                  filter === f.id
                    ? 'bg-surface-hover font-medium text-text'
                    : 'text-muted hover:text-text'
                "
                @click="filter = f.id"
              >
                {{ f.label }}
              </button>
            </div>
          </div>
          <p v-if="groups.history.length === 0" class="px-2 py-1 text-xs text-muted">
            {{ t('Nada en el historial con este filtro.') }}
          </p>
          <ul v-else>
            <li v-for="job in groups.history" :key="job.id">
              <JobRow :job="job" :now="now" @open="open(job.id)" />
            </li>
          </ul>
        </section>
      </template>
    </div>
  </aside>
</template>

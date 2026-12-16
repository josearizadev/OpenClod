<script setup lang="ts">
import { ArrowLeft, Check, ChevronRight, CircleAlert, FilePen, FilePlus, X } from 'lucide-vue-next'
import { computed, ref, watch } from 'vue'
import type { FileDiff } from '../../../../shared/files'
import type { Job, JobFile, JobRound } from '../../../../shared/local-ai'
import { t } from '../../i18n'
import { formatTokens } from '../../lib/usage-format'
import {
  TONE_CLASS,
  jobDuration,
  outcomeLabel,
  statusLabel,
  statusTone,
  stepLabel
} from '../../lib/delineante'
import { changeCounts } from '../../lib/transcript/files'
import { useDelineanteStore } from '../../stores/delineante'
import GitDiff from '../files/GitDiff.vue'
import MarkdownContent from '../transcript/MarkdownContent.vue'
import ConfirmDialog from '../ui/ConfirmDialog.vue'
import IconButton from '../ui/IconButton.vue'
import ConflictDialog from './ConflictDialog.vue'
import CorrectDialog from './CorrectDialog.vue'

/**
 * Detalle de un encargo en el panel: petición, resumen, archivos con su diff (copia ↔ actual) y
 * casillas por archivo, comprobaciones, rondas y pasos, duración y tokens. En revisión, abajo,
 * Aceptar, Rechazar y Corregir.
 */
const props = defineProps<{ projectId: string; jobId: string }>()
const emit = defineEmits<{ back: [] }>()

const delineante = useDelineanteStore()

const job = ref<Job | null>(null)
const loading = ref(true)
const diffs = ref<Record<string, FileDiff>>({})
const expanded = ref<Set<string>>(new Set())
const selected = ref<Set<string>>(new Set())
const busy = ref(false)

/** Ficha resumida del store: cambia con `delineante:changed` y entonces se relee el encargo. */
const summary = computed(() => delineante.jobs.find((j) => j.id === props.jobId) ?? null)

async function load(): Promise<void> {
  const next = await delineante.getJob(props.projectId, props.jobId)
  loading.value = false
  if (!next) return
  job.value = next
  // Las casillas solo valen para los archivos aún sin decidir.
  selected.value = new Set(
    [...selected.value].filter((p) => next.files.some((f) => f.path === p && !f.decision))
  )
  await loadDiffs(next)
}

async function loadDiffs(current: Job): Promise<void> {
  const entries = await Promise.all(
    current.files.map(async (f) => {
      const result = await window.api.delineante.diff({
        projectId: props.projectId,
        jobId: current.id,
        path: f.path
      })
      return [f.path, result.ok ? result.data : null] as const
    })
  )
  if (job.value?.id !== current.id) return
  diffs.value = Object.fromEntries(entries.filter((e): e is [string, FileDiff] => e[1] !== null))
}

watch(
  () => props.jobId,
  () => {
    job.value = null
    loading.value = true
    diffs.value = {}
    expanded.value = new Set()
    selected.value = new Set()
    void load()
  },
  { immediate: true }
)
watch(
  () =>
    summary.value &&
    `${summary.value.status}:${summary.value.rounds}:${JSON.stringify(summary.value.files)}`,
  (now, before) => {
    if (now && before && now !== before) void load()
  }
)

const inReview = computed(() => job.value?.status === 'review')
const tone = computed(() => (job.value ? TONE_CLASS[statusTone(job.value.status)] : ''))
const duration = computed(() => (job.value ? jobDuration(job.value, Date.now()) : null))
const lastRound = computed(() => job.value?.rounds.at(-1) ?? null)
const tokens = computed(() => {
  const usage = job.value?.usage
  return usage
    ? t('{prompt} de entrada · {completion} de salida', {
        prompt: formatTokens(usage.promptTokens),
        completion: formatTokens(usage.completionTokens)
      })
    : null
})

/** `+n −m` de cada archivo, sacado de su diff. */
function counts(path: string): { added: number; removed: number } | null {
  const diff = diffs.value[path]
  if (!diff || diff.kind !== 'text') return null
  return changeCounts('Edit', { old_string: diff.before ?? '', new_string: diff.after ?? '' })
}

function toggle(set: 'expanded' | 'selected', path: string): void {
  const target = set === 'expanded' ? expanded : selected
  const next = new Set(target.value)
  if (next.has(path)) next.delete(path)
  else next.add(path)
  target.value = next
}

function fileTitle(file: JobFile): string {
  return file.change === 'created' ? t('Creado') : t('Modificado')
}

function checkCounts(check: { newErrors: number; preexisting: number }): string {
  const added =
    check.newErrors === 1 ? t('1 error nuevo') : t('{n} errores nuevos', { n: check.newErrors })
  const before =
    check.preexisting === 1 ? t('1 ya estaba') : t('{n} ya estaban', { n: check.preexisting })
  return `${added} · ${before}`
}

function roundTitle(round: JobRound, index: number): string {
  const rounds = job.value?.rounds ?? []
  const n = rounds.slice(0, index + 1).filter((r) => r.kind === round.kind).length
  if (round.kind === 'retry') return t('Reintento {n}', { n })
  if (round.kind === 'correction') return t('Corrección {n}', { n })
  return t('Ronda inicial')
}

/* ── Acciones ── */

const undecided = computed(() => job.value?.files.filter((f) => !f.decision) ?? [])
const targets = computed(() => (selected.value.size > 0 ? [...selected.value] : undefined))

const confirmReject = ref(false)
const conflicts = ref<string[]>([])
const conflictOpen = computed({
  get: () => conflicts.value.length > 0,
  set: (open: boolean) => {
    if (!open) conflicts.value = []
  }
})
const correcting = ref(false)

async function run(action: () => Promise<unknown>): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    await action()
    await load()
  } finally {
    busy.value = false
  }
}

function accept(): void {
  void run(() => delineante.accept(props.projectId, props.jobId, targets.value))
}

function reject(): void {
  void run(async () => {
    const result = await delineante.reject(props.projectId, props.jobId, targets.value)
    if (result && 'conflicts' in result) conflicts.value = result.conflicts
  })
}

function rejectForce(paths: string[]): void {
  conflicts.value = []
  if (paths.length > 0) void run(() => delineante.reject(props.projectId, props.jobId, paths, true))
}

/** Los que cambiaron se quedan como están: cuentan como aceptados. */
function keepConflicts(paths: string[]): void {
  conflicts.value = []
  if (paths.length > 0) void run(() => delineante.accept(props.projectId, props.jobId, paths))
}

function correct(feedback: string): void {
  void run(() => delineante.correct(props.projectId, props.jobId, feedback))
}

const checksUnconfirmed = computed(() => {
  const config = delineante.projects[props.projectId]
  const current = job.value
  return (
    !!config &&
    !config.checksConfirmed &&
    !!current &&
    current.files.length > 0 &&
    (lastRound.value?.checks.length ?? 0) === 0
  )
})
watch(
  () => props.projectId,
  (id) => {
    if (!delineante.projects[id]) void delineante.loadProject(id)
  },
  { immediate: true }
)

const sectionTitle = 'mb-1 text-xs font-medium text-muted'
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col" data-job-detail>
    <div class="flex shrink-0 items-center gap-1 border-b border-border px-2 py-1.5">
      <IconButton :icon="ArrowLeft" :label="t('Volver')" @click="emit('back')" />
      <h3 class="min-w-0 flex-1 truncate text-sm font-medium" :title="job?.title">
        {{ job?.title ?? summary?.title ?? '' }}
      </h3>
    </div>

    <p v-if="loading" class="p-4 text-sm text-muted">{{ t('Cargando…') }}</p>
    <p v-else-if="!job" class="p-4 text-sm text-muted">{{ t('El encargo ya no existe.') }}</p>

    <template v-else>
      <div class="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
        <!-- Estado -->
        <div class="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted">
          <span class="font-medium" :class="tone">{{ statusLabel(job.status) }}</span>
          <template v-if="job.outcome">
            <span aria-hidden="true">·</span>
            <span :class="job.outcome.reason === 'checks' ? 'text-danger' : ''">{{
              outcomeLabel(job.outcome.reason)
            }}</span>
          </template>
          <template v-if="job.template">
            <span aria-hidden="true">·</span>
            <span class="font-mono">@local {{ job.template }}</span>
          </template>
          <template v-if="duration">
            <span aria-hidden="true">·</span>
            <span class="tabular-nums">{{ duration }}</span>
          </template>
        </div>
        <p v-if="job.outcome?.detail" class="text-xs text-muted">{{ job.outcome.detail }}</p>

        <!-- Petición -->
        <section>
          <h4 :class="sectionTitle">{{ t('Petición') }}</h4>
          <p class="text-sm break-words whitespace-pre-wrap">{{ job.request }}</p>
          <p v-if="job.mentions.length || job.attachments.length" class="mt-1 flex flex-wrap gap-1">
            <span
              v-for="m in job.mentions"
              :key="m"
              class="rounded-item bg-surface px-1.5 font-mono text-[11px] text-muted"
              >@{{ m }}</span
            >
            <span
              v-for="a in job.attachments"
              :key="a.name"
              class="rounded-item bg-surface px-1.5 text-[11px] text-muted"
              >{{ a.name }}</span
            >
          </p>
        </section>

        <!-- Resumen -->
        <section v-if="job.summary">
          <h4 :class="sectionTitle">{{ t('Resumen de Paula') }}</h4>
          <MarkdownContent :source="job.summary" class="min-w-0 text-sm" />
        </section>

        <!-- Archivos -->
        <section>
          <h4 :class="sectionTitle">
            {{ t('Archivos') }} <span class="tabular-nums">· {{ job.files.length }}</span>
          </h4>
          <p v-if="job.files.length === 0" class="text-xs text-muted">
            {{ t('El encargo no ha tocado ningún archivo.') }}
          </p>
          <ul v-else class="flex flex-col gap-0.5">
            <li v-for="file in job.files" :key="file.path" data-job-file>
              <div
                class="flex min-w-0 items-center gap-1.5 rounded-item px-1 hover:bg-surface-hover"
              >
                <input
                  v-if="inReview && !file.decision"
                  type="checkbox"
                  class="size-3.5 shrink-0 accent-paula"
                  :checked="selected.has(file.path)"
                  :aria-label="t('Elegir {path}', { path: file.path })"
                  @change="toggle('selected', file.path)"
                />
                <button
                  type="button"
                  class="flex min-w-0 flex-1 items-center gap-1.5 py-1 text-left"
                  :aria-expanded="expanded.has(file.path)"
                  :title="`${fileTitle(file)}: ${file.path}`"
                  @click="toggle('expanded', file.path)"
                >
                  <ChevronRight
                    class="shrink-0 text-muted transition-transform duration-150"
                    :class="expanded.has(file.path) ? 'rotate-90' : ''"
                    :size="14"
                    aria-hidden="true"
                  />
                  <component
                    :is="file.change === 'created' ? FilePlus : FilePen"
                    class="shrink-0"
                    :class="file.change === 'created' ? 'text-diff-add' : 'text-muted'"
                    :size="15"
                    :stroke-width="1.75"
                    :aria-label="fileTitle(file)"
                  />
                  <span class="min-w-0 flex-1 truncate font-mono text-[12px]" dir="rtl">
                    <bdi>{{ file.path }}</bdi>
                  </span>
                  <span v-if="counts(file.path)" class="shrink-0 text-xs tabular-nums">
                    <span class="text-diff-add">+{{ counts(file.path)!.added }}</span>
                    <span class="ml-1 text-diff-del">−{{ counts(file.path)!.removed }}</span>
                  </span>
                </button>
                <span
                  v-if="file.decision"
                  class="shrink-0 text-[11px]"
                  :class="file.decision === 'accepted' ? 'text-diff-add' : 'text-muted'"
                  >{{ file.decision === 'accepted' ? t('Aceptado') : t('Rechazado') }}</span
                >
              </div>
              <div v-if="expanded.has(file.path)" class="py-1 pl-6">
                <GitDiff v-if="diffs[file.path]" :diff="diffs[file.path]!" base="copy" />
                <p v-else class="py-2 text-sm text-muted">{{ t('Cargando…') }}</p>
              </div>
            </li>
          </ul>
        </section>

        <!-- Comprobaciones -->
        <section v-if="lastRound && lastRound.checks.length > 0">
          <h4 :class="sectionTitle">{{ t('Comprobaciones') }}</h4>
          <ul class="flex flex-col gap-1">
            <li v-for="check in lastRound.checks" :key="check.checkId">
              <details class="group/check">
                <summary
                  class="flex cursor-pointer list-none items-center gap-1.5 rounded-item px-1 py-0.5 text-sm hover:bg-surface-hover"
                >
                  <component
                    :is="check.ok ? Check : X"
                    class="shrink-0"
                    :class="check.ok ? 'text-diff-add' : 'text-danger'"
                    :size="15"
                    :stroke-width="2"
                    :aria-label="check.ok ? t('Correcto') : t('Falla')"
                  />
                  <span class="min-w-0 flex-1 truncate">{{ check.name }}</span>
                  <span class="shrink-0 text-xs text-muted tabular-nums">
                    {{ checkCounts(check) }}
                  </span>
                </summary>
                <pre
                  class="mt-1 max-h-64 overflow-auto rounded-item bg-code-bg p-2 font-mono text-[11px] whitespace-pre-wrap"
                  >{{ check.output || t('Sin salida.') }}</pre>
              </details>
            </li>
          </ul>
        </section>
        <p
          v-else-if="checksUnconfirmed"
          class="flex items-start gap-1.5 rounded-item bg-surface p-2 text-xs text-muted"
        >
          <CircleAlert class="mt-px shrink-0 text-warning" :size="14" aria-hidden="true" />
          <span>
            {{ t('Comprobaciones sin confirmar: no se han pasado.') }}
            <RouterLink
              :to="{ name: 'project-settings', params: { id: projectId } }"
              class="text-text underline underline-offset-2"
              >{{ t('Ajustes del proyecto') }}</RouterLink
            >
          </span>
        </p>

        <!-- Rondas y pasos -->
        <section v-if="job.rounds.length > 0">
          <h4 :class="sectionTitle">{{ t('Rondas y pasos') }}</h4>
          <details v-for="(round, index) in job.rounds" :key="index" class="mb-1">
            <summary class="cursor-pointer rounded-item px-1 py-0.5 text-sm hover:bg-surface-hover">
              {{ roundTitle(round, index) }}
              <span class="text-xs text-muted tabular-nums">
                ·
                {{
                  round.steps.length === 1 ? t('1 paso') : t('{n} pasos', { n: round.steps.length })
                }}
              </span>
            </summary>
            <pre
              v-if="round.feedback"
              class="mt-1 max-h-40 overflow-auto rounded-item bg-code-bg p-2 font-mono text-[11px] whitespace-pre-wrap"
              >{{ round.feedback }}</pre>
            <ol class="mt-1 flex flex-col gap-0.5 pl-2">
              <li
                v-for="(step, i) in round.steps"
                :key="i"
                class="flex min-w-0 items-center gap-1.5 text-xs"
                :class="step.ok ? 'text-muted' : 'text-danger'"
              >
                <span class="w-5 shrink-0 text-right tabular-nums">{{ i + 1 }}</span>
                <span class="min-w-0 truncate font-mono" :title="stepLabel(step)">{{
                  stepLabel(step)
                }}</span>
              </li>
            </ol>
          </details>
        </section>

        <!-- Datos -->
        <p class="text-xs text-muted">
          {{
            job.brainLabel && job.brainLabel !== job.model
              ? t('Cerebro: {brain} ({model})', { brain: job.brainLabel, model: job.model })
              : t('Cerebro: {brain}', { brain: job.model })
          }}
          <template v-if="tokens"> · {{ tokens }}</template>
        </p>
      </div>

      <!-- Acciones -->
      <div
        v-if="inReview"
        class="flex shrink-0 flex-wrap items-center gap-2 border-t border-border bg-bg p-2"
      >
        <button
          type="button"
          class="btn-primary h-8 rounded-item bg-accent px-3 text-sm text-on-accent transition-colors duration-150 hover:bg-accent-hover disabled:opacity-60"
          :disabled="busy || undecided.length === 0"
          @click="accept"
        >
          {{ targets ? t('Aceptar seleccionados') : t('Aceptar') }}
        </button>
        <button
          type="button"
          class="h-8 rounded-item border border-border px-3 text-sm transition-colors duration-150 hover:bg-surface-hover disabled:opacity-60"
          :disabled="busy || undecided.length === 0"
          @click="confirmReject = true"
        >
          {{ targets ? t('Rechazar seleccionados') : t('Rechazar') }}
        </button>
        <button
          type="button"
          class="ml-auto h-8 rounded-item px-3 text-sm transition-colors duration-150 hover:bg-surface-hover disabled:opacity-60"
          :disabled="busy"
          @click="correcting = true"
        >
          {{ t('Corregir') }}
        </button>
      </div>
    </template>

    <ConfirmDialog
      v-model:open="confirmReject"
      :title="targets ? t('¿Rechazar los archivos elegidos?') : t('¿Rechazar el encargo?')"
      :description="
        t('Los archivos vuelven a como estaban antes del encargo y los que creó Paula se borran.')
      "
      :confirm-label="t('Rechazar')"
      danger
      @confirm="reject"
    />
    <ConflictDialog
      v-model:open="conflictOpen"
      :files="conflicts"
      @force="rejectForce"
      @keep="keepConflicts"
    />
    <CorrectDialog v-model:open="correcting" @send="correct" />
  </div>
</template>

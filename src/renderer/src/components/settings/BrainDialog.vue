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
import { LoaderCircle, RefreshCw, Search, TriangleAlert } from 'lucide-vue-next'
import { computed, ref, useId, watch } from 'vue'
import {
  DEFAULT_BRAIN,
  SaveBrainInputSchema,
  type Brain,
  type BrainTestStep,
  type ModelOption,
  type PaulaProgress,
  type ServerId
} from '../../../../shared/local-ai'
import { fitKey, labelOf, usePaulaStore } from '../../stores/paula'
import BrainTestResult from './BrainTestResult.vue'
import FitBadge from './FitBadge.vue'

/**
 * Añadir o editar un cerebro: elegir un modelo de los servidores del equipo (encendiéndolos si
 * hace falta), con «¿cabe?», y ponerle apodo y etiqueta. Si el servidor dice que el modelo no está
 * preparado para trabajar con archivos, al guardar se ve la prueba en vivo.
 */
const open = defineModel<boolean>('open', { required: true })
const props = defineProps<{
  /** Cerebro a editar; `null` = uno nuevo. */
  brain: Brain | null
}>()

const paula = usePaulaStore()
const ids = { search: useId(), nickname: useId(), tag: useId(), list: useId() }

/** Pestañas: LM Studio y Ollama si están en el equipo, y cada «otro» servidor. */
const tabs = computed<{ id: ServerId; label: string }[]>(() => {
  const list = paula.servers
    .filter((s) => s.kind === 'other' || s.installed || s.running)
    .map((s) => ({ id: s.id, label: s.label }))
  const editing = props.brain?.server
  if (editing && !list.some((tab) => tab.id === editing)) {
    list.unshift({ id: editing, label: serverName(editing) })
  }
  return list
})

function serverName(id: ServerId): string {
  return (
    paula.servers.find((s) => s.id === id)?.label ??
    (id === 'lmstudio' ? 'LM Studio' : id === 'ollama' ? 'Ollama' : id)
  )
}

const server = ref<ServerId | null>(null)
const query = ref('')
const options = ref<ModelOption[]>([])
const loading = ref(false)
const loadError = ref<string | null>(null)

const selected = ref<string | null>(null)
const nickname = ref('')
/** Apodo propuesto la última vez: mientras no lo cambie el usuario, sigue al modelo. */
let suggested = ''
const tag = ref('')
const temperature = ref<number>(DEFAULT_BRAIN.temperature)
const maxOutputTokens = ref<number>(DEFAULT_BRAIN.maxOutputTokens)
const responseTimeoutS = ref<number>(DEFAULT_BRAIN.responseTimeoutS)

const error = ref<string | null>(null)
const busy = ref(false)
/** Prueba al guardar: el cerebro guardado y su resultado. */
const testingId = ref<string | null>(null)
const testSteps = ref<BrainTestStep[] | null>(null)
const testRunning = ref(false)

watch(open, (isOpen) => {
  if (!isOpen) return
  const brain = props.brain
  query.value = ''
  selected.value = brain?.model ?? null
  nickname.value = brain?.nickname ?? ''
  suggested = ''
  tag.value = brain?.tag ?? ''
  temperature.value = brain?.temperature ?? DEFAULT_BRAIN.temperature
  maxOutputTokens.value = brain?.maxOutputTokens ?? DEFAULT_BRAIN.maxOutputTokens
  responseTimeoutS.value = brain?.responseTimeoutS ?? DEFAULT_BRAIN.responseTimeoutS
  error.value = null
  testingId.value = null
  testSteps.value = null
  testRunning.value = false
  options.value = []
  server.value = brain?.server ?? tabs.value[0]?.id ?? null
  if (paula.servers.length === 0) void paula.refreshServers(false)
  void loadModels()
})

// Si los servidores llegan con el diálogo ya abierto, se elige la primera pestaña.
watch(tabs, (list) => {
  if (open.value && server.value === null && list[0]) {
    server.value = list[0].id
    void loadModels()
  }
})

function pickServer(id: ServerId): void {
  if (server.value === id) return
  server.value = id
  query.value = ''
  if (props.brain?.server !== id) selected.value = null
  void loadModels()
}

/** Pide los modelos (enciende el servidor si hace falta); los «¿cabe?» llegan después. */
async function loadModels(): Promise<void> {
  const target = server.value
  if (!target) return
  loading.value = true
  loadError.value = null
  paula.progress = null
  const list = await paula.loadModels(target)
  if (server.value !== target) return
  loading.value = false
  options.value = list
  if (list.length === 0) {
    // Lo puso `paula:progress` mientras se esperaba la lista.
    const now = paula.progress as PaulaProgress | null
    loadError.value =
      now?.phase === 'error'
        ? now.message
        : t('No hay modelos en {server}.', { server: serverName(target) })
  }
}

const filtered = computed(() => {
  const words = query.value.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return options.value
  return options.value.filter((option) => {
    const text = `${option.name} ${option.key}`.toLowerCase()
    return words.every((word) => text.includes(word))
  })
})

const selectedOption = computed(
  () => options.value.find((option) => option.key === selected.value) ?? null
)
const fitOf = (option: ModelOption): ModelOption['fit']['fit'] | null =>
  paula.fits[fitKey(option.server, option.key)]?.fit ?? null
const selectedFit = computed(() => (selectedOption.value ? fitOf(selectedOption.value) : null))

function choose(option: ModelOption): void {
  selected.value = option.key
  error.value = null
  if (!nickname.value.trim() || nickname.value === suggested) {
    nickname.value = option.suggestedNickname
    suggested = option.suggestedNickname
  }
}

const preview = computed(() =>
  nickname.value.trim() ? labelOf({ nickname: nickname.value.trim(), tag: tag.value }) : ''
)

function describe(field: PropertyKey | undefined): string {
  switch (field) {
    case 'nickname':
      return t('Ponle un apodo de 1 a 30 caracteres.')
    case 'tag':
      return t('La etiqueta tiene como mucho 30 caracteres.')
    case 'model':
    case 'server':
      return t('Elige un modelo de la lista.')
    case 'temperature':
      return t('La temperatura va de 0 a 2.')
    case 'maxOutputTokens':
      return t('El límite de respuesta va de 256 a 65536 tokens.')
    case 'responseTimeoutS':
      return t('El tiempo de espera va de 10 a 1800 segundos.')
    default:
      return t('Revisa los datos del cerebro.')
  }
}

async function save(): Promise<void> {
  error.value = null
  const parsed = SaveBrainInputSchema.safeParse({
    id: props.brain?.id ?? crypto.randomUUID(),
    nickname: nickname.value.trim(),
    tag: tag.value.trim(),
    server: server.value,
    model: selected.value ?? '',
    temperature: temperature.value,
    maxOutputTokens: maxOutputTokens.value,
    responseTimeoutS: responseTimeoutS.value
  })
  if (!parsed.success) {
    error.value = describe(parsed.error.issues[0]?.path[0])
    return
  }
  const needsTest = selectedOption.value?.toolsHint === false
  const before = paula.tests[parsed.data.id]
  busy.value = true
  const saved = await paula.saveBrain(parsed.data)
  busy.value = false
  if (!saved) return
  // El main prueba solo si no hay resultado guardado y el servidor duda de las herramientas.
  if (!needsTest || saved.tools) {
    open.value = false
    return
  }
  testingId.value = saved.id
  testRunning.value = true
  paula.progress = null
  const done = paula.tests[saved.id]
  if (done && done !== before) finishTest(done)
}

function finishTest(steps: BrainTestStep[]): void {
  testSteps.value = steps
  testRunning.value = false
}

// El resultado de la prueba al guardar llega por `paula:brainTested`.
watch(
  () => (testingId.value ? paula.tests[testingId.value] : undefined),
  (steps, previous) => {
    if (testRunning.value && steps && steps !== previous) finishTest(steps)
  }
)

async function freeAndRetry(): Promise<void> {
  const id = testingId.value
  if (!id) return
  testRunning.value = true
  paula.progress = null
  const steps = await paula.testBrain(id, true)
  testSteps.value = steps
  testRunning.value = false
}

const input =
  'h-8 w-full min-w-0 rounded-item border border-border bg-bg px-2 text-sm outline-none placeholder:text-muted focus-visible:border-accent'
const label = 'flex flex-col gap-1 text-sm'
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogPortal>
      <DialogOverlay class="fixed inset-0 z-40 bg-overlay" />
      <DialogContent
        class="fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100vh-2rem)] w-[min(36rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col spot spot-dots rounded-dialog bg-surface p-5 text-text shadow-float"
      >
        <DialogTitle class="font-serif text-lg">
          {{ brain ? t('Editar cerebro') : t('Añadir cerebro') }}
        </DialogTitle>
        <DialogDescription class="mt-1 text-sm text-muted">
          {{ t('Elige uno de los modelos que ya tienes y ponle un apodo.') }}
        </DialogDescription>

        <!-- Prueba al guardar -->
        <div v-if="testingId" class="mt-4 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
          <p class="text-sm">
            {{
              t(
                'Comprobando que sabe trabajar con archivos: el servidor dice que puede que no sepa.'
              )
            }}
          </p>
          <BrainTestResult
            :steps="testSteps"
            :running="testRunning"
            :activity="paula.activity"
            class="rounded-item border border-border px-3 py-2"
            @free-and-retry="freeAndRetry"
          />
        </div>

        <form
          v-else
          class="mt-4 -mx-1 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-1"
          @submit.prevent="save"
        >
          <p v-if="tabs.length === 0 && paula.servers.length > 0" class="text-sm text-muted">
            {{ t('Instala LM Studio u Ollama para añadir cerebros.') }}
          </p>

          <div
            v-if="tabs.length > 0"
            role="tablist"
            :aria-label="t('Servidor')"
            class="flex flex-wrap gap-1 border-b border-border"
          >
            <button
              v-for="tab in tabs"
              :key="tab.id"
              type="button"
              role="tab"
              :aria-selected="server === tab.id"
              :aria-controls="ids.list"
              class="-mb-px h-8 border-b-2 px-3 text-sm transition-colors duration-150"
              :class="
                server === tab.id
                  ? 'border-accent text-text'
                  : 'border-transparent text-muted hover:text-text'
              "
              @click="pickServer(tab.id)"
            >
              {{ tab.label }}
            </button>
          </div>

          <div v-if="server" class="flex flex-col gap-2">
            <div class="flex gap-2">
              <div class="relative min-w-0 flex-1">
                <Search
                  :size="14"
                  :stroke-width="1.75"
                  class="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-muted"
                  aria-hidden="true"
                />
                <input
                  :id="ids.search"
                  v-model="query"
                  type="search"
                  spellcheck="false"
                  :placeholder="t('Buscar por nombre')"
                  :aria-label="t('Buscar por nombre')"
                  :class="[input, 'pl-7']"
                />
              </div>
              <button
                type="button"
                class="inline-flex size-8 shrink-0 items-center justify-center rounded-item border border-border text-muted transition-colors duration-150 hover:bg-surface-hover hover:text-text disabled:opacity-50"
                :title="t('Volver a pedir los modelos')"
                :aria-label="t('Volver a pedir los modelos')"
                :disabled="loading"
                @click="loadModels"
              >
                <RefreshCw
                  :size="14"
                  :stroke-width="1.75"
                  :class="loading ? 'motion-safe:animate-spin' : ''"
                  aria-hidden="true"
                />
              </button>
            </div>

            <div
              :id="ids.list"
              role="radiogroup"
              :aria-label="t('Modelo')"
              class="flex max-h-60 min-h-24 flex-col overflow-y-auto rounded-item border border-border"
            >
              <p
                v-if="loading"
                class="flex items-center gap-1.5 px-3 py-2 text-sm text-muted"
                role="status"
              >
                <LoaderCircle
                  :size="14"
                  :stroke-width="2"
                  class="motion-safe:animate-spin"
                  aria-hidden="true"
                />
                {{ paula.activity ?? t('Pidiendo los modelos al servidor…') }}
              </p>
              <div v-else-if="loadError" class="flex flex-col items-start gap-2 px-3 py-2 text-sm">
                <p class="text-danger" role="alert">{{ loadError }}</p>
                <button
                  type="button"
                  class="h-7 rounded-item border border-border px-2.5 transition-colors duration-150 hover:bg-surface-hover"
                  @click="loadModels"
                >
                  {{ t('Reintentar') }}
                </button>
              </div>
              <p v-else-if="filtered.length === 0" class="px-3 py-2 text-sm text-muted">
                {{ t('Ningún modelo coincide.') }}
              </p>
              <template v-else>
                <button
                  v-for="option in filtered"
                  :key="option.key"
                  type="button"
                  role="radio"
                  :aria-checked="selected === option.key"
                  :title="option.key"
                  class="flex min-w-0 items-center gap-2 border-b border-border px-3 py-2 text-left text-sm transition-colors duration-150 last:border-b-0 hover:bg-surface-hover"
                  :class="selected === option.key ? 'bg-selected' : ''"
                  @click="choose(option)"
                >
                  <span class="min-w-0 flex-1">
                    <span class="block truncate">{{ option.name }}</span>
                    <span v-if="option.toolsHint === false" class="block text-xs text-warning">
                      {{ t('Puede que no sepa trabajar con archivos') }}
                    </span>
                  </span>
                  <FitBadge :fit="fitOf(option)" />
                </button>
              </template>
            </div>

            <p
              v-if="selectedFit === 'none'"
              class="flex items-start gap-2 text-xs text-warning"
              role="alert"
            >
              <TriangleAlert :size="14" :stroke-width="1.75" class="mt-px shrink-0" />
              {{ t('No cabe: irá muy lento o no cargará. Puedes guardarlo igualmente.') }}
            </p>
            <p
              v-if="selectedOption?.toolsHint === false"
              class="flex items-start gap-2 text-xs text-muted"
            >
              <TriangleAlert :size="14" :stroke-width="1.75" class="mt-px shrink-0 text-warning" />
              {{
                t(
                  'Al guardarlo, OpenClod comprobará si sabe trabajar con archivos. Si no, quedará marcado «No sirve para Paula».'
                )
              }}
            </p>
          </div>

          <div class="grid grid-cols-2 gap-2">
            <label :class="label" :for="ids.nickname">
              {{ t('Apodo') }}
              <input
                :id="ids.nickname"
                v-model="nickname"
                type="text"
                maxlength="30"
                :placeholder="t('Coder')"
                :class="input"
              />
            </label>
            <label :class="label" :for="ids.tag">
              {{ t('Etiqueta (opcional)') }}
              <input
                :id="ids.tag"
                v-model="tag"
                type="text"
                maxlength="30"
                :placeholder="t('Código')"
                :class="input"
              />
            </label>
          </div>
          <p v-if="preview" class="text-xs text-muted">
            {{ t('Se verá así: {label}', { label: preview }) }}
          </p>

          <details class="text-sm">
            <summary class="cursor-default text-muted">{{ t('Avanzado') }}</summary>
            <div class="mt-2 grid grid-cols-3 gap-2">
              <label :class="label">
                {{ t('Temperatura') }}
                <input
                  v-model.number="temperature"
                  type="number"
                  min="0"
                  max="2"
                  step="0.1"
                  :class="input"
                />
              </label>
              <label :class="label">
                {{ t('Límite de respuesta (tokens)') }}
                <input
                  v-model.number="maxOutputTokens"
                  type="number"
                  min="256"
                  max="65536"
                  step="256"
                  :class="input"
                />
              </label>
              <label :class="label">
                {{ t('Tiempo de espera (s)') }}
                <input
                  v-model.number="responseTimeoutS"
                  type="number"
                  min="10"
                  max="1800"
                  :class="input"
                />
              </label>
            </div>
            <p class="mt-1 text-xs text-muted">
              {{ t('El tiempo de espera cuenta mientras el servidor no envía nada.') }}
            </p>
          </details>

          <p v-if="error" class="text-sm text-danger" role="alert">{{ error }}</p>
          <!-- Enter en un campo guarda. -->
          <button type="submit" class="hidden" tabindex="-1" aria-hidden="true" />
        </form>

        <div class="mt-4 flex items-center justify-end gap-2">
          <template v-if="testingId">
            <DialogClose
              class="btn-primary h-8 rounded-item bg-accent px-3 text-sm text-on-accent transition-colors duration-150 hover:bg-accent-hover"
            >
              {{ testRunning ? t('Seguir en segundo plano') : t('Cerrar') }}
            </DialogClose>
          </template>
          <template v-else>
            <DialogClose
              class="h-8 rounded-item px-3 text-sm transition-colors duration-150 hover:bg-surface-hover"
            >
              {{ t('Cancelar') }}
            </DialogClose>
            <button
              type="button"
              class="btn-primary h-8 rounded-item bg-accent px-3 text-sm text-on-accent transition-colors duration-150 hover:bg-accent-hover disabled:opacity-50"
              :disabled="busy || !selected"
              @click="save"
            >
              {{ t('Guardar') }}
            </button>
          </template>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

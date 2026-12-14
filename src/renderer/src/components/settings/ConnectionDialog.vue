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
import { KeyRound, RefreshCw, TriangleAlert } from 'lucide-vue-next'
import { computed, ref, useId, watch } from 'vue'
import {
  DEFAULT_CONNECTION,
  SaveConnectionInputSchema,
  isLocalUrl,
  normalizeBaseUrl,
  type ConnectionProfile,
  type ProfileTestResult,
  type ServerKind
} from '../../../../shared/local-ai'
import { useDelineanteStore } from '../../stores/delineante'
import ProfileTestResultView from './ProfileTestResult.vue'

/**
 * Crear o editar un perfil de conexión. Una dirección que no es de este equipo muestra el aviso y
 * pide confirmarlo antes de guardar. La clave se guarda cifrada en el main y no vuelve: aquí solo
 * se sabe si la hay.
 */
const open = defineModel<boolean>('open', { required: true })
const props = defineProps<{
  /** Perfil a editar, o datos para uno nuevo (sin `id`). */
  initial: Partial<ConnectionProfile> | null
}>()
const emit = defineEmits<{ saved: [profile: ConnectionProfile] }>()

const delineante = useDelineanteStore()
const presets = computed(() => delineante.config?.presets ?? [])
const safeStorage = computed(() => delineante.config?.safeStorage ?? false)

interface Draft {
  id: string
  name: string
  kind: ServerKind
  baseUrl: string
  model: string
  contextTokens: number
  temperature: number
  maxOutputTokens: number
  responseTimeoutS: number
}

const draft = ref<Draft>(blank())
const editing = ref(false)
const hasKey = ref(false)
/** Clave nueva escrita; vacía = no cambia. */
const newKey = ref('')
const removeKey = ref(false)
const remoteConfirmed = ref(false)
const error = ref<string | null>(null)
const busy = ref(false)
const testing = ref(false)
const testResult = ref<ProfileTestResult | null>(null)
const models = ref<string[]>([])
const loadingModels = ref(false)
const ids = { list: useId(), remote: useId() }

function blank(): Draft {
  return {
    id: crypto.randomUUID(),
    name: 'LM Studio',
    kind: 'lmstudio',
    baseUrl: 'http://localhost:1234',
    model: '',
    ...DEFAULT_CONNECTION
  }
}

watch(open, (isOpen) => {
  if (!isOpen) return
  const init = props.initial ?? {}
  editing.value = !!init.id && delineante.connections.some((c) => c.id === init.id)
  draft.value = { ...blank(), ...stripExtra(init) }
  hasKey.value = init.hasKey ?? false
  remoteConfirmed.value = init.remoteConfirmed ?? false
  newKey.value = ''
  removeKey.value = false
  error.value = null
  testResult.value = null
  models.value = []
  void loadModels()
})

function stripExtra(init: Partial<ConnectionProfile>): Partial<Draft> {
  const rest = { ...init }
  delete rest.hasKey
  delete rest.remoteConfirmed
  return rest
}

const preset = computed(() => presets.value.find((p) => p.kind === draft.value.kind) ?? null)

function setKind(kind: ServerKind): void {
  const before = preset.value
  draft.value.kind = kind
  const next = preset.value
  if (next?.baseUrl) draft.value.baseUrl = next.baseUrl
  // El nombre sigue a la plantilla mientras no lo haya cambiado el usuario.
  if (!draft.value.name.trim() || draft.value.name === before?.label)
    draft.value.name = next?.label ?? draft.value.name
  void loadModels()
}

const urlValid = computed(() => {
  try {
    const url = new URL(draft.value.baseUrl.trim())
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
})
const remote = computed(() => urlValid.value && !isLocalUrl(normalizeBaseUrl(draft.value.baseUrl)))

let modelsTimer: ReturnType<typeof setTimeout> | undefined
watch(
  () => draft.value.baseUrl,
  () => {
    clearTimeout(modelsTimer)
    modelsTimer = setTimeout(() => void loadModels(), 500)
  }
)

async function loadModels(): Promise<void> {
  if (!urlValid.value) {
    models.value = []
    return
  }
  loadingModels.value = true
  const baseUrl = normalizeBaseUrl(draft.value.baseUrl)
  const list = await delineante.models(
    baseUrl,
    draft.value.kind,
    editing.value && hasKey.value ? draft.value.id : undefined
  )
  loadingModels.value = false
  if (normalizeBaseUrl(draft.value.baseUrl) !== baseUrl) return
  models.value = list
  if (!draft.value.model && list.length > 0) draft.value.model = list[0]!
}

/** Guarda el perfil y la clave; devuelve el perfil guardado o `null` con el error a la vista. */
async function persist(): Promise<ConnectionProfile | null> {
  error.value = null
  if (remote.value && !remoteConfirmed.value) {
    error.value = t('Confirma que el código del proyecto puede salir de este equipo.')
    return null
  }
  const parsed = SaveConnectionInputSchema.safeParse({
    ...draft.value,
    name: draft.value.name.trim(),
    model: draft.value.model.trim(),
    baseUrl: normalizeBaseUrl(draft.value.baseUrl),
    ...(remote.value ? { remoteConfirmed: true } : {})
  })
  if (!parsed.success) {
    error.value = describe(parsed.error.issues[0]?.path[0])
    return null
  }
  busy.value = true
  try {
    const saved = await delineante.saveConnection(parsed.data)
    if (!saved.ok) {
      error.value = saved.error.message
      return null
    }
    let profile = saved.data
    editing.value = true
    const key = newKey.value.trim()
    if (key || removeKey.value) {
      const result = await delineante.setKey(profile.id, key || null)
      if (!result.ok) {
        error.value = result.error.message
        return null
      }
      profile = { ...profile, hasKey: result.data.hasKey }
      hasKey.value = result.data.hasKey
      newKey.value = ''
      removeKey.value = false
    }
    return profile
  } finally {
    busy.value = false
  }
}

function describe(field: PropertyKey | undefined): string {
  switch (field) {
    case 'name':
      return t('Ponle un nombre al perfil.')
    case 'baseUrl':
      return t('La dirección no es válida: por ejemplo, http://localhost:1234.')
    case 'model':
      return t('Elige o escribe un modelo.')
    case 'contextTokens':
      return t('El contexto va de 4096 a 1048576 tokens.')
    case 'temperature':
      return t('La temperatura va de 0 a 2.')
    case 'maxOutputTokens':
      return t('Los tokens de salida van de 256 a 65536.')
    case 'responseTimeoutS':
      return t('El tiempo máximo va de 10 a 1800 segundos.')
    default:
      return t('Revisa los datos del perfil.')
  }
}

async function save(): Promise<void> {
  const profile = await persist()
  if (!profile) return
  emit('saved', profile)
  open.value = false
}

async function test(): Promise<void> {
  const profile = await persist()
  if (!profile) return
  emit('saved', profile)
  testing.value = true
  testResult.value = null
  testResult.value = await delineante.test(profile.id)
  testing.value = false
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
        class="fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100vh-2rem)] w-[min(34rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col spot spot-dots rounded-dialog bg-surface p-5 text-text shadow-float"
      >
        <DialogTitle class="font-serif text-lg">
          {{ editing ? t('Editar perfil de conexión') : t('Nuevo perfil de conexión') }}
        </DialogTitle>
        <DialogDescription class="mt-1 text-sm text-muted">
          {{ t('Un servidor local compatible con la API de OpenAI y el modelo que usará.') }}
        </DialogDescription>

        <form
          class="mt-4 -mx-1 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-1"
          @submit.prevent="save"
        >
          <label :class="label">
            {{ t('Servidor') }}
            <select
              :value="draft.kind"
              :class="input"
              @change="setKind(($event.target as HTMLSelectElement).value as ServerKind)"
            >
              <option v-for="p in presets" :key="p.kind" :value="p.kind">{{ p.label }}</option>
            </select>
            <span v-if="preset?.note" class="text-xs text-muted">{{ preset.note }}</span>
          </label>

          <label :class="label">
            {{ t('Nombre') }}
            <input v-model="draft.name" type="text" maxlength="60" :class="input" />
          </label>

          <label :class="label">
            {{ t('Dirección') }}
            <input
              v-model="draft.baseUrl"
              type="url"
              spellcheck="false"
              maxlength="300"
              placeholder="http://localhost:1234"
              :aria-describedby="remote ? ids.remote : undefined"
              :class="[input, 'font-mono text-[13px]']"
            />
          </label>
          <div
            v-if="remote"
            :id="ids.remote"
            class="flex flex-col gap-2 rounded-item border border-warning px-3 py-2 text-sm"
            role="alert"
          >
            <p class="flex items-start gap-2">
              <TriangleAlert
                :size="16"
                :stroke-width="1.75"
                class="mt-0.5 shrink-0 text-warning"
                aria-hidden="true"
              />
              {{
                t(
                  'Esta dirección no es de este equipo: el código del proyecto que lea el Delineante saldrá hacia ese servidor.'
                )
              }}
            </p>
            <label class="flex items-center gap-2">
              <input
                v-model="remoteConfirmed"
                type="checkbox"
                class="size-4 shrink-0 accent-accent"
              />
              {{ t('Entiendo que el código saldrá de este equipo') }}
            </label>
          </div>

          <div :class="label">
            <label :for="`${ids.list}-model`">{{ t('Modelo') }}</label>
            <div class="flex gap-2">
              <input
                :id="`${ids.list}-model`"
                v-model="draft.model"
                type="text"
                spellcheck="false"
                maxlength="200"
                :list="ids.list"
                :placeholder="t('Elige de la lista o escribe su nombre')"
                :class="[input, 'font-mono text-[13px]']"
              />
              <button
                type="button"
                class="inline-flex size-8 shrink-0 items-center justify-center rounded-item border border-border text-muted transition-colors duration-150 hover:bg-surface-hover hover:text-text disabled:opacity-50"
                :title="t('Volver a pedir los modelos')"
                :aria-label="t('Volver a pedir los modelos')"
                :disabled="!urlValid || loadingModels"
                @click="loadModels"
              >
                <RefreshCw
                  :size="14"
                  :stroke-width="1.75"
                  :class="loadingModels ? 'motion-safe:animate-spin' : ''"
                  aria-hidden="true"
                />
              </button>
            </div>
            <datalist :id="ids.list">
              <option v-for="m in models" :key="m" :value="m" />
            </datalist>
            <span class="text-xs text-muted">
              {{
                loadingModels
                  ? t('Pidiendo los modelos al servidor…')
                  : models.length > 0
                    ? t('{n} modelos en el servidor.', { n: models.length })
                    : t('El servidor no responde o no tiene modelos: puedes escribirlo a mano.')
              }}
            </span>
          </div>

          <label :class="label">
            {{ t('Contexto (tokens)') }}
            <input
              v-model.number="draft.contextTokens"
              type="number"
              min="4096"
              max="1048576"
              step="1024"
              :class="input"
            />
          </label>

          <details class="text-sm">
            <summary class="cursor-default text-muted">{{ t('Avanzado') }}</summary>
            <div class="mt-2 grid grid-cols-3 gap-2">
              <label :class="label">
                {{ t('Temperatura') }}
                <input
                  v-model.number="draft.temperature"
                  type="number"
                  min="0"
                  max="2"
                  step="0.1"
                  :class="input"
                />
              </label>
              <label :class="label">
                {{ t('Tokens de salida') }}
                <input
                  v-model.number="draft.maxOutputTokens"
                  type="number"
                  min="256"
                  max="65536"
                  step="256"
                  :class="input"
                />
              </label>
              <label :class="label">
                {{ t('Tiempo máximo (s)') }}
                <input
                  v-model.number="draft.responseTimeoutS"
                  type="number"
                  min="10"
                  max="1800"
                  :class="input"
                />
              </label>
            </div>
            <p class="mt-1 text-xs text-muted">
              {{ t('El tiempo máximo cuenta mientras el servidor no envía nada.') }}
            </p>
          </details>

          <div :class="label">
            <span>{{ t('Clave (opcional)') }}</span>
            <p v-if="!safeStorage" class="flex items-start gap-2 text-xs text-warning">
              <TriangleAlert :size="14" :stroke-width="1.75" class="mt-px shrink-0" />
              {{
                t(
                  'Este equipo no permite guardar claves cifradas, así que no se guardará ninguna. Los servidores locales no suelen necesitarla.'
                )
              }}
            </p>
            <div v-else-if="hasKey && !removeKey" class="flex items-center gap-2">
              <span class="inline-flex items-center gap-1.5 text-sm text-muted">
                <KeyRound :size="14" :stroke-width="1.75" aria-hidden="true" />
                {{ t('Clave guardada') }}
              </span>
              <button
                type="button"
                class="h-7 rounded-item px-2 text-sm transition-colors duration-150 hover:bg-surface-hover"
                @click="removeKey = true"
              >
                {{ t('Quitar') }}
              </button>
            </div>
            <template v-else>
              <input
                v-model="newKey"
                type="password"
                autocomplete="off"
                maxlength="500"
                :aria-label="t('Clave')"
                :placeholder="t('Solo si el servidor la pide')"
                :class="input"
              />
              <span v-if="removeKey" class="text-xs text-muted">
                {{ t('La clave guardada se quitará al guardar.') }}
                <button
                  type="button"
                  class="underline underline-offset-2 hover:text-text"
                  @click="removeKey = false"
                >
                  {{ t('Deshacer') }}
                </button>
              </span>
            </template>
          </div>

          <ProfileTestResultView
            v-if="testing || testResult"
            :result="testResult"
            :running="testing"
            class="rounded-item border border-border px-3 py-2"
          />
          <p v-if="error" class="text-sm text-danger" role="alert">{{ error }}</p>
          <!-- Enter en un campo guarda. -->
          <button type="submit" class="hidden" tabindex="-1" aria-hidden="true" />
        </form>

        <div class="mt-4 flex items-center gap-2">
          <button
            type="button"
            class="h-8 rounded-item border border-border px-3 text-sm transition-colors duration-150 hover:bg-surface-hover disabled:opacity-50"
            :disabled="busy || testing"
            @click="test"
          >
            {{ t('Guardar y probar') }}
          </button>
          <span class="flex-1" />
          <DialogClose
            class="h-8 rounded-item px-3 text-sm transition-colors duration-150 hover:bg-surface-hover"
          >
            {{ t('Cancelar') }}
          </DialogClose>
          <button
            type="button"
            class="btn-primary h-8 rounded-item bg-accent px-3 text-sm text-on-accent transition-colors duration-150 hover:bg-accent-hover disabled:opacity-50"
            :disabled="busy || testing || (remote && !remoteConfirmed)"
            @click="save"
          >
            {{ t('Guardar') }}
          </button>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

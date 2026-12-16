<script setup lang="ts">
import { t } from '../../i18n'
import { KeyRound, RotateCcw, Trash2, TriangleAlert } from 'lucide-vue-next'
import { computed, ref, useId, watch } from 'vue'
import {
  isLocalUrl,
  normalizeBaseUrl,
  type ManagedServerId,
  type OtherServer,
  type SaveServerInput
} from '../../../../shared/local-ai'
import { usePaulaStore } from '../../stores/paula'

/**
 * Dirección y clave de un servidor en «Avanzado»: LM Studio u Ollama (`managed`, con la dirección
 * de serie) o un servidor compatible con nombre y memoria de trabajo escrita a mano (`other`).
 * Una dirección que no es de este equipo pide confirmarlo antes de guardarla. La clave se guarda
 * cifrada en el main y no vuelve: aquí solo se sabe si la hay.
 */
const props = defineProps<{
  /** LM Studio u Ollama; sin él, `server`. */
  managed?: { id: ManagedServerId; label: string; defaultUrl: string }
  server?: OtherServer
}>()
const emit = defineEmits<{ delete: [] }>()

const paula = usePaulaStore()
const uid = useId()

const serverId = computed(() => props.managed?.id ?? props.server?.id ?? '')
const title = computed(() => props.managed?.label ?? props.server?.name ?? '')
const current = computed(() =>
  props.managed ? paula.config?.servers[props.managed.id] : props.server
)

const name = ref('')
const url = ref('')
const contextTokens = ref(32_768)
const confirmed = ref(false)
const newKey = ref('')
const error = ref<string | null>(null)

/** Se rellena al llegar los datos guardados; lo que se escribe después manda. */
watch(
  current,
  (saved) => {
    if (!saved) return
    url.value = saved.baseUrl ?? ''
    confirmed.value = saved.remoteConfirmed ?? false
    if (props.server) {
      name.value = props.server.name
      contextTokens.value = props.server.contextTokens
    }
  },
  { immediate: true }
)

const urlValid = computed(() => {
  if (!url.value.trim()) return !!props.managed
  try {
    const parsed = new URL(url.value.trim())
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
})
const remote = computed(
  () => !!url.value.trim() && urlValid.value && !isLocalUrl(normalizeBaseUrl(url.value))
)

async function save(): Promise<void> {
  error.value = null
  if (!urlValid.value) {
    error.value = t('La dirección no es válida: por ejemplo, http://localhost:1234.')
    return
  }
  if (remote.value && !confirmed.value) return
  const baseUrl = url.value.trim() ? normalizeBaseUrl(url.value) : null
  let input: SaveServerInput
  if (props.managed) {
    input = { id: props.managed.id, baseUrl, ...(remote.value ? { remoteConfirmed: true } : {}) }
  } else {
    if (!name.value.trim()) return void (error.value = t('Ponle un nombre al servidor.'))
    if (!(contextTokens.value >= 4096 && contextTokens.value <= 1_048_576)) {
      return void (error.value = t('El contexto va de 4096 a 1048576 tokens.'))
    }
    input = {
      id: serverId.value,
      name: name.value.trim(),
      baseUrl: baseUrl ?? '',
      contextTokens: contextTokens.value,
      ...(remote.value ? { remoteConfirmed: true } : {})
    }
  }
  const result = await paula.saveServer(input)
  if (!result.ok) error.value = result.error.message
}

function restore(): void {
  url.value = ''
  void save()
}

async function saveKey(key: string | null): Promise<void> {
  error.value = null
  const result = await paula.setKey(serverId.value, key)
  if (!result.ok) error.value = result.error.message
  else newKey.value = ''
}

const input =
  'h-8 w-full min-w-0 rounded-item border border-border bg-bg px-2 text-sm outline-none placeholder:text-muted focus-visible:border-accent'
const smallButton =
  'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-item border border-border px-2.5 text-sm transition-colors duration-150 hover:bg-surface-hover disabled:opacity-50'
</script>

<template>
  <div class="flex flex-col gap-2 py-3">
    <div class="flex items-center gap-2">
      <h4 class="min-w-0 flex-1 truncate text-sm font-medium">
        {{ title }}
      </h4>
      <button
        v-if="managed && current?.baseUrl"
        type="button"
        class="inline-flex h-7 items-center gap-1 rounded-item px-2 text-sm text-muted transition-colors duration-150 hover:bg-surface-hover hover:text-text"
        @click="restore"
      >
        <RotateCcw :size="14" :stroke-width="1.75" aria-hidden="true" /> {{ t('Restaurar') }}
      </button>
      <button
        v-if="server"
        type="button"
        class="inline-flex size-7 items-center justify-center rounded-item text-muted transition-colors duration-150 hover:bg-surface-hover hover:text-text"
        :title="t('Eliminar')"
        :aria-label="t('Eliminar {name}', { name: title })"
        @click="emit('delete')"
      >
        <Trash2 :size="14" :stroke-width="1.75" aria-hidden="true" />
      </button>
    </div>

    <div class="grid gap-2" :class="server ? 'grid-cols-[1fr_auto]' : 'grid-cols-1'">
      <label v-if="server" class="col-span-2 flex flex-col gap-1 text-xs text-muted">
        {{ t('Nombre') }}
        <input v-model="name" type="text" maxlength="40" :class="input" @change="save" />
      </label>
      <label class="flex flex-col gap-1 text-xs text-muted" :for="`${uid}-url`">
        {{ t('Dirección') }}
        <input
          :id="`${uid}-url`"
          v-model="url"
          type="url"
          spellcheck="false"
          maxlength="300"
          :placeholder="managed?.defaultUrl ?? 'http://127.0.0.1:8080'"
          :class="[input, 'font-mono text-[13px]']"
          @change="save"
        />
      </label>
      <label v-if="server" class="flex w-36 flex-col gap-1 text-xs text-muted">
        {{ t('Contexto (tokens)') }}
        <input
          v-model.number="contextTokens"
          type="number"
          min="4096"
          max="1048576"
          step="1024"
          :class="input"
          @change="save"
        />
      </label>
    </div>

    <div
      v-if="remote"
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
            'Esta dirección no es de este equipo: el código del proyecto que lea Paula saldrá hacia ese servidor.'
          )
        }}
      </p>
      <label class="flex items-center gap-2">
        <input
          v-model="confirmed"
          type="checkbox"
          class="size-4 shrink-0 accent-accent"
          @change="save"
        />
        {{ t('Entiendo que el código saldrá de este equipo') }}
      </label>
    </div>

    <div class="flex flex-col gap-1 text-xs text-muted">
      <span>{{ t('Clave (opcional)') }}</span>
      <p v-if="!paula.config?.safeStorage" class="flex items-start gap-2 text-warning">
        <TriangleAlert :size="14" :stroke-width="1.75" class="mt-px shrink-0" />
        {{
          t(
            'Este equipo no permite guardar claves cifradas, así que no se guardará ninguna. Los servidores locales no suelen necesitarla.'
          )
        }}
      </p>
      <div v-else-if="current?.hasKey" class="flex items-center gap-2 text-sm">
        <span class="inline-flex items-center gap-1.5 text-muted">
          <KeyRound :size="14" :stroke-width="1.75" aria-hidden="true" />
          {{ t('Clave guardada') }}
        </span>
        <button
          type="button"
          class="h-7 rounded-item px-2 transition-colors duration-150 hover:bg-surface-hover"
          @click="saveKey(null)"
        >
          {{ t('Quitar') }}
        </button>
      </div>
      <form v-else class="flex gap-2" @submit.prevent="saveKey(newKey.trim() || null)">
        <input
          v-model="newKey"
          type="password"
          autocomplete="off"
          maxlength="500"
          :aria-label="t('Clave')"
          :placeholder="t('Solo si el servidor la pide')"
          :class="input"
        />
        <button type="submit" :class="smallButton" :disabled="!newKey.trim()">
          {{ t('Guardar') }}
        </button>
      </form>
    </div>

    <p v-if="error" class="text-sm text-danger" role="alert">{{ error }}</p>
  </div>
</template>

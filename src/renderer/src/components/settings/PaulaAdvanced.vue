<script setup lang="ts">
import { t } from '../../i18n'
import { Plus, RotateCcw } from 'lucide-vue-next'
import { computed, ref } from 'vue'
import {
  DEFAULT_PAULA,
  DEFAULT_SERVER_URL,
  type OtherServer,
  type PaulaSettings
} from '../../../../shared/local-ai'
import { usePaulaStore } from '../../stores/paula'
import ConfirmDialog from '../ui/ConfirmDialog.vue'
import SettingRow from './SettingRow.vue'
import ServerFields from './ServerFields.vue'

/**
 * «Avanzado» de Paula, plegado: límites de cada encargo, dirección y clave de LM Studio y Ollama,
 * y otros servidores compatibles con la memoria de trabajo escrita a mano. Aquí sí se habla de
 * contexto y tokens.
 */
const props = defineProps<{ settings: PaulaSettings }>()
const emit = defineEmits<{ save: [patch: Partial<PaulaSettings>] }>()

const paula = usePaulaStore()
const others = computed(() => paula.config?.servers.others ?? [])

const MANAGED = [
  { id: 'lmstudio', label: 'LM Studio', defaultUrl: DEFAULT_SERVER_URL.lmstudio },
  { id: 'ollama', label: 'Ollama', defaultUrl: DEFAULT_SERVER_URL.ollama }
] as const

function number(event: Event): number {
  return Number((event.target as HTMLInputElement | HTMLSelectElement).value)
}

const error = ref<string | null>(null)

async function addOther(): Promise<void> {
  error.value = null
  const result = await paula.saveServer({
    id: crypto.randomUUID(),
    name: t('Servidor compatible'),
    baseUrl: 'http://127.0.0.1:8080',
    contextTokens: 32_768
  })
  if (!result.ok) error.value = result.error.message
}

const toDelete = ref<OtherServer | null>(null)
const deleteOpen = ref(false)
function askDelete(server: OtherServer): void {
  toDelete.value = server
  deleteOpen.value = true
}
const deleteBrains = computed(
  () => paula.brains.filter((brain) => brain.server === toDelete.value?.id).length
)
async function confirmDelete(): Promise<void> {
  const server = toDelete.value
  toDelete.value = null
  if (server) await paula.deleteServer(server.id)
}

const restoreOpen = ref(false)
async function restoreDefaults(): Promise<void> {
  emit('save', {
    maxSteps: DEFAULT_PAULA.maxSteps,
    maxFiles: DEFAULT_PAULA.maxFiles,
    retries: DEFAULT_PAULA.retries
  })
  for (const server of MANAGED) {
    if (paula.config?.servers[server.id].baseUrl) {
      await paula.saveServer({ id: server.id, baseUrl: null })
    }
  }
}

const input =
  'h-8 rounded-item border border-border bg-surface px-2 text-sm outline-none focus-visible:border-accent'
const button =
  'inline-flex h-8 items-center gap-1.5 rounded-item border border-border px-3 text-sm transition-colors duration-150 hover:bg-surface-hover disabled:opacity-50'
</script>

<template>
  <details class="group">
    <summary class="cursor-default py-1 text-sm text-muted hover:text-text">
      {{ t('Avanzado') }}
    </summary>
    <div class="mt-2 flex flex-col gap-4">
      <div
        class="spot spot-dots relative isolate divide-y divide-border rounded-item border border-border bg-surface px-4"
      >
        <SettingRow
          :label="t('Pasos por encargo')"
          :description="t('Cada lectura, búsqueda o edición cuenta como un paso.')"
          for="paula-pasos"
        >
          <input
            id="paula-pasos"
            :value="props.settings.maxSteps"
            type="number"
            min="5"
            max="200"
            :class="[input, 'w-20']"
            @change="emit('save', { maxSteps: number($event) })"
          />
        </SettingRow>
        <SettingRow :label="t('Archivos por encargo')" for="paula-archivos">
          <input
            id="paula-archivos"
            :value="props.settings.maxFiles"
            type="number"
            min="1"
            max="200"
            :class="[input, 'w-20']"
            @change="emit('save', { maxFiles: number($event) })"
          />
        </SettingRow>
        <SettingRow
          :label="t('Reintentos')"
          :description="t('Veces que vuelve a intentarlo si fallan las comprobaciones.')"
          for="paula-reintentos"
        >
          <select
            id="paula-reintentos"
            :value="props.settings.retries"
            :class="[input, 'w-20']"
            @change="emit('save', { retries: number($event) })"
          >
            <option v-for="n in [0, 1, 2, 3]" :key="n" :value="n">{{ n }}</option>
          </select>
        </SettingRow>
      </div>

      <div>
        <h4 class="mb-1 text-sm font-medium">{{ t('Servidores') }}</h4>
        <div
          class="spot spot-dots relative isolate divide-y divide-border rounded-item border border-border bg-surface px-4"
        >
          <ServerFields v-for="server in MANAGED" :key="server.id" :managed="server" />
        </div>
      </div>

      <div>
        <div class="mb-1 flex items-center gap-2">
          <h4 class="flex-1 text-sm font-medium">{{ t('Otros servidores compatibles') }}</h4>
          <button type="button" :class="button" @click="addOther">
            <Plus :size="14" :stroke-width="2" aria-hidden="true" /> {{ t('Añadir') }}
          </button>
        </div>
        <p class="mb-1 text-xs text-muted">
          {{
            t(
              'Servidores compatibles con la API de OpenAI (llama.cpp, vLLM…). OpenClod no los enciende ni carga sus modelos, y no informan de su contexto: escríbelo a mano.'
            )
          }}
        </p>
        <div
          v-if="others.length > 0"
          class="spot spot-dots relative isolate divide-y divide-border rounded-item border border-border bg-surface px-4"
        >
          <ServerFields
            v-for="server in others"
            :key="server.id"
            :server="server"
            @delete="askDelete(server)"
          />
        </div>
        <p v-if="error" class="mt-1 text-sm text-danger" role="alert">{{ error }}</p>
      </div>

      <div>
        <button type="button" :class="button" @click="restoreOpen = true">
          <RotateCcw :size="14" :stroke-width="1.75" aria-hidden="true" />
          {{ t('Restaurar valores por defecto') }}
        </button>
      </div>
    </div>

    <ConfirmDialog
      v-model:open="deleteOpen"
      :title="t('¿Eliminar el servidor «{name}»?', { name: toDelete?.name ?? '' })"
      :description="
        deleteBrains > 0
          ? t('Se borran también sus {n} cerebros y su clave guardada.', { n: deleteBrains })
          : t('Se borra también su clave guardada.')
      "
      :confirm-label="t('Eliminar')"
      danger
      @confirm="confirmDelete"
    />
    <ConfirmDialog
      v-model:open="restoreOpen"
      :title="t('¿Restaurar los valores por defecto?')"
      :description="
        t(
          'Pasos, archivos y reintentos vuelven a los de serie, y LM Studio y Ollama a su dirección de serie. Las claves y los otros servidores no cambian.'
        )
      "
      :confirm-label="t('Restaurar')"
      @confirm="restoreDefaults"
    />
  </details>
</template>

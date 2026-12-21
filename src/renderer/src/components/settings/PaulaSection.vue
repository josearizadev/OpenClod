<script setup lang="ts">
import { t } from '../../i18n'
import { ref, watch } from 'vue'
import {
  IDLE_UNLOAD_OPTIONS,
  PaulaSettingsSchema,
  type Brain,
  type IdleUnloadMinutes,
  type PaulaSettings
} from '../../../../shared/local-ai'
import { useDelineanteStore } from '../../stores/delineante'
import { usePaulaStore } from '../../stores/paula'
import { useUiStore } from '../../stores/ui'
import ConfirmDialog from '../ui/ConfirmDialog.vue'
import BrainDialog from './BrainDialog.vue'
import BrainList from './BrainList.vue'
import DirListInput from './DirListInput.vue'
import PaulaAdvanced from './PaulaAdvanced.vue'
import ServerStatusCard from './ServerStatusCard.vue'
import SettingRow from './SettingRow.vue'
import SettingSwitch from './SettingSwitch.vue'

/**
 * Ajustes → Paula: el interruptor para activarla y, activada, el estado de los servidores, los
 * cerebros, cuándo liberar la gráfica, sus instrucciones y carpetas, y «Avanzado». Cada cambio se
 * guarda al momento.
 */
const ui = useUiStore()
const paula = usePaulaStore()
const delineante = useDelineanteStore()

// Al abrir con Paula activada o al activarla.
watch(
  () => ui.paulaEnabled,
  async (enabled) => {
    if (!enabled) return
    await paula.load()
    await paula.refreshServers(false)
    // «¿Cabe?» de los cerebros: solo de los servidores ya encendidos, para no encenderlos al abrir.
    const used = new Set(paula.brains.map((brain) => brain.server))
    for (const server of paula.servers) {
      if (used.has(server.id) && server.running && !server.outdated && !paula.models[server.id])
        void paula.loadModels(server.id)
    }
  },
  { immediate: true }
)

/* ── Activar y desactivar ── */

const confirmOff = ref(false)

/** Desactivar con un encargo en marcha o en cola pide confirmación: se paran. */
function toggle(enabled: boolean): void {
  const status = delineante.status
  if (!enabled && status && (status.running || status.queue.length > 0)) {
    confirmOff.value = true
    return
  }
  void ui.setPaulaEnabled(enabled)
}

/* ── Ajustes de Paula ── */

const draft = ref<PaulaSettings | null>(null)
const draftError = ref<string | null>(null)
// Solo al llegar la primera vez: después, el borrador manda (lo que se escribe mientras se guarda
// no se pierde).
watch(
  () => paula.config?.paula,
  (settings) => {
    if (settings && !draft.value)
      draft.value = { ...settings, allowedDirs: [...settings.allowedDirs] }
  },
  { immediate: true }
)

/** Guardados en orden: el siguiente parte de lo que dejó el anterior. */
let saving: Promise<void> = Promise.resolve()

/** Aplica `patch` y guarda; si no es válido, lo explica y no lo guarda. */
function save(patch: Partial<PaulaSettings> = {}): Promise<void> {
  const current = draft.value
  if (!current) return saving
  Object.assign(current, patch)
  const parsed = PaulaSettingsSchema.safeParse(current)
  if (!parsed.success) {
    draftError.value = issue(parsed.error.issues[0]?.path[0])
    return saving
  }
  draftError.value = null
  const next = parsed.data
  saving = saving.then(async () => {
    const saved = paula.config?.paula
    if (JSON.stringify(next) === JSON.stringify(saved)) return
    if (!(await paula.savePaula(next)) && saved)
      draft.value = { ...saved, allowedDirs: [...saved.allowedDirs] }
  })
  return saving
}

function issue(field: PropertyKey | undefined): string {
  switch (field) {
    case 'instructions':
      return t('Las instrucciones pasan de 8000 caracteres.')
    case 'maxSteps':
      return t('Los pasos van de 5 a 200.')
    case 'maxFiles':
      return t('Los archivos van de 1 a 200.')
    case 'retries':
      return t('Los reintentos van de 0 a 3.')
    default:
      return t('Revisa los ajustes de Paula.')
  }
}

/* ── Liberar la gráfica ── */

function idleLabel(minutes: IdleUnloadMinutes): string {
  if (minutes === 0) return t('No liberar')
  if (minutes === 60) return t('1 h')
  return t('{n} min', { n: minutes })
}

/* ── Cerebros ── */

const dialogOpen = ref(false)
const editing = ref<Brain | null>(null)
function openBrain(brain: Brain | null): void {
  editing.value = brain
  dialogOpen.value = true
}

const sectionTitle = 'mb-1 font-serif text-lg'
const section =
  'spot spot-dots relative isolate divide-y divide-border rounded-item border border-border bg-surface px-4'
const input =
  'h-8 rounded-item border border-border bg-surface px-2 text-sm outline-none focus-visible:border-accent'
</script>

<template>
  <section aria-labelledby="ajustes-paula" class="flex flex-col gap-4">
    <div>
      <h2 id="ajustes-paula" :class="sectionTitle">Paula</h2>
      <p class="text-xs text-muted">
        {{
          t(
            'Paula hace encargos acotados (tests, CRUD, documentación) con un modelo de tu equipo. Escribe @local en el chat para encargarle algo.'
          )
        }}
      </p>
    </div>

    <div :class="section">
      <SettingRow
        :label="t('Activar Paula')"
        :description="t('IA local en tu equipo para hacer encargos sin gastar uso de Claude.')"
        for="paula-activar"
      >
        <SettingSwitch
          id="paula-activar"
          :model-value="ui.paulaEnabled"
          @update:model-value="toggle"
        />
      </SettingRow>
    </div>

    <template v-if="ui.paulaEnabled">
      <ServerStatusCard />

      <BrainList @add="openBrain(null)" @edit="openBrain" />

      <div :class="section">
        <SettingRow
          :label="t('Liberar la gráfica tras')"
          :description="
            t(
              'Tiempo sin encargos tras el que el cerebro deja libre la gráfica, aunque cierres OpenClod.'
            )
          "
          for="paula-liberar"
        >
          <select
            id="paula-liberar"
            :value="paula.config?.idleUnloadMin ?? 10"
            :disabled="!paula.config"
            :class="input"
            @change="
              paula.setIdle(Number(($event.target as HTMLSelectElement).value) as IdleUnloadMinutes)
            "
          >
            <option v-for="minutes in IDLE_UNLOAD_OPTIONS" :key="minutes" :value="minutes">
              {{ idleLabel(minutes) }}
            </option>
          </select>
        </SettingRow>
      </div>

      <template v-if="draft">
        <div :class="section">
          <div class="flex flex-col gap-1 py-3">
            <label for="paula-instrucciones" class="text-sm">
              {{ t('Instrucciones de Paula') }}
            </label>
            <p class="text-xs text-muted">
              {{
                t(
                  'Normas para todos los encargos, en Markdown: convenciones, estilo, qué no tocar. Cada proyecto añade las de sus plantillas.'
                )
              }}
            </p>
            <textarea
              id="paula-instrucciones"
              v-model="draft.instructions"
              rows="5"
              maxlength="8000"
              spellcheck="false"
              :placeholder="
                t('Por ejemplo: usa TypeScript estricto y sigue el estilo de los archivos vecinos.')
              "
              class="w-full resize-y rounded-item border border-border bg-bg px-2 py-1.5 font-mono text-[13px] outline-none placeholder:text-muted focus-visible:border-accent"
              @change="save()"
            />
          </div>
          <div class="flex flex-col gap-1 py-3">
            <span class="text-sm">{{ t('Carpetas donde puede escribir') }}</span>
            <p class="text-xs text-muted">
              {{
                t(
                  'En los encargos sin plantilla o con una que no fije las suyas. Puede leer todo el proyecto.'
                )
              }}
            </p>
            <DirListInput
              :model-value="draft.allowedDirs"
              :label="t('Carpetas donde puede escribir')"
              @update:model-value="save({ allowedDirs: $event })"
            />
          </div>
        </div>
        <p v-if="draftError" class="-mt-3 text-sm text-danger" role="alert">{{ draftError }}</p>

        <PaulaAdvanced :settings="draft" @save="save" />
      </template>
      <div v-else class="h-24 animate-pulse rounded-item bg-surface-hover" aria-busy="true" />

      <BrainDialog v-model:open="dialogOpen" :brain="editing" />
    </template>

    <p class="text-xs text-muted">{{ t('Paula se llama así en homenaje a una delineante.') }}</p>

    <ConfirmDialog
      v-model:open="confirmOff"
      :title="t('¿Desactivar Paula?')"
      :description="
        t(
          'Se parará el encargo en marcha y se vaciará la cola. Los encargos por revisar se conservan.'
        )
      "
      :confirm-label="t('Desactivar')"
      danger
      @confirm="ui.setPaulaEnabled(false)"
    />
  </section>
</template>

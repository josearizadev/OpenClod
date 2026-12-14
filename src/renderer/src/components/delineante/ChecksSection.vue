<script setup lang="ts">
import { t } from '../../i18n'
import { PackageSearch, Plus, ShieldCheck, TriangleAlert, X } from 'lucide-vue-next'
import { computed, ref, watch } from 'vue'
import {
  CheckCommandSchema,
  DEFAULT_CHECK_TIMEOUT_S,
  type CheckCommand,
  type CheckKind
} from '../../../../shared/local-ai'
import { useDelineanteStore } from '../../stores/delineante'
import SettingSwitch from '../settings/SettingSwitch.vue'

/**
 * Ajustes del proyecto → Comprobaciones: los comandos que se pasan al terminar cada encargo. Sin
 * comandos se proponen los de `package.json`; ninguno se ejecuta hasta que el usuario los
 * confirma, y cualquier cambio pide confirmarlos otra vez.
 */
const props = defineProps<{ projectId: string }>()
const delineante = useDelineanteStore()

const config = computed(() => delineante.projects[props.projectId] ?? null)

/** Filas en edición. Las propuestas no se guardan hasta que se tocan o se confirman. */
const rows = ref<CheckCommand[]>([])
const proposed = ref(false)
const error = ref<string | null>(null)
const busy = ref(false)
const detected = ref<'none' | null>(null)

watch(
  config,
  (cfg) => {
    if (!cfg) return
    proposed.value = cfg.checks.length === 0 && cfg.suggested.length > 0
    rows.value = (proposed.value ? cfg.suggested : cfg.checks).map((c) => ({ ...c }))
  },
  { immediate: true }
)

const KINDS: { value: CheckKind; label: string }[] = [
  { value: 'types', label: t('Tipos') },
  { value: 'lint', label: t('Lint') },
  { value: 'tests', label: t('Tests') },
  { value: 'other', label: t('Otro') }
]

const enabledCount = computed(() => rows.value.filter((r) => r.enabled).length)
const confirmed = computed(() => !proposed.value && (config.value?.checksConfirmed ?? false))
const needsConfirm = computed(() => enabledCount.value > 0 && !confirmed.value)

/** Valida las filas; si alguna no vale, lo explica y devuelve `null`. */
function valid(): CheckCommand[] | null {
  const out: CheckCommand[] = []
  for (const row of rows.value) {
    const parsed = CheckCommandSchema.safeParse(row)
    if (!parsed.success) {
      const field = parsed.error.issues[0]?.path[0]
      error.value =
        field === 'timeoutS'
          ? t('El tiempo máximo va de 5 a 1800 segundos.')
          : field === 'command'
            ? t('Escribe el comando de «{name}».', { name: row.name || '…' })
            : t('Ponle un nombre a cada comando.')
      return null
    }
    out.push(parsed.data)
  }
  if (new Set(out.map((c) => c.name)).size !== out.length) {
    error.value = t('Hay dos comandos con el mismo nombre.')
    return null
  }
  error.value = null
  return out
}

async function persist(confirm: boolean): Promise<void> {
  const checks = valid()
  if (!checks || busy.value) return
  busy.value = true
  const ok = await delineante.saveChecks(props.projectId, checks, confirm)
  busy.value = false
  if (ok) proposed.value = false
}

/** Un cambio en una fila: se guarda sin confirmar (las propuestas, en cuanto se tocan). */
function changed(): void {
  void persist(false)
}

function add(): void {
  rows.value.push({
    id: crypto.randomUUID(),
    name: '',
    command: '',
    timeoutS: DEFAULT_CHECK_TIMEOUT_S,
    kind: 'other',
    enabled: true
  })
}

function remove(id: string): void {
  rows.value = rows.value.filter((r) => r.id !== id)
  void persist(false)
}

async function detect(): Promise<void> {
  detected.value = null
  const cfg = await delineante.loadProject(props.projectId)
  if (cfg && cfg.checks.length === 0 && cfg.suggested.length === 0) detected.value = 'none'
}

const input =
  'h-8 min-w-0 rounded-item border border-border bg-bg px-2 text-sm outline-none placeholder:text-muted focus-visible:border-accent'
const button =
  'inline-flex h-8 items-center gap-1.5 rounded-item border border-border px-3 text-sm transition-colors duration-150 hover:bg-surface-hover disabled:opacity-50'
</script>

<template>
  <section aria-labelledby="proyecto-comprobaciones">
    <div class="mb-1 flex flex-wrap items-center gap-2">
      <h2 id="proyecto-comprobaciones" class="flex-1 font-serif text-lg">
        {{ t('Comprobaciones') }}
      </h2>
      <button
        v-if="rows.length === 0"
        type="button"
        :class="button"
        :disabled="busy"
        @click="detect"
      >
        <PackageSearch :size="14" :stroke-width="1.75" aria-hidden="true" />
        {{ t('Detectar en package.json') }}
      </button>
      <button type="button" :class="button" :disabled="busy || rows.length >= 10" @click="add">
        <Plus :size="14" :stroke-width="2" aria-hidden="true" /> {{ t('Añadir comando') }}
      </button>
    </div>
    <p class="mb-2 text-xs text-muted">
      {{
        t(
          'Se ejecutan en la carpeta del proyecto al terminar un encargo con cambios. Los de tipos y lint se pasan también antes, para separar los errores que ya había.'
        )
      }}
    </p>

    <div
      v-if="needsConfirm"
      class="mb-2 flex flex-wrap items-center gap-3 rounded-item border border-warning px-3 py-2 text-sm"
      role="alert"
    >
      <TriangleAlert
        :size="16"
        :stroke-width="1.75"
        class="shrink-0 text-warning"
        aria-hidden="true"
      />
      <span class="min-w-0 flex-1">
        {{
          proposed
            ? t(
                'Propuestos a partir de package.json. Estos comandos se ejecutarán en tu equipo al terminar cada encargo.'
              )
            : t('Estos comandos se ejecutarán en tu equipo al terminar cada encargo.')
        }}
      </span>
      <button
        type="button"
        class="btn-primary h-8 shrink-0 rounded-item bg-accent px-3 text-sm text-on-accent transition-colors duration-150 hover:bg-accent-hover disabled:opacity-50"
        :disabled="busy"
        @click="persist(true)"
      >
        {{ t('Confirmar') }}
      </button>
    </div>
    <p v-else-if="enabledCount > 0" class="mb-2 flex items-center gap-1.5 text-xs text-muted">
      <ShieldCheck :size="14" :stroke-width="1.75" aria-hidden="true" />
      {{ t('Confirmados: se ejecutan al terminar cada encargo.') }}
    </p>

    <div
      class="spot spot-dots relative isolate divide-y divide-border rounded-item border border-border bg-surface px-4"
    >
      <p v-if="!config" class="py-3 text-sm text-muted">{{ t('Cargando…') }}</p>
      <p v-else-if="rows.length === 0" class="py-3 text-sm text-muted">
        {{
          detected === 'none'
            ? t('package.json no tiene scripts de typecheck, lint ni test. Añádelos a mano.')
            : t('Sin comandos: los encargos no se comprueban.')
        }}
      </p>
      <div
        v-for="row in rows"
        :key="row.id"
        class="grid grid-cols-[auto_8rem_1fr_6rem_5rem_auto] items-center gap-2 py-2"
        :class="row.enabled ? '' : 'opacity-60'"
      >
        <SettingSwitch
          v-model="row.enabled"
          :label="t('Activar {name}', { name: row.name })"
          :disabled="busy"
          @update:model-value="changed"
        />
        <input
          v-model="row.name"
          type="text"
          maxlength="40"
          :placeholder="t('Nombre')"
          :aria-label="t('Nombre')"
          :class="input"
          @change="changed"
        />
        <input
          v-model="row.command"
          type="text"
          spellcheck="false"
          maxlength="500"
          placeholder="npm run test"
          :aria-label="t('Comando')"
          :class="[input, 'font-mono text-[13px]']"
          @change="changed"
        />
        <select v-model="row.kind" :aria-label="t('Tipo')" :class="input" @change="changed">
          <option v-for="k in KINDS" :key="k.value" :value="k.value">{{ k.label }}</option>
        </select>
        <input
          v-model.number="row.timeoutS"
          type="number"
          min="5"
          max="1800"
          :title="t('Tiempo máximo (s)')"
          :aria-label="t('Tiempo máximo (s)')"
          :class="input"
          @change="changed"
        />
        <button
          type="button"
          class="inline-flex size-8 items-center justify-center rounded-item text-muted transition-colors duration-150 hover:bg-surface-hover hover:text-text disabled:opacity-50"
          :aria-label="t('Quitar {name}', { name: row.name })"
          :disabled="busy"
          @click="remove(row.id)"
        >
          <X :size="14" :stroke-width="2" aria-hidden="true" />
        </button>
      </div>
    </div>
    <p v-if="error" class="mt-1 text-sm text-danger" role="alert">{{ error }}</p>
  </section>
</template>

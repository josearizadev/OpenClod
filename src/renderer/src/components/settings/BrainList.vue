<script setup lang="ts">
import { t } from '../../i18n'
import { Pencil, Plus, Stethoscope, Trash2 } from 'lucide-vue-next'
import { computed, ref } from 'vue'
import type { Brain, Fit, ServerId } from '../../../../shared/local-ai'
import { fitKey, labelOf, usePaulaStore } from '../../stores/paula'
import DelineanteAvatar from '../delineante/DelineanteAvatar.vue'
import ConfirmDialog from '../ui/ConfirmDialog.vue'
import BrainTestResult from './BrainTestResult.vue'
import FitBadge from './FitBadge.vue'

/** Los cerebros de Paula: «¿cabe?», el de por defecto y Probar, Editar y Eliminar. */
const emit = defineEmits<{ add: []; edit: [brain: Brain] }>()

const paula = usePaulaStore()

function serverLabel(id: ServerId): string {
  const known = paula.servers.find((s) => s.id === id)?.label
  if (known) return known
  if (id === 'lmstudio') return 'LM Studio'
  if (id === 'ollama') return 'Ollama'
  return paula.config?.servers.others.find((o) => o.id === id)?.name ?? id
}

const defaultId = computed(() => paula.defaultBrain?.id ?? null)

/** «¿Cabe?» del modelo, si ya se pidieron los modelos de su servidor. */
function fitOf(brain: Brain): { fit: Fit | null } | null {
  const models = paula.models[brain.server]
  if (!models?.some((m) => m.key === brain.model)) return null
  return { fit: paula.fits[fitKey(brain.server, brain.model)]?.fit ?? null }
}

/** El servidor respondió con su lista y el modelo ya no está. */
function missing(brain: Brain): boolean {
  const models = paula.models[brain.server]
  return !!models && models.length > 0 && !models.some((m) => m.key === brain.model)
}

/* ── Probar ── */

const testing = ref<string | null>(null)
async function test(brain: Brain, allowFreeForeign = false): Promise<void> {
  testing.value = brain.id
  paula.progress = null
  await paula.testBrain(brain.id, allowFreeForeign)
  if (testing.value === brain.id) testing.value = null
}
const shownTests = ref<Set<string>>(new Set())
function runTest(brain: Brain, allowFreeForeign = false): void {
  shownTests.value = new Set(shownTests.value).add(brain.id)
  void test(brain, allowFreeForeign)
}

/* ── Eliminar ── */

const toDelete = ref<Brain | null>(null)
const deleteOpen = ref(false)
function askDelete(brain: Brain): void {
  toDelete.value = brain
  deleteOpen.value = true
}
async function confirmDelete(): Promise<void> {
  const brain = toDelete.value
  toDelete.value = null
  if (brain) await paula.deleteBrain(brain.id)
}

const section =
  'spot spot-dots relative isolate divide-y divide-border rounded-item border border-border bg-surface px-4'
const iconButton =
  'inline-flex size-8 items-center justify-center rounded-item text-muted transition-colors duration-150 hover:bg-surface-hover hover:text-text disabled:opacity-50'
</script>

<template>
  <div class="flex flex-col gap-1">
    <div class="mb-1 flex items-center gap-2">
      <h3 class="flex-1 text-sm font-medium">{{ t('Cerebros') }}</h3>
      <button
        type="button"
        class="btn-primary inline-flex h-8 items-center gap-1 rounded-item bg-accent px-3 text-sm text-on-accent transition-colors duration-150 hover:bg-accent-hover"
        @click="emit('add')"
      >
        <Plus :size="14" :stroke-width="2" aria-hidden="true" /> {{ t('Añadir cerebro') }}
      </button>
    </div>

    <div :class="section">
      <p v-if="paula.brains.length === 0" class="py-3 text-sm text-muted">
        {{ t('Aún no tienes cerebros. Añade uno con los modelos que ya tienes.') }}
      </p>
      <div v-for="brain in paula.brains" :key="brain.id" class="flex flex-col gap-2 py-3">
        <div class="flex min-w-0 items-center gap-2">
          <DelineanteAvatar :size="24" />
          <div class="min-w-0 flex-1">
            <p class="flex min-w-0 flex-wrap items-center gap-1.5 text-sm">
              <span class="min-w-0 truncate">
                <span class="font-medium">{{ brain.nickname }}</span>
                <template v-if="brain.tag.trim()"> · {{ brain.tag }}</template>
              </span>
              <span
                v-if="brain.id === defaultId"
                class="shrink-0 rounded-full bg-delineante-soft px-1.5 text-xs text-delineante"
              >
                {{ t('Por defecto') }}
              </span>
              <span
                v-if="brain.tools === 'failed'"
                class="shrink-0 rounded-full border border-danger px-1.5 text-xs text-danger"
              >
                {{ t('No sirve para Paula') }}
              </span>
              <FitBadge v-if="fitOf(brain)" :fit="fitOf(brain)?.fit ?? null" />
            </p>
            <p class="truncate text-xs text-muted" :title="brain.model">
              <span class="font-mono">{{ brain.model }}</span> · {{ serverLabel(brain.server) }}
            </p>
            <p v-if="missing(brain)" class="text-xs text-danger">
              {{
                t('El modelo {model} ya no está en {server}.', {
                  model: brain.model,
                  server: serverLabel(brain.server)
                })
              }}
            </p>
          </div>
          <button
            type="button"
            :class="iconButton"
            :title="t('Probar')"
            :aria-label="t('Probar {name}', { name: labelOf(brain) })"
            :disabled="testing !== null"
            @click="runTest(brain)"
          >
            <Stethoscope :size="16" :stroke-width="1.75" aria-hidden="true" />
          </button>
          <button
            type="button"
            :class="iconButton"
            :title="t('Editar')"
            :aria-label="t('Editar {name}', { name: labelOf(brain) })"
            @click="emit('edit', brain)"
          >
            <Pencil :size="16" :stroke-width="1.75" aria-hidden="true" />
          </button>
          <button
            type="button"
            :class="iconButton"
            :title="t('Eliminar')"
            :aria-label="t('Eliminar {name}', { name: labelOf(brain) })"
            @click="askDelete(brain)"
          >
            <Trash2 :size="16" :stroke-width="1.75" aria-hidden="true" />
          </button>
        </div>
        <BrainTestResult
          v-if="shownTests.has(brain.id) && (testing === brain.id || paula.tests[brain.id])"
          :steps="paula.tests[brain.id] ?? null"
          :running="testing === brain.id"
          :activity="paula.activity"
          class="rounded-item border border-border px-3 py-2"
          @free-and-retry="runTest(brain, true)"
        />
      </div>
    </div>

    <ConfirmDialog
      v-model:open="deleteOpen"
      :title="t('¿Eliminar el cerebro «{name}»?', { name: toDelete ? labelOf(toDelete) : '' })"
      :description="t('El modelo sigue en tu equipo; solo se quita de Paula.')"
      :confirm-label="t('Eliminar')"
      danger
      @confirm="confirmDelete"
    />
  </div>
</template>

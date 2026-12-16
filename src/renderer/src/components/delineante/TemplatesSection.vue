<script setup lang="ts">
import { t } from '../../i18n'
import { ListChecks, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-vue-next'
import { computed, ref } from 'vue'
import { JobTemplateSchema, type JobTemplate } from '../../../../shared/local-ai'
import { useDelineanteStore } from '../../stores/delineante'
import { usePaulaStore } from '../../stores/paula'
import DirListInput from '../settings/DirListInput.vue'
import SettingSwitch from '../settings/SettingSwitch.vue'
import ConfirmDialog from '../ui/ConfirmDialog.vue'

/**
 * Ajustes del proyecto → Plantillas del Delineante: la palabra tras `@local`, sus instrucciones,
 * dónde puede escribir y si se pasan las comprobaciones. Se editan de una en una.
 */
const props = defineProps<{ projectId: string }>()
const delineante = useDelineanteStore()
const paula = usePaulaStore()

const templates = computed(() => delineante.projects[props.projectId]?.templates ?? null)
const agentDirs = computed(() => paula.config?.paula.allowedDirs ?? [])

/** Plantilla abierta en el editor (copia); `isNew` si aún no está en la lista. */
const draft = ref<JobTemplate | null>(null)
const isNew = ref(false)
const error = ref<string | null>(null)
const busy = ref(false)

function edit(template: JobTemplate): void {
  draft.value = { ...template, allowedDirs: template.allowedDirs && [...template.allowedDirs] }
  isNew.value = false
  error.value = null
}

function create(): void {
  draft.value = {
    id: crypto.randomUUID(),
    name: '',
    description: '',
    instructions: '',
    allowedDirs: null,
    runChecks: true
  }
  isNew.value = true
  error.value = null
}

function cancel(): void {
  draft.value = null
  error.value = null
}

function setOwnDirs(own: boolean): void {
  if (!draft.value) return
  draft.value.allowedDirs = own ? [...agentDirs.value] : null
}

async function save(): Promise<void> {
  const current = draft.value
  const list = templates.value
  if (!current || !list || busy.value) return
  const parsed = JobTemplateSchema.safeParse({ ...current, name: current.name.trim() })
  if (!parsed.success) {
    error.value =
      parsed.error.issues[0]?.path[0] === 'name'
        ? t(
            'El nombre es la palabra tras @local: minúsculas, números y guiones, hasta 24 caracteres.'
          )
        : t('Revisa los datos de la plantilla.')
    return
  }
  const template = parsed.data
  if (list.some((tpl) => tpl.id !== template.id && tpl.name === template.name)) {
    error.value = t('Ya hay una plantilla llamada «{name}».', { name: template.name })
    return
  }
  const next = isNew.value
    ? [...list, template]
    : list.map((tpl) => (tpl.id === template.id ? template : tpl))
  busy.value = true
  const ok = await delineante.saveTemplates(props.projectId, next)
  busy.value = false
  if (ok) cancel()
}

/** El diálogo se cierra antes de avisar de la confirmación: el elegido se guarda aparte. */
const toDelete = ref<JobTemplate | null>(null)
const deleteOpen = ref(false)
function askDelete(item: JobTemplate): void {
  toDelete.value = item
  deleteOpen.value = true
}
async function confirmDelete(): Promise<void> {
  const template = toDelete.value
  const list = templates.value
  toDelete.value = null
  if (!template || !list) return
  if (draft.value?.id === template.id) cancel()
  await delineante.saveTemplates(
    props.projectId,
    list.filter((tpl) => tpl.id !== template.id)
  )
}

const restoreOpen = ref(false)
async function restore(): Promise<void> {
  cancel()
  busy.value = true
  for (const builtin of ['tests', 'crud', 'docs'] as const)
    await delineante.restoreTemplate(props.projectId, builtin)
  busy.value = false
}

const section =
  'spot spot-dots relative isolate divide-y divide-border rounded-item border border-border bg-surface px-4'
const input =
  'h-8 w-full min-w-0 rounded-item border border-border bg-bg px-2 text-sm outline-none placeholder:text-muted focus-visible:border-accent'
const iconButton =
  'inline-flex size-8 shrink-0 items-center justify-center rounded-item text-muted transition-colors duration-150 hover:bg-surface-hover hover:text-text disabled:opacity-50'
const button =
  'inline-flex h-8 items-center gap-1.5 rounded-item border border-border px-3 text-sm transition-colors duration-150 hover:bg-surface-hover disabled:opacity-50'
</script>

<template>
  <section aria-labelledby="proyecto-plantillas">
    <div class="mb-1 flex flex-wrap items-center gap-2">
      <h2 id="proyecto-plantillas" class="flex-1 font-serif text-lg">
        {{ t('Plantillas del Delineante') }}
      </h2>
      <button type="button" :class="button" :disabled="busy" @click="restoreOpen = true">
        <RotateCcw :size="14" :stroke-width="1.75" aria-hidden="true" />
        {{ t('Restaurar plantillas de serie') }}
      </button>
      <button
        type="button"
        class="btn-primary inline-flex h-8 items-center gap-1 rounded-item bg-accent px-3 text-sm text-on-accent transition-colors duration-150 hover:bg-accent-hover disabled:opacity-50"
        :disabled="busy || (templates?.length ?? 0) >= 30"
        @click="create"
      >
        <Plus :size="14" :stroke-width="2" aria-hidden="true" /> {{ t('Nueva plantilla') }}
      </button>
    </div>
    <p class="mb-2 text-xs text-muted">
      {{
        t(
          'Tipos de encargo del proyecto: escribe @local y su nombre en el chat (p. ej. @local tests …) para usar sus instrucciones.'
        )
      }}
    </p>

    <div v-if="!templates" class="h-24 animate-pulse rounded-item bg-surface-hover" />
    <div v-else :class="section">
      <p v-if="templates.length === 0 && !(draft && isNew)" class="py-3 text-sm text-muted">
        {{ t('Sin plantillas. Los encargos usarán solo las instrucciones del Delineante.') }}
      </p>
      <template v-for="tpl in [...templates, ...(draft && isNew ? [draft] : [])]" :key="tpl.id">
        <form
          v-if="draft && draft.id === tpl.id"
          class="flex flex-col gap-3 py-3"
          @submit.prevent="save"
        >
          <div class="grid grid-cols-[10rem_1fr] gap-2">
            <label class="flex flex-col gap-1 text-sm">
              {{ t('Nombre') }}
              <span class="flex items-center gap-1">
                <span class="font-mono text-[13px] text-muted">@local</span>
                <input
                  v-model="draft.name"
                  type="text"
                  spellcheck="false"
                  maxlength="24"
                  placeholder="tests"
                  :class="[input, 'font-mono text-[13px]']"
                />
              </span>
            </label>
            <label class="flex flex-col gap-1 text-sm">
              {{ t('Descripción') }}
              <input
                v-model="draft.description"
                type="text"
                maxlength="200"
                :placeholder="t('Se ve en el menú de @local')"
                :class="input"
              />
            </label>
          </div>
          <label class="flex flex-col gap-1 text-sm">
            {{ t('Instrucciones') }}
            <textarea
              v-model="draft.instructions"
              rows="6"
              maxlength="8000"
              spellcheck="false"
              class="w-full resize-y rounded-item border border-border bg-bg px-2 py-1.5 font-mono text-[13px] outline-none focus-visible:border-accent"
            />
          </label>
          <div class="flex flex-col gap-1.5">
            <div class="flex items-center gap-3">
              <span class="flex-1 text-sm">{{ t('Las carpetas del Delineante') }}</span>
              <SettingSwitch
                :model-value="draft.allowedDirs === null"
                :label="t('Las carpetas del Delineante')"
                @update:model-value="setOwnDirs(!$event)"
              />
            </div>
            <p v-if="draft.allowedDirs === null" class="text-xs text-muted">
              {{
                agentDirs.length > 0
                  ? t('Puede escribir en {dirs}.', { dirs: agentDirs.join(', ') })
                  : t('El Delineante no tiene carpetas permitidas.')
              }}
            </p>
            <DirListInput
              v-else
              v-model="draft.allowedDirs"
              :label="t('Carpetas de la plantilla')"
            />
          </div>
          <div class="flex items-center gap-3">
            <span class="flex-1 text-sm">
              {{ t('Pasar las comprobaciones al terminar') }}
              <span class="block text-xs text-muted">
                {{ t('Si fallan, el Delineante lo reintenta con los errores nuevos.') }}
              </span>
            </span>
            <SettingSwitch
              v-model="draft.runChecks"
              :label="t('Pasar las comprobaciones al terminar')"
            />
          </div>
          <p v-if="error" class="text-sm text-danger" role="alert">{{ error }}</p>
          <div class="flex justify-end gap-2">
            <button
              type="button"
              class="h-8 rounded-item px-3 text-sm transition-colors duration-150 hover:bg-surface-hover"
              @click="cancel"
            >
              {{ t('Cancelar') }}
            </button>
            <button
              type="submit"
              class="btn-primary h-8 rounded-item bg-accent px-3 text-sm text-on-accent transition-colors duration-150 hover:bg-accent-hover disabled:opacity-50"
              :disabled="busy"
            >
              {{ t('Guardar') }}
            </button>
          </div>
        </form>
        <div v-else class="flex min-w-0 items-center gap-2 py-3">
          <div class="min-w-0 flex-1">
            <p class="flex items-center gap-1.5 text-sm">
              <code class="font-mono text-[13px]">@local {{ tpl.name }}</code>
              <ListChecks
                v-if="tpl.runChecks"
                :size="14"
                :stroke-width="1.75"
                class="shrink-0 text-muted"
                :aria-label="t('Con comprobaciones')"
              />
            </p>
            <p class="truncate text-xs text-muted" :title="tpl.description">
              {{ tpl.description || t('Sin descripción') }} ·
              {{
                tpl.allowedDirs === null
                  ? t('carpetas del Delineante')
                  : tpl.allowedDirs.join(', ') || t('sin carpetas')
              }}
            </p>
          </div>
          <button
            type="button"
            :class="iconButton"
            :title="t('Editar')"
            :aria-label="t('Editar {name}', { name: tpl.name })"
            :disabled="busy"
            @click="edit(tpl)"
          >
            <Pencil :size="16" :stroke-width="1.75" aria-hidden="true" />
          </button>
          <button
            type="button"
            :class="iconButton"
            :title="t('Eliminar')"
            :aria-label="t('Eliminar {name}', { name: tpl.name })"
            :disabled="busy"
            @click="askDelete(tpl)"
          >
            <Trash2 :size="16" :stroke-width="1.75" aria-hidden="true" />
          </button>
        </div>
      </template>
    </div>

    <ConfirmDialog
      v-model:open="deleteOpen"
      :title="t('¿Eliminar la plantilla «{name}»?', { name: toDelete?.name ?? '' })"
      :description="
        toDelete?.builtin
          ? t('Es de serie: puedes recuperarla con «Restaurar plantillas de serie».')
          : t('No se puede deshacer.')
      "
      :confirm-label="t('Eliminar')"
      danger
      @confirm="confirmDelete"
    />
    <ConfirmDialog
      v-model:open="restoreOpen"
      :title="t('¿Restaurar las plantillas de serie?')"
      :description="
        t(
          'tests, crud y docs vuelven a su texto original y se añaden si faltan. Tus otras plantillas no cambian.'
        )
      "
      :confirm-label="t('Restaurar')"
      @confirm="restore"
    />
  </section>
</template>

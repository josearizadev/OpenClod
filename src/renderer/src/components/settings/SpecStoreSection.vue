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
import { ExternalLink, FolderOpen, RotateCcw, Trash2, TriangleAlert } from 'lucide-vue-next'
import { computed, onMounted, ref } from 'vue'
import type { OrphanStore, SpecPlace, SpecStoreInfo } from '../../../../shared/spec'
import { formatBytes } from '../../lib/files'
import { useUiStore } from '../../stores/ui'
import ConfirmDialog from '../ui/ConfirmDialog.vue'
import SettingRow from './SettingRow.vue'

/**
 * Ajustes del modo SDD: dónde se guardan las specs nuevas, la carpeta del almacén de OpenClod y
 * las specs de proyectos quitados (para liberar espacio).
 */
const ui = useUiStore()

const location = ref<SpecPlace>('app')
const info = ref<SpecStoreInfo | null>(null)
const orphans = ref<OrphanStore[] | null>(null)
const error = ref<string | null>(null)
const busy = ref(false)

async function load(): Promise<void> {
  const [settings, store] = await Promise.all([
    window.api.settings.get(),
    window.api.specStore.info()
  ])
  if (settings.ok) location.value = settings.data.specs.location
  if (store.ok) info.value = store.data
  await loadOrphans()
}

async function loadOrphans(): Promise<void> {
  const result = await window.api.specStore.orphans()
  orphans.value = result.ok ? result.data : []
}

onMounted(load)

async function setLocation(next: SpecPlace): Promise<void> {
  const before = location.value
  location.value = next
  const result = await window.api.settings.set({ specs: { location: next } })
  if (!result.ok) {
    location.value = before
    ui.toast(t('No se pudo guardar: {error}', { error: result.error.message }), { tone: 'danger' })
  }
}

// --- Cambiar la carpeta ---------------------------------------------------------------

/** Carpeta elegida a la espera de decidir si se mueven las specs (`null` = la de por defecto). */
const pending = ref<{ root: string | null } | null>(null)
const askOpen = computed({
  get: () => pending.value !== null,
  set: (value: boolean) => {
    if (!value) pending.value = null
  }
})

async function choose(root: string | null): Promise<void> {
  error.value = null
  const has = await window.api.specStore.hasSpecs()
  if (has.ok && has.data) pending.value = { root }
  else await apply(root, false)
}

async function pick(): Promise<void> {
  const picked = await window.api.system.pickFolder('specsRoot')
  if (picked.ok && picked.data) await choose(picked.data)
}

async function apply(root: string | null, move: boolean): Promise<void> {
  pending.value = null
  busy.value = true
  const result = await window.api.specStore.setRoot(root, move)
  busy.value = false
  if (!result.ok) {
    error.value = result.error.message
    return
  }
  const skipped = result.data.skipped
  if (skipped.length > 0) {
    ui.toast(
      t('No se movieron {n} carpetas porque ya existían en el destino: {names}', {
        n: skipped.length,
        names: skipped.join(', ')
      }),
      { tone: 'danger' }
    )
  }
  await load()
}

async function openRoot(): Promise<void> {
  const result = await window.api.specStore.open()
  if (!result.ok) ui.toast(result.error.message, { tone: 'danger' })
}

// --- Proyectos quitados -----------------------------------------------------------------

const toTrash = ref<string[] | null>(null)
const trashOpen = computed({
  get: () => toTrash.value !== null,
  set: (value: boolean) => {
    if (!value) toTrash.value = null
  }
})
const totalBytes = computed(() => (orphans.value ?? []).reduce((sum, o) => sum + o.bytes, 0))
const trashTitle = computed(() => {
  const names = toTrash.value ?? []
  if (names.length === 1) {
    const orphan = orphans.value?.find((o) => o.name === names[0])
    return t('¿Liberar las specs de «{name}»?', { name: orphan?.projectName ?? names[0] ?? '' })
  }
  return t('¿Liberar las specs de {n} proyectos quitados?', { n: names.length })
})

async function trash(): Promise<void> {
  const names = toTrash.value
  toTrash.value = null
  if (!names) return
  const result = await window.api.specStore.trash(names)
  if (!result.ok) ui.toast(result.error.message, { tone: 'danger' })
  else ui.toast(t('Specs movidas a la papelera'))
  await loadOrphans()
}

const sectionTitle = 'mb-1 font-serif text-lg'
const section =
  'spot spot-dots relative isolate divide-y divide-border rounded-item border border-border bg-surface px-4'
const button =
  'inline-flex h-8 items-center gap-1.5 rounded-item border border-border px-3 text-sm hover:bg-surface-hover disabled:opacity-60'
const ghost =
  'inline-flex h-8 items-center gap-1.5 rounded-item px-2 text-sm hover:bg-surface-hover disabled:opacity-60'
</script>

<template>
  <section aria-labelledby="ajustes-specs">
    <h2 id="ajustes-specs" :class="sectionTitle">{{ t('Specs (modo SDD)') }}</h2>
    <div :class="section">
      <SettingRow
        :label="t('Dónde guardar las specs')"
        :description="
          location === 'app'
            ? t('Fuera de los proyectos: no dependen de la rama ni de git.')
            : t('En la carpeta de specs de cada proyecto (se versionan con él).')
        "
        for="specs-location"
      >
        <select
          id="specs-location"
          :value="location"
          class="h-8 rounded-item border border-border bg-surface px-2 text-sm"
          @change="setLocation(($event.target as HTMLSelectElement).value as SpecPlace)"
        >
          <option value="app">{{ t('En OpenClod') }}</option>
          <option value="project">{{ t('En el proyecto') }}</option>
        </select>
      </SettingRow>

      <SettingRow
        :label="t('Carpeta de specs de OpenClod')"
        :description="
          info?.isDefault
            ? t('La predeterminada, junto a los datos de OpenClod.')
            : t('Elegida por ti.')
        "
      >
        <template #extra>
          <p class="mt-1 truncate font-mono text-xs" :title="info?.root">{{ info?.root }}</p>
          <p
            v-if="info && !info.available && !info.isDefault"
            class="mt-1 flex items-center gap-1 text-xs text-warning"
            role="alert"
          >
            <TriangleAlert :size="12" :stroke-width="1.75" aria-hidden="true" />
            {{ t('No está disponible: las specs guardadas ahí no se pueden leer.') }}
          </p>
          <p v-if="error" class="mt-1 text-xs text-danger" role="alert">{{ error }}</p>
        </template>
        <button
          v-if="info && !info.isDefault"
          type="button"
          :class="ghost"
          :disabled="busy"
          :title="t('Volver a la predeterminada')"
          @click="choose(null)"
        >
          <RotateCcw :size="16" :stroke-width="1.75" aria-hidden="true" />
          {{ t('Predeterminada') }}
        </button>
        <button
          v-if="info?.available"
          type="button"
          :class="ghost"
          :title="t('Abrir carpeta')"
          :aria-label="t('Abrir carpeta')"
          @click="openRoot"
        >
          <ExternalLink :size="16" :stroke-width="1.75" aria-hidden="true" />
        </button>
        <button type="button" :class="button" :disabled="busy" @click="pick">
          <FolderOpen :size="16" :stroke-width="1.75" aria-hidden="true" />
          {{ t('Elegir otra…') }}
        </button>
      </SettingRow>

      <div class="py-3">
        <div class="flex items-center gap-4">
          <div class="min-w-0 flex-1">
            <p class="text-sm">{{ t('Specs de proyectos quitados') }}</p>
            <p class="text-xs text-muted">
              {{
                orphans && orphans.length > 0
                  ? t('Se conservan por si vuelves a importar el proyecto. Ocupan {size}.', {
                      size: formatBytes(totalBytes)
                    })
                  : t('No hay specs de proyectos que ya no estén en OpenClod.')
              }}
            </p>
          </div>
          <button
            v-if="orphans && orphans.length > 1"
            type="button"
            :class="button"
            @click="toTrash = orphans.map((o) => o.name)"
          >
            <Trash2 :size="16" :stroke-width="1.75" aria-hidden="true" />
            {{ t('Liberar todo') }}
          </button>
        </div>
        <ul v-if="orphans && orphans.length > 0" class="mt-2 flex flex-col gap-1">
          <li
            v-for="orphan in orphans"
            :key="orphan.name"
            class="flex items-center gap-3 rounded-item px-2 py-1.5 hover:bg-surface-hover"
          >
            <div class="min-w-0 flex-1">
              <p class="truncate text-sm">{{ orphan.projectName }}</p>
              <p class="truncate font-mono text-xs text-muted" :title="orphan.projectPath">
                {{ orphan.projectPath }}
              </p>
            </div>
            <span class="shrink-0 text-xs text-muted tabular-nums">
              {{
                orphan.specs === 1
                  ? t('1 spec · {size}', { size: formatBytes(orphan.bytes) })
                  : t('{n} specs · {size}', { n: orphan.specs, size: formatBytes(orphan.bytes) })
              }}
            </span>
            <button type="button" :class="ghost" @click="toTrash = [orphan.name]">
              {{ t('Liberar espacio') }}
            </button>
          </li>
        </ul>
      </div>
    </div>

    <ConfirmDialog
      v-model:open="trashOpen"
      :title="trashTitle"
      :description="t('Se moverán a la papelera del sistema; desde ahí aún puedes recuperarlas.')"
      :confirm-label="t('Mover a la papelera')"
      danger
      @confirm="trash"
    />

    <DialogRoot v-model:open="askOpen">
      <DialogPortal>
        <DialogOverlay class="fixed inset-0 z-40 bg-overlay" />
        <DialogContent
          class="fixed top-1/2 left-1/2 z-50 w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-dialog bg-surface p-5 text-text shadow-float"
        >
          <DialogTitle class="font-serif text-lg">
            {{ t('¿Mover las specs a la carpeta nueva?') }}
          </DialogTitle>
          <DialogDescription class="mt-1 text-sm text-muted">
            {{
              t(
                'La carpeta actual tiene specs. Si las mueves, todo sigue enlazado; si no, se quedan donde están y la carpeta nueva empieza vacía.'
              )
            }}
          </DialogDescription>
          <div class="mt-4 flex justify-end gap-2">
            <DialogClose
              type="button"
              class="h-8 rounded-item px-3 transition-colors duration-150 hover:bg-surface-hover"
            >
              {{ t('Cancelar') }}
            </DialogClose>
            <button
              type="button"
              class="h-8 rounded-item border border-border px-3 transition-colors duration-150 hover:bg-surface-hover"
              @click="apply(pending?.root ?? null, false)"
            >
              {{ t('Empezar vacía') }}
            </button>
            <button
              type="button"
              class="btn-primary h-8 rounded-item bg-accent px-3 text-on-accent transition-colors duration-150 hover:bg-accent-hover"
              @click="apply(pending?.root ?? null, true)"
            >
              {{ t('Mover las specs') }}
            </button>
          </div>
        </DialogContent>
      </DialogPortal>
    </DialogRoot>
  </section>
</template>

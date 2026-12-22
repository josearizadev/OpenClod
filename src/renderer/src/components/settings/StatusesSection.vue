<script setup lang="ts">
import { t } from '../../i18n'
import { Plus } from 'lucide-vue-next'
import { computed, nextTick, ref, watch } from 'vue'
import {
  STATUS_MAX,
  statusNameKey,
  type ProjectStatuses,
  type Status
} from '../../../../shared/statuses'
import { PROJECT_COLORS } from '../../../../shared/types'
import { useFoldersStore } from '../../stores/folders'
import { useProjectsStore } from '../../stores/projects'
import { useSessionsStore } from '../../stores/sessions'
import { useStatusesStore } from '../../stores/statuses'
import ConfirmDialog from '../ui/ConfirmDialog.vue'
import SettingRow from './SettingRow.vue'
import SettingSwitch from './SettingSwitch.vue'
import StatusRow from './StatusRow.vue'

/**
 * Sección «Estados» de los ajustes del proyecto: activarlos (la primera vez crea los de ejemplo),
 * y añadir, renombrar, cambiar icono y color, reordenar y eliminar. Cada cambio guarda la
 * configuración entera. Apagados, la lista se conserva atenuada y sin editar.
 */
const props = defineProps<{ projectId: string }>()

const statuses = useStatusesStore()
const projects = useProjectsStore()
const sessions = useSessionsStore()
const folders = useFoldersStore()

const config = ref<ProjectStatuses | null>(null)
const loadError = ref<string | null>(null)
let ticket = 0

async function load(): Promise<void> {
  const mine = ++ticket
  const result = await window.api.statuses.get(props.projectId)
  if (mine !== ticket) return
  if (result.ok) {
    config.value = result.data
    loadError.value = null
  } else {
    loadError.value = result.error.message
  }
}
watch(
  () => props.projectId,
  () => void load(),
  { immediate: true }
)

const enabled = computed(() => config.value?.enabled === true)
const items = computed<Status[]>(() => config.value?.items ?? [])
const full = computed(() => items.value.length >= STATUS_MAX)

/** Los cambios se guardan de uno en uno, cada uno sobre el resultado del anterior. */
let queue: Promise<unknown> = Promise.resolve()

function mutate(change: (current: ProjectStatuses) => ProjectStatuses | null): Promise<boolean> {
  const run = queue.then(async () => {
    const current = config.value ?? { enabled: false, items: [] }
    const next = change(current)
    if (!next) return false
    ticket++
    const saved = await statuses.save(props.projectId, next)
    if (!saved) {
      await load()
      return false
    }
    config.value = saved
    return true
  })
  queue = run
  return run
}

function setEnabled(on: boolean): void {
  void mutate((c) => ({ ...c, enabled: on }))
}

function update(id: string, patch: Partial<Pick<Status, 'name' | 'color' | 'icon'>>): void {
  void mutate((c) => ({
    ...c,
    items: c.items.map((s) => (s.id === id ? { ...s, ...patch } : s))
  }))
}

function reorder(from: number, to: number): void {
  void mutate((c) => {
    if (from === to || !c.items[from] || to < 0 || to >= c.items.length) return null
    const list = [...c.items]
    const [moved] = list.splice(from, 1)
    if (!moved) return null
    list.splice(to, 0, moved)
    return { ...c, items: list }
  })
}

/** Estado nuevo: primer color sin usar, icono de carpeta y un nombre libre; se enfoca su nombre. */
async function add(): Promise<void> {
  if (full.value || !enabled.value) return
  const id = crypto.randomUUID()
  const ok = await mutate((c) => {
    if (c.items.length >= STATUS_MAX) return null
    const used = new Set(c.items.map((s) => s.color))
    const color = PROJECT_COLORS.find((col) => !used.has(col)) ?? PROJECT_COLORS[0]
    const names = new Set(c.items.map((s) => statusNameKey(s.name)))
    let n = c.items.length + 1
    while (names.has(statusNameKey(t('Estado {n}', { n })))) n++
    const status: Status = { id, name: t('Estado {n}', { n }), color, icon: 'folder' }
    return { ...c, items: [...c.items, status] }
  })
  if (!ok) return
  await nextTick()
  const input = document.getElementById(`estado-${id}`) as HTMLInputElement | null
  input?.focus()
  input?.select()
}

// --- Eliminar ------------------------------------------------------------
const removing = ref<{ status: Status; count: number } | null>(null)
const confirmOpen = computed({
  get: () => removing.value !== null,
  set: (open: boolean) => {
    if (!open) removing.value = null
  }
})

/** Carpetas y sesiones sueltas con ese estado (las de dentro de una carpeta van con ella). */
async function countOf(statusId: string): Promise<number> {
  let folderList = folders.items
  let sessionList = sessions.items
  if (props.projectId !== projects.activeId) {
    const [f, s] = await Promise.all([
      window.api.folders.list(props.projectId),
      window.api.sessions.list(props.projectId)
    ])
    folderList = f.ok ? f.data : []
    sessionList = s.ok ? s.data : []
  }
  return (
    folderList.filter((f) => f.statusId === statusId).length +
    sessionList.filter((s) => !s.folderId && s.statusId === statusId).length
  )
}

async function askRemove(status: Status): Promise<void> {
  const count = await countOf(status.id)
  if (count === 0) remove(status.id)
  else removing.value = { status, count }
}

function remove(id: string): void {
  void mutate((c) => ({ ...c, items: c.items.filter((s) => s.id !== id) })).then((ok) => {
    // Las carpetas y sesiones que lo tenían pasan a «Sin estado».
    if (ok && props.projectId === projects.activeId) void sessions.load()
  })
}

function confirmRemove(): void {
  if (removing.value) remove(removing.value.status.id)
}

const removeDescription = computed(() => {
  const r = removing.value
  if (!r) return ''
  return r.count === 1
    ? t('Hay 1 carpeta o sesión en «{name}». Pasará a «Sin estado».', { name: r.status.name })
    : t('Hay {n} carpetas o sesiones en «{name}». Pasarán a «Sin estado».', {
        n: r.count,
        name: r.status.name
      })
})

// --- Reordenar arrastrando -------------------------------------------------
const dragging = ref<number | null>(null)
const dropAt = ref<{ index: number; after: boolean } | null>(null)

function onDragStart(event: DragEvent, index: number): void {
  dragging.value = index
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', items.value[index]?.name ?? '')
  }
}

function onDragOver(event: DragEvent, index: number): void {
  if (dragging.value === null) return
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
  const box = (event.currentTarget as HTMLElement).getBoundingClientRect()
  dropAt.value = { index, after: event.clientY > box.top + box.height / 2 }
}

function onDrop(event: DragEvent): void {
  event.preventDefault()
  const from = dragging.value
  const target = dropAt.value
  endDrag()
  if (from === null || !target) return
  // Posición final contando sin el que se mueve.
  let to = target.index + (target.after ? 1 : 0)
  if (to > from) to--
  reorder(from, to)
}

function endDrag(): void {
  dragging.value = null
  dropAt.value = null
}

function indicator(index: number): 'before' | 'after' | null {
  const at = dropAt.value
  if (!at || at.index !== index || dragging.value === null) return null
  return at.after ? 'after' : 'before'
}

const sectionTitle = 'mb-1 font-serif text-lg'
const section =
  'spot spot-dots relative isolate divide-y divide-border rounded-item border border-border bg-surface px-4'
</script>

<template>
  <section aria-labelledby="proyecto-estados">
    <h2 id="proyecto-estados" :class="sectionTitle">{{ t('Estados') }}</h2>
    <p class="mb-2 text-xs text-muted">
      {{
        t(
          'Clasifica las carpetas y las sesiones sueltas por estados (p. ej. Desarrollo, Pruebas, Producción). La lista las agrupa por estado y se pasan de uno a otro arrastrando.'
        )
      }}
    </p>
    <p v-if="loadError" class="text-sm text-danger" role="alert">{{ loadError }}</p>
    <div v-else :class="section">
      <SettingRow
        :label="t('Usar estados en este proyecto')"
        for="proyecto-estados-switch"
        :description="
          enabled || items.length === 0
            ? t('Al activarlos por primera vez se crean cuatro de ejemplo que puedes cambiar.')
            : t('Apagados: se conservan los estados y la clasificación de cada elemento.')
        "
      >
        <SettingSwitch
          id="proyecto-estados-switch"
          :model-value="enabled"
          @update:model-value="setEnabled"
        />
      </SettingRow>

      <div
        v-if="items.length > 0"
        class="flex flex-col gap-2 py-2"
        :class="enabled ? '' : 'opacity-50'"
        :aria-disabled="enabled ? undefined : 'true'"
      >
        <ul
          :aria-label="t('Estados')"
          class="flex flex-col"
          @dragover="dragging !== null && $event.preventDefault()"
          @drop="onDrop"
        >
          <StatusRow
            v-for="(status, index) in items"
            :key="status.id"
            :status="status"
            :index="index"
            :total="items.length"
            :other-names="items.filter((s) => s.id !== status.id).map((s) => s.name)"
            :disabled="!enabled"
            :drop-at="indicator(index)"
            :dragging="dragging === index"
            @update="update(status.id, $event)"
            @move="reorder(index, index + $event)"
            @remove="askRemove(status)"
            @dragstart="onDragStart($event, index)"
            @dragend="endDrag"
            @dragover="onDragOver($event, index)"
          />
        </ul>
        <div class="flex flex-wrap items-center gap-x-3 gap-y-1 pb-1">
          <button
            type="button"
            :disabled="!enabled || full"
            class="inline-flex h-8 items-center gap-1.5 rounded-item border border-border px-3 text-sm transition-colors duration-150 hover:bg-surface-hover disabled:pointer-events-none disabled:opacity-60"
            @click="add"
          >
            <Plus :size="14" :stroke-width="2" aria-hidden="true" />
            {{ t('Añadir estado') }}
          </button>
          <p v-if="full" class="text-xs text-muted">
            {{ t('Máximo {n} estados por proyecto.', { n: STATUS_MAX }) }}
          </p>
        </div>
      </div>
    </div>

    <ConfirmDialog
      v-model:open="confirmOpen"
      :title="t('¿Eliminar «{name}»?', { name: removing?.status.name ?? '' })"
      :description="removeDescription"
      :confirm-label="t('Eliminar')"
      danger
      @confirm="confirmRemove"
    />
  </section>
</template>

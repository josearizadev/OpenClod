<script setup lang="ts">
import { t } from '../../i18n'
import {
  ContextMenuContent,
  ContextMenuPortal,
  ContextMenuRoot,
  ContextMenuTrigger,
  DropdownMenuContent,
  DropdownMenuPortal,
  DropdownMenuRoot,
  DropdownMenuTrigger
} from 'reka-ui'
import {
  Archive,
  ChevronRight,
  ClipboardList,
  Ellipsis,
  Folder,
  FolderOpen,
  Star
} from 'lucide-vue-next'
import { computed, inject, nextTick, ref, watch } from 'vue'
import { folderKey, LIST_ORDER } from '../../lib/list-order'
import { useListDrop } from '../../composables/useListDrop'
import { dropZoneClass, FOLDERS_DRAG_TYPE, listDrag } from '../../lib/session-drag'
import type { FolderGroup } from '../../lib/sessions-groups'
import type { SessionListItem as SessionListItemData } from '../../../../shared/projects'
import { useFoldersStore } from '../../stores/folders'
import { useSelectionStore } from '../../stores/selection'
import { useSessionsStore } from '../../stores/sessions'
import { useSpecStore } from '../../stores/spec'
import { useStatusesStore } from '../../stores/statuses'
import { useRoute, useRouter } from 'vue-router'
import FolderMenu from './FolderMenu.vue'
import TagChips from './TagChips.vue'
import SelectionMenu from './SelectionMenu.vue'
import SessionListItem from './SessionListItem.vue'
import SessionLook from './SessionLook.vue'
import StatusIcon from './StatusIcon.vue'
import Expand from '../ui/Expand.vue'
import MotionList from '../ui/MotionList.vue'

/**
 * Carpeta de la lista: cabecera (chevrón, icono, nombre, nº de sesiones y acciones; debajo, si las
 * tiene, sus etiquetas) y sus sesiones, unidas por una guía vertical. El chevrón siempre pliega; el
 * resto de la cabecera pliega con un clic normal (en una carpeta SDD, abre la vista de su spec) y selecciona con
 * `Ctrl`/`Mayús`. Soltar sesiones encima las mete en ella, salvo si está archivada (`archived`); la
 * cabecera se arrastra a una sección de estado (con las demás carpetas seleccionadas).
 */
const props = defineProps<{
  group: FolderGroup
  now: Date
  archived?: boolean
  /** Con estados activos, el de la carpeta junto al nombre (en «Favoritas»). */
  showStatus?: boolean
}>()

const folders = useFoldersStore()
const sessions = useSessionsStore()
const selection = useSelectionStore()
const spec = useSpecStore()
const statuses = useStatusesStore()
const route = useRoute()
const router = useRouter()
const order = inject(
  LIST_ORDER,
  computed(() => [])
)

const key = computed(() => folderKey(props.group.folder.id))
const status = computed(() =>
  props.showStatus && statuses.enabled ? statuses.byId(props.group.folder.statusId) : undefined
)
const selected = computed(() => folders.isSelected(props.group.folder.id))
/** La selección tiene más elementos que esta carpeta: el menú es el de la selección. */
const selectionMenu = computed(() => selected.value && selection.count > 1)

/** Carpeta SDD: su spec da el progreso y el nombre abre su vista. */
const isSpec = computed(() => Boolean(props.group.folder.spec))
watch(
  () => [props.group.folder.id, props.group.folder.spec?.dir] as const,
  ([id, dir]) => {
    if (dir) spec.ensure(id)
  },
  { immediate: true }
)
const progress = computed(() => (isSpec.value ? spec.progress(props.group.folder.id) : null))
const specOpen = computed(
  () => route.name === 'spec' && route.params['id'] === props.group.folder.id
)

function onHeaderClick(event: MouseEvent): void {
  if (selection.click(key.value, event, order.value)) return
  if (isSpec.value) void router.push({ name: 'spec', params: { id: props.group.folder.id } })
  else folders.toggle(props.group.folder.id)
}

/** Sin esto, `Mayús+clic` seleccionaría el texto de la lista. */
function onHeaderMouseDown(event: MouseEvent): void {
  if (event.shiftKey) event.preventDefault()
}

function onMenuOpen(open: boolean): void {
  if (open) selection.onContextMenu(key.value)
}

// --- Arrastrar la carpeta (a un estado) ---------------------------
/** Las archivadas no se arrastran (no hay estados en «Archivadas»). */
const draggable = computed(() => !props.archived && !props.group.folder.archived)

/** La carpeta o, si está seleccionada, todas las seleccionadas. */
function onDragStart(event: DragEvent): void {
  if (!event.dataTransfer || !draggable.value) return
  const ids = selected.value ? [...folders.selected] : [props.group.folder.id]
  event.dataTransfer.setData(FOLDERS_DRAG_TYPE, JSON.stringify(ids))
  event.dataTransfer.effectAllowed = 'move'
  listDrag.value = {
    sessions: false,
    folders: true,
    inFolder: false,
    favorite: folders.items.some((f) => ids.includes(f.id) && f.favorite)
  }
}

function onDragEnd(): void {
  listDrag.value = null
}

// --- Soltar sesiones (las carpetas no se anidan) -------------------
const drop = useListDrop(
  () => (props.archived ? [] : ['sessions']),
  ({ sessionIds }) => void moveInto(sessionIds)
)
const over = drop.over
/** Destino posible mientras se arrastran sesiones. */
const dropTarget = computed(() => !props.archived && listDrag.value?.sessions === true)

/** Las mete en la carpeta; las favoritas dejan de serlo (si no, seguirían en «Favoritas»). */
async function moveInto(ids: string[]): Promise<void> {
  const itemOf = (id: string): SessionListItemData | undefined =>
    sessions.items.find((i) => i.sessionId === id)
  const favorites = ids.filter((id) => itemOf(id)?.favorite)
  const outside = ids.filter((id) => itemOf(id)?.folderId !== props.group.folder.id)
  if (favorites.length > 0) await sessions.setFavoriteMany(favorites, false)
  if (outside.length > 0) await sessions.setFolderMany(outside, props.group.folder.id)
}

// Búsqueda: «enseñar» la carpeta la deja a la vista.
const root = ref<HTMLElement | null>(null)
watch(
  () => folders.revealId,
  async (id) => {
    if (id !== props.group.folder.id) return
    await nextTick()
    root.value?.scrollIntoView({ block: 'nearest' })
    root.value?.querySelector<HTMLElement>('[data-folder-header]')?.focus()
    folders.revealId = null
  },
  { immediate: true }
)

const menuContent = 'z-30 min-w-56 rounded-menu bg-surface p-1 text-text shadow-float'
</script>

<template>
  <div
    ref="root"
    class="mt-0.5 rounded-item border transition-colors duration-150"
    :class="dropZoneClass(over, dropTarget)"
    v-on="drop.handlers"
  >
    <ContextMenuRoot @update:open="onMenuOpen">
      <ContextMenuTrigger as-child>
        <div
          class="group relative flex items-start rounded-item transition-colors duration-150"
          :class="[
            selected ? 'bg-selected' : specOpen ? 'bg-surface-hover' : 'hover:bg-surface-hover',
            group.folder.archived ? 'opacity-60' : ''
          ]"
          :draggable="draggable || undefined"
          @dragstart="onDragStart"
          @dragend="onDragEnd"
        >
          <button
            type="button"
            class="no-drag mt-1 inline-flex size-6 shrink-0 items-center justify-center rounded-[6px] text-muted transition-colors duration-150 hover:text-text"
            :aria-expanded="!group.folder.collapsed"
            :aria-label="
              group.folder.collapsed
                ? t('Desplegar «{name}»', { name: group.folder.name })
                : t('Plegar «{name}»', { name: group.folder.name })
            "
            @click="folders.toggle(group.folder.id)"
          >
            <ChevronRight
              :size="14"
              :stroke-width="1.75"
              class="transition-transform duration-150"
              :class="group.folder.collapsed ? '' : 'rotate-90'"
            />
          </button>
          <button
            type="button"
            data-folder-header
            class="no-drag flex min-w-0 flex-1 flex-col rounded-item text-left"
            :aria-selected="selected || undefined"
            :aria-current="specOpen ? 'page' : undefined"
            :title="group.folder.name"
            @mousedown="onHeaderMouseDown"
            @click="onHeaderClick"
          >
            <span class="flex h-8 min-w-0 items-center gap-1.5 pr-8">
              <SessionLook
                v-if="group.folder.icon || group.folder.color"
                :icon="group.folder.icon"
                :color="group.folder.color"
                :size="16"
              />
              <ClipboardList
                v-else-if="isSpec"
                :size="16"
                :stroke-width="1.75"
                class="shrink-0 text-muted"
                :aria-label="t('Carpeta SDD')"
              />
              <component
                :is="group.folder.collapsed ? Folder : FolderOpen"
                v-else
                :size="16"
                :stroke-width="1.75"
                class="shrink-0 text-muted"
                aria-hidden="true"
              />
              <Star
                v-if="group.folder.favorite"
                :size="12"
                :stroke-width="1.75"
                class="shrink-0 fill-current text-accent-text"
                :aria-label="t('Favorita')"
              />
              <span class="min-w-0 truncate font-medium">{{ group.folder.name }}</span>
              <StatusIcon v-if="status !== undefined" :status="status" :size="12" label />
              <span
                v-if="progress"
                class="shrink-0 rounded-full bg-surface-hover px-1.5 text-xs text-muted tabular-nums"
                :title="t('{done} de {total} tareas hechas', progress)"
                >{{ progress.done }}/{{ progress.total }}</span
              >
              <Archive
                v-if="group.folder.archived"
                :size="12"
                :stroke-width="1.75"
                class="shrink-0 text-muted"
                :aria-label="t('Archivada')"
              />
              <span
                class="ml-auto shrink-0 pl-0.5 text-xs text-muted tabular-nums"
                :aria-label="t('{n} sesiones', { n: group.items.length })"
                >{{ group.items.length }}</span
              >
            </span>
            <!-- Alineadas con el nombre: el icono (16 px) más el hueco (6 px). -->
            <span v-if="group.folder.tags?.length" class="flex min-w-0 pr-2 pb-1 pl-[22px]">
              <TagChips :tags="group.folder.tags" fill />
            </span>
          </button>
          <DropdownMenuRoot @update:open="onMenuOpen">
            <DropdownMenuTrigger
              :aria-label="t('Acciones de la carpeta «{name}»', { name: group.folder.name })"
              class="no-drag absolute top-1 right-1 inline-flex size-6 items-center justify-center rounded-[6px] text-muted opacity-0 transition-opacity duration-150 group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-surface-hover hover:text-text focus-visible:opacity-100 data-[state=open]:opacity-100"
            >
              <Ellipsis :size="16" :stroke-width="1.75" />
            </DropdownMenuTrigger>
            <DropdownMenuPortal>
              <DropdownMenuContent
                align="start"
                side="right"
                :side-offset="4"
                :collision-padding="8"
                :class="menuContent"
              >
                <SelectionMenu v-if="selectionMenu" kind="dropdown" />
                <FolderMenu v-else kind="dropdown" :folder="group.folder" />
              </DropdownMenuContent>
            </DropdownMenuPortal>
          </DropdownMenuRoot>
        </div>
      </ContextMenuTrigger>
      <ContextMenuPortal>
        <ContextMenuContent :collision-padding="8" :class="menuContent">
          <SelectionMenu v-if="selectionMenu" kind="context" />
          <FolderMenu v-else kind="context" :folder="group.folder" />
        </ContextMenuContent>
      </ContextMenuPortal>
    </ContextMenuRoot>

    <Expand>
      <ul
        v-if="!group.folder.collapsed"
        class="mt-0.5 mb-1 ml-[11px] flex flex-col gap-0.5 border-l border-border pl-2"
      >
        <MotionList>
          <li v-for="item in group.items" :key="item.sessionId">
            <SessionListItem :item="item" :now="now" />
          </li>
          <li v-if="group.items.length === 0" key="empty" class="px-2 py-1 text-xs text-muted">
            {{
              archived ? t('Sin sesiones') : t('Arrastra sesiones aquí o usa «Mover a carpeta».')
            }}
          </li>
        </MotionList>
      </ul>
    </Expand>
  </div>
</template>

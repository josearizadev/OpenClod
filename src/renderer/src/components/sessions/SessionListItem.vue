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
import { Archive, Ellipsis, Link2, Star } from 'lucide-vue-next'
import { computed, inject } from 'vue'
import type { SessionListItem } from '../../../../shared/projects'
import { isLive } from '../../lib/live'
import { relativeTime } from '../../lib/dates'
import { LIST_ORDER, sessionKey } from '../../lib/list-order'
import { listDrag, SESSIONS_DRAG_TYPE } from '../../lib/session-drag'
import { useChatStore } from '../../stores/chat'
import { useFoldersStore } from '../../stores/folders'
import { useSelectionStore } from '../../stores/selection'
import { useSessionsStore } from '../../stores/sessions'
import { useStatusesStore } from '../../stores/statuses'
import { useTabsStore } from '../../stores/tabs'
import SelectionMenu from './SelectionMenu.vue'
import SessionLook from './SessionLook.vue'
import SessionMenu from './SessionMenu.vue'
import StatusIcon from './StatusIcon.vue'
import TagChips from './TagChips.vue'

/**
 * Fila de la lista: título y, debajo, la fecha relativa. Estrella si es favorita, atenuada si está
 * archivada. Clic: abrir; `Ctrl`+clic: añadir o quitar de la selección; `Mayús`+clic: rango. Las
 * acciones, con el clic derecho o el botón ⋯: sobre toda la selección si la fila está en ella.
 */
const props = defineProps<{
  item: SessionListItem
  now: Date
  /** Con estados activos, el suyo (o el de su carpeta) junto al título (en «Favoritas»). */
  showStatus?: boolean
}>()

const sessions = useSessionsStore()
const selection = useSelectionStore()
const chat = useChatStore()
const order = inject(
  LIST_ORDER,
  computed(() => [])
)

const key = computed(() => sessionKey(props.item.sessionId))

const folders = useFoldersStore()
const statuses = useStatusesStore()
/** En una carpeta, la sesión va con el estado de la carpeta. */
const status = computed(() => {
  if (!props.showStatus || !statuses.enabled) return undefined
  const folder = props.item.folderId ? folders.byId(props.item.folderId) : null
  return statuses.byId(folder ? folder.statusId : props.item.statusId)
})

/** Sesión de chat activa: trabajando, esperando permiso o en reposo. */
const chatStatus = computed(() => {
  const status = chat.statusOf(props.item.sessionId)
  if (!status || status === 'closed') return null
  if (status === 'waiting') return { label: t('Esperando permiso'), dot: 'bg-warning' }
  if (status === 'working' || status === 'starting')
    return { label: t('Trabajando'), dot: 'bg-accent motion-safe:animate-pulse' }
  return { label: t('Activa, en reposo'), dot: 'border border-muted' }
})
const when = computed(() => relativeTime(props.item.updatedAt, props.now))
/** Escrita hace < 2 min fuera de la app: el chat activo ya tiene su punto. */
const live = computed(() => !chatStatus.value && isLive(props.item.lastWriteAt, sessions.clock))
const chainTitle = computed(() =>
  t('Conversación continuada ({n} sesiones)', { n: props.item.chainLength })
)

const selected = computed(() => sessions.isSelected(props.item.sessionId))
/** La selección incluye carpetas: el menú es el de la selección mixta. */
const mixedMenu = computed(() => selected.value && selection.hasFolders)

/** En captura: va antes que la navegación de `RouterLink`, que respeta `defaultPrevented`. */
function onClickCapture(event: MouseEvent): void {
  if (selection.click(key.value, event, order.value)) event.preventDefault()
}

function onMouseDown(event: MouseEvent): void {
  // Mayús: sin selección de texto; botón central: sin el desplazamiento automático.
  if (event.shiftKey || event.button === 1) event.preventDefault()
}

/** Clic central: en una pestaña nueva (y nunca en otra ventana). */
const tabs = useTabsStore()
function onAuxClick(event: MouseEvent): void {
  if (event.button !== 1) return
  event.preventDefault()
  tabs.openInNewTab(props.item.sessionId)
}

/** Arrastrar a una carpeta o a un estado: las sesiones seleccionadas si la fila está entre ellas. */
function onDragStart(event: DragEvent): void {
  if (!event.dataTransfer) return
  const ids = selected.value ? [...sessions.selected] : [props.item.sessionId]
  event.dataTransfer.setData(SESSIONS_DRAG_TYPE, JSON.stringify(ids))
  event.dataTransfer.effectAllowed = 'move'
  const items = ids.map((id) => sessions.items.find((i) => i.sessionId === id))
  listDrag.value = {
    sessions: true,
    folders: false,
    inFolder: items.some((i) => i?.folderId),
    favorite: items.some((i) => i?.favorite)
  }
}

function onDragEnd(): void {
  listDrag.value = null
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'F2') return
  event.preventDefault()
  sessions.startRename(props.item.sessionId, props.item.title)
}

function onMenuOpen(open: boolean): void {
  if (open) selection.onContextMenu(key.value)
}

const menuContent = 'z-30 min-w-56 rounded-menu bg-surface p-1 text-text shadow-float'
</script>

<template>
  <ContextMenuRoot @update:open="onMenuOpen">
    <ContextMenuTrigger as-child>
      <div class="group relative" :class="item.hidden ? 'opacity-60' : ''">
        <RouterLink
          :to="{ name: 'session', params: { id: item.sessionId } }"
          class="nav-item no-drag @container flex flex-col gap-0.5 rounded-item py-1.5 pr-8 pl-2 transition-colors duration-150 focus-visible:outline-offset-[-2px]"
          :class="
            selected ? 'bg-selected' : 'hover:bg-surface-hover aria-[current=page]:bg-surface-hover'
          "
          :aria-selected="selected || undefined"
          draggable="true"
          @dragstart="onDragStart"
          @dragend="onDragEnd"
          @mousedown="onMouseDown"
          @auxclick="onAuxClick"
          @click.capture="onClickCapture"
          @keydown="onKeydown"
        >
          <span class="flex min-w-0 items-center gap-1.5">
            <Star
              v-if="item.favorite"
              :size="12"
              :stroke-width="1.75"
              class="shrink-0 fill-current text-accent-text"
              :aria-label="t('Favorita')"
            />
            <SessionLook :icon="item.icon" :color="item.color" />
            <span
              v-if="chatStatus"
              class="size-2 shrink-0 rounded-full"
              :class="chatStatus.dot"
              role="img"
              :title="chatStatus.label"
              :aria-label="chatStatus.label"
            />
            <span
              v-else-if="live"
              class="live-dot"
              role="img"
              :title="t('En vivo: se está escribiendo fuera de la app')"
              :aria-label="t('En vivo: se está escribiendo fuera de la app')"
            />
            <span class="truncate">{{ item.title }}</span>
            <StatusIcon v-if="status !== undefined" :status="status" :size="12" label />
            <span
              v-if="item.chainLength > 1"
              class="shrink-0 text-muted"
              role="img"
              :title="chainTitle"
              :aria-label="chainTitle"
            >
              <Link2 :size="14" :stroke-width="1.75" aria-hidden="true" />
            </span>
            <Archive
              v-if="item.hidden"
              :size="12"
              :stroke-width="1.75"
              class="shrink-0 text-muted"
              :aria-label="t('Archivada')"
            />
          </span>
          <span
            v-if="when || item.tags"
            class="flex min-w-0 items-center gap-1.5 text-xs text-muted"
          >
            <span v-if="when" class="shrink-0 truncate">{{ when }}</span>
            <TagChips v-if="item.tags" :tags="item.tags" compact />
          </span>
        </RouterLink>

        <DropdownMenuRoot @update:open="onMenuOpen">
          <DropdownMenuTrigger
            :aria-label="t('Acciones de «{title}»', { title: item.title })"
            class="no-drag absolute top-1.5 right-1 inline-flex size-6 items-center justify-center rounded-[6px] text-muted opacity-0 transition-opacity duration-150 group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-surface-hover hover:text-text focus-visible:opacity-100 data-[state=open]:opacity-100"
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
              <SelectionMenu v-if="mixedMenu" kind="dropdown" />
              <SessionMenu
                v-else
                kind="dropdown"
                in-list
                :session-id="item.sessionId"
                :title="item.title"
                :favorite="item.favorite"
                :hidden="item.hidden"
                :folder-id="item.folderId"
                :tags="item.tags"
              />
            </DropdownMenuContent>
          </DropdownMenuPortal>
        </DropdownMenuRoot>
      </div>
    </ContextMenuTrigger>
    <ContextMenuPortal>
      <ContextMenuContent :collision-padding="8" :class="menuContent">
        <SelectionMenu v-if="mixedMenu" kind="context" />
        <SessionMenu
          v-else
          kind="context"
          in-list
          :session-id="item.sessionId"
          :title="item.title"
          :favorite="item.favorite"
          :hidden="item.hidden"
          :folder-id="item.folderId"
          :tags="item.tags"
        />
      </ContextMenuContent>
    </ContextMenuPortal>
  </ContextMenuRoot>
</template>

<script setup lang="ts">
import { t } from '../../i18n'
import {
  ContextMenuItem,
  ContextMenuPortal,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger
} from 'reka-ui'
import { Check, ChevronRight, Milestone } from 'lucide-vue-next'
import { computed } from 'vue'
import { useFoldersStore } from '../../stores/folders'
import { useSessionsStore } from '../../stores/sessions'
import { useStatusesStore } from '../../stores/statuses'
import StatusIcon from './StatusIcon.vue'

/**
 * «Estado ▸»: los estados del proyecto y «Sin estado», con una marca en el que comparten todos.
 * Solo se clasifican las carpetas activas y las sesiones sueltas (las de una carpeta van con
 * ella); si no queda ninguna, el submenú sale deshabilitado con «Va con su carpeta». Solo se pinta
 * con los estados activos. No cambia favoritas ni saca de carpetas.
 */
const props = defineProps<{
  kind: 'dropdown' | 'context'
  folderIds?: readonly string[]
  sessionIds?: readonly string[]
}>()

const statuses = useStatusesStore()
const folders = useFoldersStore()
const sessions = useSessionsStore()

const targetFolders = computed(() =>
  (props.folderIds ?? []).flatMap((id) => {
    const folder = folders.byId(id)
    return folder && !folder.archived ? [folder] : []
  })
)
const targetSessions = computed(() =>
  (props.sessionIds ?? []).flatMap((id) => {
    const item = sessions.items.find((i) => i.sessionId === id)
    return item && !item.folderId ? [item] : []
  })
)
const empty = computed(() => targetFolders.value.length + targetSessions.value.length === 0)

/** Estado común (`null` = todos sin estado); `undefined` si difieren. Uno borrado cuenta como ninguno. */
const current = computed<string | null | undefined>(() => {
  const ids = [...targetFolders.value, ...targetSessions.value].map(
    (x) => statuses.byId(x.statusId)?.id ?? null
  )
  return ids.length > 0 && ids.every((id) => id === ids[0]) ? ids[0] : undefined
})

function assign(statusId: string | null): void {
  void statuses.assign(statusId, {
    folderIds: targetFolders.value.map((f) => f.id),
    sessionIds: targetSessions.value.map((i) => i.sessionId)
  })
}

const Sub = computed(() => (props.kind === 'context' ? ContextMenuSub : DropdownMenuSub))
const Trigger = computed(() =>
  props.kind === 'context' ? ContextMenuSubTrigger : DropdownMenuSubTrigger
)
const Content = computed(() =>
  props.kind === 'context' ? ContextMenuSubContent : DropdownMenuSubContent
)
const Portal = computed(() => (props.kind === 'context' ? ContextMenuPortal : DropdownMenuPortal))
const Item = computed(() => (props.kind === 'context' ? ContextMenuItem : DropdownMenuItem))
const Separator = computed(() =>
  props.kind === 'context' ? ContextMenuSeparator : DropdownMenuSeparator
)

const itemClass =
  'flex h-8 cursor-default items-center gap-2 rounded-item px-2 text-sm outline-none select-none data-[highlighted]:bg-surface-hover data-[disabled]:opacity-60'
</script>

<template>
  <component :is="Sub" v-if="statuses.enabled">
    <component
      :is="Trigger"
      :disabled="empty"
      :class="[itemClass, 'data-[state=open]:bg-surface-hover']"
    >
      <Milestone :size="16" :stroke-width="1.75" aria-hidden="true" />
      {{ t('Estado') }}
      <span v-if="empty" class="ml-auto pl-4 text-xs text-muted">{{ t('Va con su carpeta') }}</span>
      <ChevronRight
        v-else
        :size="14"
        :stroke-width="1.75"
        class="ml-auto text-muted"
        aria-hidden="true"
      />
    </component>
    <component :is="Portal">
      <component
        :is="Content"
        :side-offset="4"
        :collision-padding="8"
        class="z-30 max-h-80 min-w-48 overflow-y-auto rounded-menu bg-surface p-1 text-text shadow-float"
      >
        <component
          :is="Item"
          v-for="status in statuses.items"
          :key="status.id"
          :class="itemClass"
          :disabled="status.id === current"
          @select="assign(status.id)"
        >
          <StatusIcon :status="status" :size="16" />
          <span class="truncate">{{ status.name }}</span>
          <Check
            v-if="status.id === current"
            :size="14"
            :stroke-width="2"
            class="ml-auto text-accent-text"
            :aria-label="t('Actual')"
          />
        </component>
        <component :is="Separator" v-if="statuses.items.length > 0" class="my-1 h-px bg-border" />
        <component
          :is="Item"
          :class="itemClass"
          :disabled="current === null"
          @select="assign(null)"
        >
          <StatusIcon :status="null" :size="16" />
          {{ t('Sin estado') }}
          <Check
            v-if="current === null"
            :size="14"
            :stroke-width="2"
            class="ml-auto text-accent-text"
            :aria-label="t('Actual')"
          />
        </component>
      </component>
    </component>
  </component>
</template>

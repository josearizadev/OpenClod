<script setup lang="ts">
import { t } from '../../i18n'
import { FolderPlus } from 'lucide-vue-next'
import { computed } from 'vue'
import { useListDrop } from '../../composables/useListDrop'
import { dropZoneClass, listDrag } from '../../lib/session-drag'
import type { StatusGroup } from '../../lib/sessions-groups'
import { useFoldersStore } from '../../stores/folders'
import { useProjectsStore } from '../../stores/projects'
import { useSessionsStore } from '../../stores/sessions'
import { useStatusesStore } from '../../stores/statuses'
import { useUiStore } from '../../stores/ui'
import Expand from '../ui/Expand.vue'
import MotionList from '../ui/MotionList.vue'
import FolderGroup from './FolderGroup.vue'
import ListSection from './ListSection.vue'
import SessionListItem from './SessionListItem.vue'
import StatusIcon from './StatusIcon.vue'

/**
 * Sección de la lista para un estado (o «Sin estado», `statusId: null`): sus carpetas y sesiones
 * sueltas, plegable por proyecto. «Nueva carpeta» crea la carpeta ya en este estado. Soltar
 * carpetas o sesiones encima les da este estado y las saca de su carpeta y de favoritas.
 */
const props = defineProps<{ group: StatusGroup; now: Date }>()

const folders = useFoldersStore()
const projects = useProjectsStore()
const sessions = useSessionsStore()
const statuses = useStatusesStore()
const ui = useUiStore()

const status = computed(() => statuses.byId(props.group.statusId))
const title = computed(() => status.value?.name ?? t('Sin estado'))
const sectionId = computed(() =>
  props.group.statusId ? (`status:${props.group.statusId}` as const) : ('status:none' as const)
)
const folded = computed(() => ui.isSectionFolded(projects.activeId, sectionId.value))
const count = computed(() => props.group.folders.length + props.group.sessions.length)

/** Estado efectivo de un `statusId` guardado: uno desconocido cuenta como «Sin estado». */
const effective = (id: string | undefined): string | null => statuses.byId(id)?.id ?? null

// Soltar: lo que ya está aquí como elemento suelto (ni en carpeta ni favorito) no cambia.
const drop = useListDrop(
  () => ['sessions', 'folders'],
  ({ sessionIds, folderIds }) => {
    const target = props.group.statusId
    const movedFolders = folderIds.filter((id) => {
      const folder = folders.items.find((f) => f.id === id)
      return (
        folder !== undefined &&
        !folder.archived &&
        (folder.favorite === true || effective(folder.statusId) !== target)
      )
    })
    const movedSessions = sessionIds.filter((id) => {
      const item = sessions.items.find((i) => i.sessionId === id)
      return (
        item !== undefined &&
        (Boolean(item.folderId) || item.favorite || effective(item.statusId) !== target)
      )
    })
    if (movedFolders.length + movedSessions.length === 0) return
    void statuses.assign(target, {
      folderIds: movedFolders,
      sessionIds: movedSessions,
      detach: true
    })
  }
)
const dropTarget = computed(() => listDrag.value !== null)

const iconButton =
  'no-drag inline-flex size-6 items-center justify-center rounded-[6px] text-muted transition-colors duration-150 hover:bg-surface-hover hover:text-text'
</script>

<template>
  <ListSection
    :title="title"
    :count="count"
    :folded="folded"
    @toggle="ui.toggleSection(projects.activeId, sectionId)"
  >
    <template #icon>
      <StatusIcon :status="status" :size="12" />
    </template>
    <template #actions>
      <button
        type="button"
        :aria-label="t('Nueva carpeta en «{name}»', { name: title })"
        :title="t('Nueva carpeta')"
        :class="iconButton"
        @click="folders.startCreate([], group.statusId)"
      >
        <FolderPlus :size="14" :stroke-width="1.75" />
      </button>
    </template>
    <div
      class="min-h-8 rounded-item border transition-colors duration-150"
      :class="dropZoneClass(drop.over.value, dropTarget)"
      v-on="drop.handlers"
    >
      <MotionList>
        <FolderGroup
          v-for="folder in group.folders"
          :key="folder.folder.id"
          :group="folder"
          :now="now"
        />
      </MotionList>
      <MotionList tag="ul" class="flex flex-col gap-0.5 pl-4">
        <li v-for="item in group.sessions" :key="item.sessionId">
          <SessionListItem :item="item" :now="now" />
        </li>
      </MotionList>
      <Expand>
        <p v-if="count === 0" class="px-2 py-1 pl-4 text-xs text-muted">
          {{ t('Arrastra aquí carpetas o sesiones') }}
        </p>
      </Expand>
    </div>
  </ListSection>
</template>

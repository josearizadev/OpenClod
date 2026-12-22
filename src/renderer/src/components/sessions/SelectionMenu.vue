<script setup lang="ts">
import { t } from '../../i18n'
import {
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator
} from 'reka-ui'
import { Archive, ArchiveRestore, Star, StarOff, Trash2 } from 'lucide-vue-next'
import { computed } from 'vue'
import { useFoldersStore } from '../../stores/folders'
import { useSelectionStore } from '../../stores/selection'
import { useSessionsStore } from '../../stores/sessions'
import StatusSubmenu from './StatusSubmenu.vue'

/**
 * Menú de una selección que incluye carpetas (solas o con sesiones): Favoritas · Estado ▸ ·
 * Archivar/Desarchivar · Eliminar…. Con solo sesiones se usa `SessionMenu`, que ya actúa sobre varias.
 */
const props = defineProps<{ kind: 'dropdown' | 'context' }>()

const selection = useSelectionStore()
const folders = useFoldersStore()
const sessions = useSessionsStore()

const Label = computed(() => (props.kind === 'context' ? ContextMenuLabel : DropdownMenuLabel))
const Item = computed(() => (props.kind === 'context' ? ContextMenuItem : DropdownMenuItem))
const Separator = computed(() =>
  props.kind === 'context' ? ContextMenuSeparator : DropdownMenuSeparator
)

/** El diálogo se abre con el menú ya cerrado (si no, la vuelta del foco lo cerraría). */
function askRemove(): void {
  setTimeout(() => selection.askRemove(), 0)
}

const itemClass =
  'flex h-8 cursor-default items-center gap-2 rounded-item px-2 text-sm outline-none select-none data-[highlighted]:bg-surface-hover'
</script>

<template>
  <component :is="Label" class="px-2 py-1 text-xs text-muted">
    {{ t('{n} elementos', { n: selection.count }) }}
  </component>
  <component :is="Item" :class="itemClass" @select="selection.setFavorite(!selection.allFavorite)">
    <component
      :is="selection.allFavorite ? StarOff : Star"
      :size="16"
      :stroke-width="1.75"
      aria-hidden="true"
    />
    {{ selection.allFavorite ? t('Quitar de favoritas') : t('Marcar como favoritas') }}
  </component>
  <StatusSubmenu :kind="kind" :folder-ids="folders.selected" :session-ids="sessions.selected" />
  <component :is="Item" :class="itemClass" @select="selection.archive(!selection.allArchived)">
    <component
      :is="selection.allArchived ? ArchiveRestore : Archive"
      :size="16"
      :stroke-width="1.75"
      aria-hidden="true"
    />
    {{ selection.allArchived ? t('Desarchivar') : t('Archivar') }}
  </component>
  <component :is="Separator" class="my-1 h-px bg-border" />
  <component :is="Item" :class="[itemClass, 'text-danger']" @select="askRemove">
    <Trash2 :size="16" :stroke-width="1.75" aria-hidden="true" />
    {{ t('Eliminar…') }}
  </component>
</template>

<script setup lang="ts">
import { t } from '../../i18n'
import {
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuItemIndicator,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuRoot,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from 'reka-ui'
import { Check, Tag } from 'lucide-vue-next'
import { computed } from 'vue'
import { useFoldersStore } from '../../stores/folders'
import { useSessionsStore } from '../../stores/sessions'

/**
 * Botón «Filtrar por etiqueta» de la barra de la lista: menú con las etiquetas del proyecto
 * (sesiones y carpetas) y su número de usos, para marcar varias sin que se cierre.
 */
const sessions = useSessionsStore()
const folders = useFoldersStore()

const uses = computed(() => folders.tagUses)
const marked = computed(() => new Set(folders.filterKeys))
const active = computed(() => folders.filterKeys.length > 0)
const label = computed(() =>
  uses.value.length === 0 ? t('Aún no hay etiquetas en este proyecto') : t('Filtrar por etiqueta')
)

/** Marcar no cierra el menú: se pueden elegir varias. */
function toggle(event: Event, key: string): void {
  event.preventDefault()
  sessions.toggleFilterTag(key)
}

const item =
  'flex h-8 cursor-default items-center gap-2 rounded-item px-2 text-sm outline-none select-none data-[highlighted]:bg-surface-hover'
</script>

<template>
  <DropdownMenuRoot>
    <DropdownMenuTrigger
      :disabled="uses.length === 0"
      :aria-label="label"
      :title="label"
      class="no-drag inline-flex h-7 min-w-7 shrink-0 items-center justify-center gap-1 rounded-item px-1.5 transition-colors duration-150 hover:bg-surface-hover hover:text-text disabled:pointer-events-auto disabled:cursor-default disabled:opacity-50 disabled:hover:bg-transparent"
      :class="active ? 'bg-surface-hover text-accent-text' : 'text-muted'"
    >
      <Tag :size="14" :stroke-width="1.75" />
      <span v-if="active" class="text-xs tabular-nums">{{ folders.filterKeys.length }}</span>
    </DropdownMenuTrigger>
    <DropdownMenuPortal>
      <DropdownMenuContent
        align="end"
        :side-offset="4"
        :collision-padding="8"
        class="z-30 max-h-80 min-w-52 overflow-y-auto rounded-menu bg-surface p-1 text-text shadow-float"
      >
        <DropdownMenuLabel class="px-2 py-1 text-xs text-muted">
          {{ t('Mostrar lo que tenga alguna de:') }}
        </DropdownMenuLabel>
        <DropdownMenuCheckboxItem
          v-for="use in uses"
          :key="use.key"
          :model-value="marked.has(use.key)"
          :class="item"
          @select="toggle($event, use.key)"
        >
          <span class="inline-flex size-4 shrink-0 items-center justify-center">
            <DropdownMenuItemIndicator>
              <Check :size="14" :stroke-width="2" class="text-accent-text" />
            </DropdownMenuItemIndicator>
          </span>
          <span class="min-w-0 flex-1 truncate">{{ use.tag }}</span>
          <span class="shrink-0 pl-3 text-xs text-muted tabular-nums">{{ use.count }}</span>
        </DropdownMenuCheckboxItem>
        <template v-if="active">
          <DropdownMenuSeparator class="my-1 h-px bg-border" />
          <DropdownMenuItem :class="item" @select="sessions.clearTagFilter()">
            {{ t('Quitar filtro') }}
          </DropdownMenuItem>
        </template>
      </DropdownMenuContent>
    </DropdownMenuPortal>
  </DropdownMenuRoot>
</template>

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
import { Check, Funnel } from 'lucide-vue-next'
import { computed } from 'vue'
import { NO_STATUS, statusContent, statusCounts, statusResolver } from '../../lib/sessions-groups'
import { useFoldersStore } from '../../stores/folders'
import { useSessionsStore } from '../../stores/sessions'
import { useStatusesStore } from '../../stores/statuses'
import StatusIcon from './StatusIcon.vue'

/**
 * Botón «Filtrar» de la barra de la lista: menú con los estados del proyecto (con los estados
 * encendidos y en «Activas») y sus etiquetas (sesiones y carpetas), cada uno con su número de
 * elementos, para marcar varios sin que se cierre.
 */
const sessions = useSessionsStore()
const folders = useFoldersStore()
const statuses = useStatusesStore()

const uses = computed(() => folders.tagUses)
const showStatuses = computed(() => statuses.enabled && sessions.view === 'active')
/** Estados en el orden de la lista, «Sin estado» al final, con su número de elementos. */
const statusOptions = computed(() => {
  if (!showStatuses.value) return []
  const counts = statusCounts(
    statusContent(sessions.items, folders.items, statuses.items),
    statusResolver(folders.items, statuses.items)
  )
  return [
    ...statuses.items.map((s) => ({ key: s.id, status: s, name: s.name })),
    { key: NO_STATUS, status: null, name: t('Sin estado') }
  ].map((o) => ({ ...o, count: counts.get(o.key) ?? 0 }))
})
const markedTags = computed(() => new Set(folders.filterKeys))
const markedStatuses = computed(() => new Set(statuses.filterKeys))
const marked = computed(() => folders.filterKeys.length + statuses.filterKeys.length)
const empty = computed(() => uses.value.length === 0 && statusOptions.value.length === 0)
const label = computed(() =>
  empty.value
    ? t('Aún no hay etiquetas en este proyecto')
    : showStatuses.value
      ? t('Filtrar por estado o etiqueta')
      : t('Filtrar por etiqueta')
)

/** Marcar no cierra el menú: se pueden elegir varios. */
function toggleTag(event: Event, key: string): void {
  event.preventDefault()
  sessions.toggleFilterTag(key)
}

function toggleStatus(event: Event, key: string): void {
  event.preventDefault()
  sessions.toggleFilterStatus(key)
}

const item =
  'flex h-8 cursor-default items-center gap-2 rounded-item px-2 text-sm outline-none select-none data-[highlighted]:bg-surface-hover'
const heading = 'px-2 py-1 text-xs text-muted'
</script>

<template>
  <DropdownMenuRoot>
    <DropdownMenuTrigger
      :disabled="empty"
      :aria-label="label"
      :title="label"
      class="no-drag inline-flex h-7 min-w-7 shrink-0 items-center justify-center gap-1 rounded-item px-1.5 transition-colors duration-150 hover:bg-surface-hover hover:text-text disabled:pointer-events-auto disabled:cursor-default disabled:opacity-50 disabled:hover:bg-transparent"
      :class="marked > 0 ? 'bg-surface-hover text-accent-text' : 'text-muted'"
    >
      <Funnel :size="14" :stroke-width="1.75" />
      <span v-if="marked > 0" class="text-xs tabular-nums">{{ marked }}</span>
    </DropdownMenuTrigger>
    <DropdownMenuPortal>
      <DropdownMenuContent
        align="end"
        :side-offset="4"
        :collision-padding="8"
        class="z-30 max-h-96 min-w-52 overflow-y-auto rounded-menu bg-surface p-1 text-text shadow-float"
      >
        <template v-if="statusOptions.length > 0">
          <DropdownMenuLabel :class="heading">{{ t('Estados') }}</DropdownMenuLabel>
          <DropdownMenuCheckboxItem
            v-for="option in statusOptions"
            :key="option.key"
            :model-value="markedStatuses.has(option.key)"
            :class="item"
            @select="toggleStatus($event, option.key)"
          >
            <span class="inline-flex size-4 shrink-0 items-center justify-center">
              <DropdownMenuItemIndicator>
                <Check :size="14" :stroke-width="2" class="text-accent-text" />
              </DropdownMenuItemIndicator>
            </span>
            <StatusIcon :status="option.status" />
            <span class="min-w-0 flex-1 truncate">{{ option.name }}</span>
            <span class="shrink-0 pl-3 text-xs text-muted tabular-nums">{{ option.count }}</span>
          </DropdownMenuCheckboxItem>
          <DropdownMenuSeparator v-if="uses.length > 0" class="my-1 h-px bg-border" />
        </template>
        <template v-if="uses.length > 0">
          <DropdownMenuLabel :class="heading">
            {{ statusOptions.length > 0 ? t('Etiquetas') : t('Mostrar lo que tenga alguna de:') }}
          </DropdownMenuLabel>
          <DropdownMenuCheckboxItem
            v-for="use in uses"
            :key="use.key"
            :model-value="markedTags.has(use.key)"
            :class="item"
            @select="toggleTag($event, use.key)"
          >
            <span class="inline-flex size-4 shrink-0 items-center justify-center">
              <DropdownMenuItemIndicator>
                <Check :size="14" :stroke-width="2" class="text-accent-text" />
              </DropdownMenuItemIndicator>
            </span>
            <span class="min-w-0 flex-1 truncate">{{ use.tag }}</span>
            <span class="shrink-0 pl-3 text-xs text-muted tabular-nums">{{ use.count }}</span>
          </DropdownMenuCheckboxItem>
        </template>
        <template v-if="marked > 0">
          <DropdownMenuSeparator class="my-1 h-px bg-border" />
          <DropdownMenuItem :class="item" @select="sessions.clearFilter()">
            {{ t('Quitar filtro') }}
          </DropdownMenuItem>
        </template>
      </DropdownMenuContent>
    </DropdownMenuPortal>
  </DropdownMenuRoot>
</template>

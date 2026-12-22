<script setup lang="ts">
import { t } from '../../i18n'
import { X } from 'lucide-vue-next'
import { computed } from 'vue'
import { NO_STATUS } from '../../lib/sessions-groups'
import { useFoldersStore } from '../../stores/folders'
import { useSessionsStore } from '../../stores/sessions'
import { useStatusesStore } from '../../stores/statuses'
import StatusIcon from './StatusIcon.vue'

/**
 * Estados y etiquetas del filtro activo como chips que se quitan con un clic, y «Quitar filtro».
 */
const sessions = useSessionsStore()
const folders = useFoldersStore()
const statuses = useStatusesStore()

const markedStatuses = computed(() =>
  statuses.filterKeys.map((key) => {
    const status = key === NO_STATUS ? null : statuses.byId(key)
    return { key, status, name: status?.name ?? t('Sin estado') }
  })
)
const markedTags = computed(() =>
  folders.filterKeys.map((key) => ({
    key,
    tag: folders.tagUses.find((u) => u.key === key)?.tag ?? key
  }))
)

const chip =
  'inline-flex max-w-32 min-w-0 items-center gap-0.5 rounded-full bg-surface-hover py-px pr-0.5 pl-1.5 text-[11px] leading-[16px] text-text'
const remove =
  'no-drag inline-flex size-4 shrink-0 items-center justify-center rounded-full text-muted transition-colors duration-150 hover:bg-border hover:text-text'
</script>

<template>
  <div
    class="mt-1 flex flex-wrap items-center gap-1 px-2 text-xs text-muted"
    role="status"
    :aria-label="t('Filtro de la lista')"
  >
    <span class="shrink-0">{{ t('Filtrando por:') }}</span>
    <span v-for="m in markedStatuses" :key="`status:${m.key}`" :class="chip">
      <StatusIcon :status="m.status" :size="11" />
      <span class="truncate">{{ m.name }}</span>
      <button
        type="button"
        :class="remove"
        :aria-label="t('Quitar «{tag}» del filtro', { tag: m.name })"
        :title="t('Quitar «{tag}» del filtro', { tag: m.name })"
        @click="sessions.toggleFilterStatus(m.key)"
      >
        <X :size="10" :stroke-width="2" />
      </button>
    </span>
    <span v-for="m in markedTags" :key="`tag:${m.key}`" :class="chip">
      <span class="truncate">{{ m.tag }}</span>
      <button
        type="button"
        :class="remove"
        :aria-label="t('Quitar «{tag}» del filtro', { tag: m.tag })"
        :title="t('Quitar «{tag}» del filtro', { tag: m.tag })"
        @click="sessions.toggleFilterTag(m.key)"
      >
        <X :size="10" :stroke-width="2" />
      </button>
    </span>
    <button
      type="button"
      class="no-drag ml-auto shrink-0 text-text underline-offset-2 hover:underline"
      @click="sessions.clearFilter()"
    >
      {{ t('Quitar filtro') }}
    </button>
  </div>
</template>

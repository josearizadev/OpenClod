<script setup lang="ts">
import { t } from '../../i18n'
import { File, Folder } from 'lucide-vue-next'
import { computed } from 'vue'
import type { MentionEntry } from '../../../../shared/files'
import DelineanteAvatar from '../delineante/DelineanteAvatar.vue'
import Expand from '../ui/Expand.vue'

/** Entrada del Delineante: `@local` (sin plantilla) o `@local <plantilla>`. */
export interface LocalEntry {
  template: string | null
  description: string
}

/**
 * Sugerencias de `@`: primero el Delineante y sus plantillas (si el compositor las ofrece) y después
 * los archivos y carpetas de la carpeta de trabajo que coinciden con lo escrito, con el nombre
 * delante y su carpeta atenuada. `active` cuenta las dos listas seguidas. El teclado lo lleva el
 * compositor.
 */
const props = withDefaults(
  defineProps<{
    entries: MentionEntry[]
    local?: LocalEntry[]
    active: number
  }>(),
  { local: () => [] }
)

const emit = defineEmits<{
  pick: [entry: MentionEntry]
  pickLocal: [entry: LocalEntry]
  hover: [index: number]
}>()

function split(path: string): { name: string; parent: string } {
  const cut = path.lastIndexOf('/')
  return { name: path.slice(cut + 1), parent: cut > 0 ? path.slice(0, cut) : '' }
}

const offset = computed(() => props.local.length)
</script>

<template>
  <Expand>
    <ul
      v-if="entries.length > 0 || local.length > 0"
      id="mention-menu"
      role="listbox"
      :aria-label="t('Menciones')"
      class="flex max-h-60 flex-col overflow-y-auto border-b border-border pb-1"
    >
      <li
        v-for="(entry, index) in local"
        :id="`mention-${index}`"
        :key="`local:${entry.template ?? ''}`"
        role="option"
        :aria-selected="index === active"
        class="flex min-w-0 cursor-default items-center gap-2 rounded-item px-2 py-1 text-sm"
        :class="index === active ? 'bg-surface-hover' : ''"
        @mousedown.prevent="emit('pickLocal', entry)"
        @mousemove="emit('hover', index)"
      >
        <DelineanteAvatar :size="18" />
        <span class="shrink-0 font-mono text-[13px] text-delineante"
          >@local{{ entry.template ? ` ${entry.template}` : '' }}</span
        >
        <span class="min-w-0 flex-1 truncate text-xs text-muted">{{ entry.description }}</span>
      </li>
      <li
        v-if="local.length > 0 && entries.length > 0"
        role="separator"
        class="mx-2 my-1 border-t border-border"
        aria-hidden="true"
      />
      <li
        v-for="(entry, index) in entries"
        :id="`mention-${index + offset}`"
        :key="entry.path"
        role="option"
        :aria-selected="index + offset === active"
        class="flex min-w-0 cursor-default items-center gap-2 rounded-item px-2 py-1 text-sm"
        :class="index + offset === active ? 'bg-surface-hover' : ''"
        :title="entry.path"
        @mousedown.prevent="emit('pick', entry)"
        @mousemove="emit('hover', index + offset)"
      >
        <component
          :is="entry.dir ? Folder : File"
          :size="14"
          :stroke-width="1.75"
          class="shrink-0 text-muted"
          aria-hidden="true"
        />
        <span class="shrink-0 font-mono text-[13px]"
          >{{ split(entry.path).name }}{{ entry.dir ? '/' : '' }}</span
        >
        <span class="min-w-0 flex-1 truncate text-xs text-muted">{{
          split(entry.path).parent
        }}</span>
      </li>
    </ul>
  </Expand>
</template>

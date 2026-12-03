<script setup lang="ts">
import { t } from '../../i18n'
import { Archive, ArchiveRestore, CheckCheck, Trash2, X } from 'lucide-vue-next'
import { computed } from 'vue'
import { useFoldersStore } from '../../stores/folders'

/**
 * Barra de la selección múltiple de carpetas: cuántas hay y qué hacer con ellas. `order` son las
 * carpetas visibles, para «Seleccionar todo».
 */
const props = defineProps<{ order: readonly string[] }>()

const folders = useFoldersStore()
const count = computed(() => folders.selected.length)
/** Todas archivadas: el botón desarchiva; si no, archiva. */
const allArchived = computed(() => folders.selected.every((id) => folders.byId(id)?.archived))
const allSelected = computed(() => props.order.every((id) => folders.isSelected(id)))

const button =
  'no-drag inline-flex size-7 items-center justify-center rounded-item text-muted transition-colors duration-150 hover:bg-surface-hover hover:text-text disabled:pointer-events-none disabled:opacity-40'
</script>

<template>
  <div
    class="sticky top-0 z-10 mt-2 flex items-center gap-0.5 rounded-item bg-surface py-1 pr-1 pl-2 shadow-float"
    role="toolbar"
    :aria-label="t('Carpetas seleccionadas')"
  >
    <span class="mr-auto text-xs font-medium" aria-live="polite">
      {{
        count === 1 ? t('1 carpeta seleccionada') : t('{n} carpetas seleccionadas', { n: count })
      }}
    </span>
    <button
      type="button"
      :class="button"
      :disabled="allSelected"
      :aria-label="t('Seleccionar todo')"
      :title="t('Seleccionar todo')"
      @click="folders.selectAll(order)"
    >
      <CheckCheck :size="16" :stroke-width="1.75" />
    </button>
    <button
      type="button"
      :class="button"
      :aria-label="allArchived ? t('Desarchivar') : t('Archivar')"
      :title="allArchived ? t('Desarchivar') : t('Archivar')"
      @click="folders.setArchivedMany(folders.selected, !allArchived)"
    >
      <component :is="allArchived ? ArchiveRestore : Archive" :size="16" :stroke-width="1.75" />
    </button>
    <button
      type="button"
      :class="[button, 'hover:text-danger']"
      :aria-label="t('Eliminar…')"
      :title="t('Eliminar… (Supr)')"
      @click="folders.askRemoveMany(folders.selected)"
    >
      <Trash2 :size="16" :stroke-width="1.75" />
    </button>
    <button
      type="button"
      :class="button"
      :aria-label="t('Quitar la selección')"
      :title="t('Quitar la selección (Esc)')"
      @click="folders.clearSelection()"
    >
      <X :size="16" :stroke-width="1.75" />
    </button>
  </div>
</template>

<script setup lang="ts">
import { t } from '../../i18n'
import { ListChecks } from 'lucide-vue-next'
import { computed } from 'vue'
import type { SddRole } from '../../../../shared/spec'

/**
 * Chip «SDD» del compositor de una sesión nueva: activo, Claude recibe las pautas para planificar
 * con specs. Si la sesión es la de una tarea, lo indica y se puede quitar igual.
 */
const props = defineProps<{ disabled?: boolean }>()
const role = defineModel<SddRole | null>({ required: true })

const active = computed(() => role.value !== null)
const title = computed(() => {
  const value = role.value
  if (value?.role === 'task') return t('Modo SDD: tarea {n} («{title}»)', value)
  return value ? t('Modo SDD: planificar con specs') : t('Planificar con specs (modo SDD)')
})

function toggle(): void {
  if (props.disabled) return
  role.value = active.value ? null : { role: 'plan' }
}
</script>

<template>
  <button
    type="button"
    class="inline-flex h-8 items-center gap-1.5 rounded-item px-2 text-sm transition-colors duration-150 disabled:opacity-50"
    :class="
      active
        ? 'bg-selected text-accent-text hover:bg-selected'
        : 'text-muted hover:bg-surface-hover hover:text-text'
    "
    :aria-pressed="active"
    :title="title"
    :aria-label="title"
    :disabled="disabled"
    @click="toggle"
  >
    <ListChecks :size="16" :stroke-width="1.75" aria-hidden="true" />
    <span>SDD</span>
    <span v-if="role?.role === 'task'" class="tabular-nums">· {{ role.n }}</span>
  </button>
</template>

<script setup lang="ts">
import { t } from '../../i18n'
import { Check, Circle, CircleDot } from 'lucide-vue-next'
import { computed } from 'vue'
import type { SpecTask } from '../../../../shared/spec'

/** Estado de una tarea: hecha (casilla marcada), en curso (con chat) o pendiente. */
export type TaskState = 'done' | 'in-progress' | 'pending'

/** Fila de una tarea de la spec: estado, número y título. */
const props = defineProps<{ task: SpecTask; chats: number }>()

const state = computed<TaskState>(() =>
  props.task.done ? 'done' : props.chats > 0 ? 'in-progress' : 'pending'
)
</script>

<template>
  <div class="group flex min-h-9 items-center gap-2 rounded-item px-2 py-1 text-sm">
    <Check
      v-if="state === 'done'"
      :size="16"
      :stroke-width="2"
      class="shrink-0 text-accent-text"
      :aria-label="t('hecha')"
    />
    <CircleDot
      v-else-if="state === 'in-progress'"
      :size="16"
      :stroke-width="1.75"
      class="shrink-0 text-accent-text"
      :aria-label="t('en curso')"
    />
    <Circle
      v-else
      :size="16"
      :stroke-width="1.75"
      class="shrink-0 text-muted"
      :aria-label="t('pendiente')"
    />
    <span class="w-8 shrink-0 text-muted tabular-nums">{{ task.n }}</span>
    <span class="min-w-0 flex-1" :class="task.done ? 'text-muted' : ''">{{ task.title }}</span>
    <slot />
  </div>
</template>

<script setup lang="ts">
import { t } from '../../i18n'
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuRoot,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from 'reka-ui'
import { Check, Circle, CircleDot, Ellipsis, MessageSquare, Plus } from 'lucide-vue-next'
import { computed } from 'vue'
import type { SessionListItem } from '../../../../shared/projects'
import type { SpecTask } from '../../../../shared/spec'
import { relativeTime } from '../../lib/dates'

/** Estado de una tarea: hecha (casilla marcada), en curso (con chat) o pendiente. */
export type TaskState = 'done' | 'in-progress' | 'pending'

/**
 * Fila de una tarea de la spec: estado, número y título. Pulsarla abre su chat más reciente o, si
 * no tiene, prepara uno nuevo; el menú ofrece otro chat nuevo y los anteriores.
 */
const props = defineProps<{ task: SpecTask; chats: SessionListItem[]; now: Date }>()
const emit = defineEmits<{ start: []; open: [sessionId: string] }>()

const state = computed<TaskState>(() =>
  props.task.done ? 'done' : props.chats.length > 0 ? 'in-progress' : 'pending'
)
const latest = computed(() => props.chats[0] ?? null)

function main(): void {
  if (latest.value) emit('open', latest.value.sessionId)
  else emit('start')
}

const label = computed(() =>
  latest.value
    ? t('Abrir el chat de la tarea {n}', { n: props.task.n })
    : t('Empezar la tarea {n} en un chat nuevo', { n: props.task.n })
)

const menuItem =
  'flex h-8 cursor-default items-center gap-2 rounded-item px-2 text-sm outline-none select-none data-[highlighted]:bg-surface-hover'
</script>

<template>
  <div
    class="group flex min-h-9 items-center gap-1 rounded-item pr-1 text-sm transition-colors duration-150 hover:bg-surface-hover"
  >
    <button
      type="button"
      class="flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded-item px-2 py-1 text-left"
      :title="label"
      @click="main"
    >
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
      <span
        class="inline-flex size-6 shrink-0 items-center justify-center rounded-[6px] text-muted transition-opacity duration-150 group-hover:text-text"
        :class="latest || !task.done ? '' : 'opacity-0 group-hover:opacity-100'"
        aria-hidden="true"
      >
        <MessageSquare v-if="latest" :size="16" :stroke-width="1.75" />
        <Plus v-else :size="16" :stroke-width="1.75" />
      </span>
    </button>

    <DropdownMenuRoot>
      <DropdownMenuTrigger
        :aria-label="t('Acciones de la tarea {n}', { n: task.n })"
        class="inline-flex size-6 shrink-0 items-center justify-center rounded-[6px] text-muted opacity-0 transition-opacity duration-150 group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-surface hover:text-text focus-visible:opacity-100 data-[state=open]:opacity-100"
      >
        <Ellipsis :size="16" :stroke-width="1.75" />
      </DropdownMenuTrigger>
      <DropdownMenuPortal>
        <DropdownMenuContent
          align="end"
          :side-offset="4"
          :collision-padding="8"
          class="z-30 max-w-80 min-w-56 rounded-menu bg-surface p-1 text-text shadow-float"
        >
          <DropdownMenuItem :class="menuItem" @select="emit('start')">
            <Plus :size="16" :stroke-width="1.75" class="shrink-0" aria-hidden="true" />
            {{ t('Nuevo chat para esta tarea') }}
          </DropdownMenuItem>
          <template v-if="chats.length > 0">
            <DropdownMenuSeparator class="my-1 h-px bg-border" />
            <DropdownMenuLabel class="px-2 py-1 text-xs text-muted">
              {{ t('Chats de la tarea') }}
            </DropdownMenuLabel>
            <DropdownMenuItem
              v-for="item in chats"
              :key="item.sessionId"
              :class="menuItem"
              @select="emit('open', item.sessionId)"
            >
              <MessageSquare
                :size="16"
                :stroke-width="1.75"
                class="shrink-0 text-muted"
                aria-hidden="true"
              />
              <span class="min-w-0 flex-1 truncate" :title="item.title">{{ item.title }}</span>
              <span v-if="item.updatedAt" class="shrink-0 pl-2 text-xs text-muted">
                {{ relativeTime(item.updatedAt, now) }}
              </span>
            </DropdownMenuItem>
          </template>
        </DropdownMenuContent>
      </DropdownMenuPortal>
    </DropdownMenuRoot>
  </div>
</template>

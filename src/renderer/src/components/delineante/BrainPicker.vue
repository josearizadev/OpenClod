<script setup lang="ts">
import { t } from '../../i18n'
import { Check, ChevronDown } from 'lucide-vue-next'
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuRoot,
  DropdownMenuTrigger
} from 'reka-ui'
import { computed } from 'vue'
import type { Brain } from '../../../../shared/local-ai'
import { labelOf, usePaulaStore } from '../../stores/paula'
import FitBadge from '../settings/FitBadge.vue'

/**
 * Cerebro con el que Paula hará el encargo. `null` = el de por defecto (el último usado). Los que
 * no sirven para Paula salen en la lista, pero no se pueden elegir.
 */
const brainId = defineModel<string | null>({ required: true })

const paula = usePaulaStore()
if (!paula.config) void paula.load()

/** El elegido, si sigue existiendo; si no, el de por defecto. */
const current = computed<Brain | null>(
  () => paula.brains.find((b) => b.id === brainId.value) ?? paula.defaultBrain
)
const lastId = computed(() => paula.config?.lastBrainId ?? null)

function pick(brain: Brain): void {
  // El de por defecto queda como `null`: así sigue al último usado si cambia.
  brainId.value = brain.id === paula.defaultBrain?.id ? null : brain.id
}

const itemClass =
  'flex min-h-8 cursor-default items-start gap-2 rounded-item px-2 py-1.5 text-sm outline-none select-none data-[disabled]:opacity-60 data-[highlighted]:bg-surface-hover'
</script>

<template>
  <DropdownMenuRoot v-if="current">
    <DropdownMenuTrigger
      class="inline-flex h-6 max-w-56 min-w-0 items-center gap-1 rounded-full border border-border px-2 text-xs transition-colors duration-150 hover:bg-surface-hover"
      :class="current.tools === 'failed' ? 'border-danger text-danger' : 'text-text'"
      :aria-label="t('Cerebro: {name}', { name: labelOf(current) })"
      :title="current.model"
    >
      <span class="truncate">{{ labelOf(current) }}</span>
      <ChevronDown class="shrink-0" :size="12" :stroke-width="1.75" aria-hidden="true" />
    </DropdownMenuTrigger>
    <DropdownMenuPortal>
      <DropdownMenuContent
        align="start"
        side="top"
        :side-offset="6"
        :collision-padding="8"
        class="z-30 max-h-96 w-80 overflow-y-auto rounded-menu bg-surface p-1 text-text shadow-float"
      >
        <DropdownMenuItem
          v-for="brain in paula.brains"
          :key="brain.id"
          :class="itemClass"
          :disabled="brain.tools === 'failed'"
          @select="pick(brain)"
        >
          <span class="flex min-w-0 flex-1 flex-col gap-0.5">
            <span class="flex min-w-0 flex-wrap items-center gap-1.5">
              <span class="min-w-0 truncate">
                <span class="font-medium">{{ brain.nickname }}</span>
                <template v-if="brain.tag.trim()"> · {{ brain.tag }}</template>
              </span>
              <span
                v-if="brain.id === lastId"
                class="shrink-0 rounded-full bg-paula-soft px-1.5 text-xs text-paula"
              >
                {{ t('Último usado') }}
              </span>
              <span
                v-if="brain.tools === 'failed'"
                class="shrink-0 rounded-full border border-danger px-1.5 text-xs text-danger"
              >
                {{ t('No sirve para Paula') }}
              </span>
              <FitBadge v-if="paula.brainFit(brain)" :fit="paula.brainFit(brain)?.fit ?? null" />
            </span>
            <span class="truncate font-mono text-xs text-muted">{{ brain.model }}</span>
          </span>
          <Check
            v-if="brain.id === current.id"
            class="mt-0.5 shrink-0"
            :size="16"
            aria-hidden="true"
          />
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenuPortal>
  </DropdownMenuRoot>
</template>

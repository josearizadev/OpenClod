<script setup lang="ts">
import { t } from '../../i18n'
import { Circle, CircleCheck, CircleDashed, CircleDot, FileText } from 'lucide-vue-next'
import type { Component } from 'vue'
import type { SpecStage, StageKey, StageState } from '../../../../shared/spec'

/**
 * Etapas de la spec (Requisitos → Diseño → Tareas → Implementación) con su estado. Debajo de cada
 * etapa de documento va el texto de su línea «Estado» tal cual (sin problemas de género: lo
 * escribe quien redacta la spec); sin línea, «Sin estado». La implementación muestra `hechas/total`.
 * Las etapas con archivo se abren con un clic.
 */
const props = defineProps<{
  stages: SpecStage[]
  progress: { done: number; total: number } | null
}>()
const emit = defineEmits<{ open: [file: string] }>()

const NAMES: Record<StageKey, string> = {
  requirements: t('Requisitos'),
  design: t('Diseño'),
  tasks: t('Tareas'),
  implementation: t('Implementación')
}

const ICONS: Record<StageState, { icon: Component; tone: string }> = {
  pending: { icon: Circle, tone: 'text-muted' },
  draft: { icon: CircleDashed, tone: 'text-warning' },
  written: { icon: CircleDot, tone: 'text-text' },
  approved: { icon: CircleCheck, tone: 'text-accent-text' },
  'in-progress': { icon: CircleDot, tone: 'text-accent-text' },
  done: { icon: CircleCheck, tone: 'text-accent-text' }
}

/** Texto corto del estado, sin marcas de Markdown. */
function caption(stage: SpecStage): string {
  if (stage.key === 'implementation') {
    const p = props.progress
    if (!p || p.total === 0) return t('Sin tareas')
    return stage.state === 'pending' ? t('Sin empezar') : `${p.done}/${p.total}`
  }
  if (stage.state === 'pending') return t('Sin documento')
  if (stage.label) return stage.label.replace(/[*_`]/g, '')
  return t('Sin estado')
}

function open(stage: SpecStage): void {
  if (stage.file) emit('open', stage.file)
}
</script>

<template>
  <ol class="grid grid-cols-2 gap-2 sm:grid-cols-4" :aria-label="t('Etapas de la spec')">
    <li v-for="(stage, i) in stages" :key="stage.key" class="min-w-0">
      <component
        :is="stage.file ? 'button' : 'div'"
        :type="stage.file ? 'button' : undefined"
        class="flex h-full w-full min-w-0 flex-col gap-0.5 rounded-item border border-border px-3 py-2 text-left transition-colors duration-150"
        :class="[
          stage.file ? 'hover:bg-surface-hover' : '',
          stage.state === 'pending' ? 'border-dashed' : ''
        ]"
        :title="stage.file ? t('Abrir {name}', { name: stage.file }) : undefined"
        @click="open(stage)"
      >
        <span class="flex min-w-0 items-center gap-1.5 text-sm font-medium">
          <component
            :is="ICONS[stage.state].icon"
            :size="16"
            :stroke-width="1.75"
            class="shrink-0"
            :class="ICONS[stage.state].tone"
            aria-hidden="true"
          />
          <span class="text-muted tabular-nums">{{ i + 1 }}</span>
          <span class="min-w-0 truncate" :class="stage.state === 'pending' ? 'text-muted' : ''">
            {{ NAMES[stage.key] }}
          </span>
          <FileText
            v-if="stage.file"
            :size="12"
            :stroke-width="1.75"
            class="ml-auto shrink-0 text-muted"
            aria-hidden="true"
          />
        </span>
        <span class="truncate text-xs text-muted" :title="caption(stage)">{{
          caption(stage)
        }}</span>
      </component>
    </li>
  </ol>
</template>

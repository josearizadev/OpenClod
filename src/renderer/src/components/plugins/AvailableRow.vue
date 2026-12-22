<script setup lang="ts">
import { t } from '../../i18n'
import { BadgeCheck, Check, Download, LoaderCircle, ShieldCheck } from 'lucide-vue-next'
import { computed } from 'vue'
import type { AvailablePlugin } from '../../../../shared/plugins'
import { categoryLabel, installCountLabel, pluginTitle, reviewLabel } from '../../lib/plugins'
import { relativeTime } from '../../lib/dates'
import { usePluginsStore } from '../../stores/plugins'
import PluginAvatar from './PluginAvatar.vue'

/** Un plugin de Explorar. Al pulsarlo se abre su ficha; «Instalar» pide confirmación aparte. */
const props = defineProps<{ plugin: AvailablePlugin; selected: boolean; now: Date }>()
const emit = defineEmits<{ open: []; install: [] }>()

const store = usePluginsStore()

const title = computed(() => pluginTitle(props.plugin))
const busy = computed(() => store.isBusy(props.plugin.id))
const installed = computed(() => store.isInstalled(props.plugin))

/** Autor · categoría · instalaciones · fecha: lo que haya. */
const details = computed(() => {
  const p = props.plugin
  const out: string[] = []
  if (p.author) out.push(p.author)
  if (p.category) out.push(categoryLabel(p.category))
  if (p.installCount !== undefined) out.push(installCountLabel(p.installCount))
  if (p.updatedAt) out.push(t('Actualizado {when}', { when: relativeTime(p.updatedAt, props.now) }))
  return out
})
</script>

<template>
  <li
    :class="[
      'group relative flex items-start gap-3 rounded-item px-3 py-2.5 transition-colors duration-150',
      selected ? 'bg-selected' : 'hover:bg-surface-hover'
    ]"
  >
    <PluginAvatar :id="plugin.id" :name="title" />

    <div class="min-w-0 flex-1">
      <span class="flex min-w-0 items-center gap-1.5">
        <!-- El botón cubre la fila entera: toda ella abre la ficha. -->
        <button
          type="button"
          class="truncate text-left font-medium outline-none after:absolute after:inset-0 after:rounded-item focus-visible:after:ring-2 focus-visible:after:ring-accent"
          :title="plugin.id"
          :aria-pressed="selected"
          @click="emit('open')"
        >
          {{ title }}
        </button>
        <span
          v-if="plugin.official"
          class="relative shrink-0 text-accent-text"
          role="img"
          :title="t('Marketplace oficial de Anthropic')"
          :aria-label="t('Marketplace oficial de Anthropic')"
        >
          <BadgeCheck :size="14" :stroke-width="1.75" aria-hidden="true" />
        </span>
        <span
          v-if="plugin.reviewed"
          class="relative shrink-0 text-muted"
          role="img"
          :title="reviewLabel(plugin.reviewed)"
          :aria-label="reviewLabel(plugin.reviewed)"
        >
          <ShieldCheck :size="14" :stroke-width="1.75" aria-hidden="true" />
        </span>
      </span>
      <p v-if="plugin.description" class="line-clamp-2 text-sm text-muted">
        {{ plugin.description }}
      </p>
      <span v-if="details.length > 0" class="mt-0.5 block truncate text-xs text-muted">
        {{ details.join(' · ') }}
      </span>
    </div>

    <!-- Por encima del botón de la fila para que se pueda pulsar. -->
    <span
      v-if="installed"
      class="relative inline-flex h-8 shrink-0 items-center gap-1.5 px-3 text-sm text-muted"
    >
      <Check :size="16" :stroke-width="1.75" aria-hidden="true" />
      {{ t('Instalado') }}
    </span>
    <button
      v-else
      type="button"
      :disabled="busy"
      :aria-label="t('Instalar {name}', { name: title })"
      class="relative inline-flex h-8 shrink-0 items-center gap-1.5 rounded-item border border-border bg-bg px-3 text-sm transition-colors duration-150 hover:bg-surface-hover disabled:opacity-50"
      @click="emit('install')"
    >
      <component
        :is="busy ? LoaderCircle : Download"
        :size="16"
        :stroke-width="1.75"
        :class="busy ? 'motion-safe:animate-spin' : ''"
        aria-hidden="true"
      />
      {{ busy ? t('Instalando…') : t('Instalar') }}
    </button>
  </li>
</template>

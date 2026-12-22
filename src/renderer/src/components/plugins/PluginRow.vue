<script setup lang="ts">
import { t } from '../../i18n'
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuRoot,
  DropdownMenuTrigger
} from 'reka-ui'
import {
  CircleAlert,
  LoaderCircle,
  MoreHorizontal,
  RefreshCw,
  Settings2,
  Trash2
} from 'lucide-vue-next'
import { computed } from 'vue'
import type { InstalledPlugin } from '../../../../shared/plugins'
import { optionsMissingLabel, scopeHint, scopeLabel } from '../../lib/plugins'
import SettingSwitch from '../settings/SettingSwitch.vue'

/** Fila de un plugin instalado: abre su ficha, lo activa o desactiva y su menú `⋯`. */
const props = defineProps<{
  plugin: InstalledPlugin
  busy: boolean
  selected: boolean
  /** Opciones sin configurar. */
  missing: number
}>()

const emit = defineEmits<{
  select: []
  toggle: [enabled: boolean]
  update: []
  configure: []
  uninstall: []
}>()

const enabled = computed({
  get: () => props.plugin.enabled,
  set: (value: boolean) => emit('toggle', value)
})

const warning = computed(() => {
  if (props.plugin.loadError)
    return t('No se pudo cargar: {message}', { message: props.plugin.loadError.message })
  return props.missing > 0 ? optionsMissingLabel(props.missing) : null
})

const itemClass =
  'flex h-8 cursor-default items-center gap-2 rounded-item px-2 outline-none select-none data-[highlighted]:bg-surface-hover data-[disabled]:opacity-50'
</script>

<template>
  <li
    :class="[
      'group flex items-center gap-3 rounded-item px-3 py-2 transition-colors duration-150',
      selected ? 'bg-selected' : 'hover:bg-surface-hover'
    ]"
  >
    <button
      type="button"
      class="min-w-0 flex-1 text-left"
      :aria-current="selected ? 'true' : undefined"
      @click="emit('select')"
    >
      <span class="flex min-w-0 items-center gap-2">
        <span class="truncate font-medium">{{ plugin.name }}</span>
        <span v-if="plugin.version" class="shrink-0 font-mono text-xs text-muted">
          {{ plugin.version }}
        </span>
        <span
          class="shrink-0 rounded-full border border-border px-2 py-0.5 text-xs text-muted"
          :title="scopeHint(plugin.scope)"
        >
          {{ scopeLabel(plugin.scope) }}
        </span>
        <span v-if="warning" class="inline-flex shrink-0 text-warning" :title="warning">
          <CircleAlert :size="16" :stroke-width="1.75" aria-hidden="true" />
          <span class="sr-only">{{ warning }}</span>
        </span>
      </span>
      <span class="block truncate text-xs text-muted">
        {{ plugin.marketplace
        }}<template v-if="plugin.description"> · {{ plugin.description }}</template>
      </span>
    </button>

    <LoaderCircle
      v-if="busy"
      :size="16"
      :stroke-width="1.75"
      class="shrink-0 text-muted motion-safe:animate-spin"
      :aria-label="t('En curso…')"
    />
    <SettingSwitch
      v-model="enabled"
      :disabled="busy"
      :label="
        plugin.enabled
          ? t('Desactivar {name}', { name: plugin.name })
          : t('Activar {name}', { name: plugin.name })
      "
    />

    <DropdownMenuRoot>
      <DropdownMenuTrigger
        :aria-label="t('Más acciones de {name}', { name: plugin.name })"
        :title="t('Más acciones')"
        class="inline-flex size-8 shrink-0 items-center justify-center rounded-item text-muted transition-colors duration-150 hover:bg-surface-hover hover:text-text data-[state=open]:bg-surface-hover data-[state=open]:text-text"
      >
        <MoreHorizontal :size="18" :stroke-width="1.75" />
      </DropdownMenuTrigger>
      <DropdownMenuPortal>
        <DropdownMenuContent
          align="end"
          side="bottom"
          :side-offset="4"
          :collision-padding="8"
          class="z-30 min-w-48 rounded-menu bg-surface p-1 text-text shadow-float"
        >
          <DropdownMenuItem :class="itemClass" :disabled="busy" @select="emit('update')">
            <RefreshCw :size="16" :stroke-width="1.75" class="shrink-0" />
            {{ t('Actualizar') }}
          </DropdownMenuItem>
          <DropdownMenuItem v-if="plugin.hasOptions" :class="itemClass" @select="emit('configure')">
            <Settings2 :size="16" :stroke-width="1.75" class="shrink-0" />
            {{ t('Configurar') }}
          </DropdownMenuItem>
          <DropdownMenuItem
            :class="[itemClass, 'text-danger']"
            :disabled="busy"
            @select="emit('uninstall')"
          >
            <Trash2 :size="16" :stroke-width="1.75" class="shrink-0" />
            {{ t('Desinstalar…') }}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenuPortal>
    </DropdownMenuRoot>
  </li>
</template>

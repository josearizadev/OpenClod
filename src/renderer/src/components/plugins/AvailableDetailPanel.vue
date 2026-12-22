<script setup lang="ts">
import { t } from '../../i18n'
import {
  BadgeCheck,
  BookOpen,
  Check,
  CircleAlert,
  Download,
  ExternalLink,
  Globe,
  LoaderCircle,
  ShieldCheck,
  X
} from 'lucide-vue-next'
import { computed, ref, watch } from 'vue'
import type { AvailablePlugin, PluginInventory } from '../../../../shared/plugins'
import { longDateTime } from '../../lib/dates'
import {
  categoryLabel,
  installCountLabel,
  pluginLinks,
  pluginTitle,
  reviewLabel,
  shortUrl,
  sourceRows,
  type PluginLink
} from '../../lib/plugins'
import { usePluginsStore } from '../../stores/plugins'
import IconButton from '../ui/IconButton.vue'
import PluginAvatar from './PluginAvatar.vue'

/**
 * Ficha de un plugin de Explorar: descripción completa, quién lo hace, enlaces (se abren en el
 * navegador del sistema), de dónde se instala y, si se puede saber sin instalarlo, qué incluye.
 */
const props = defineProps<{ plugin: AvailablePlugin }>()
const emit = defineEmits<{ close: []; install: [] }>()

const store = usePluginsStore()

const title = computed(() => pluginTitle(props.plugin))
const busy = computed(() => store.isBusy(props.plugin.id))
const installed = computed(() => store.isInstalled(props.plugin))
const links = computed(() => pluginLinks(props.plugin))
const source = computed(() => sourceRows(props.plugin.source))

const LINK_ICONS = { homepage: Globe, documentation: BookOpen, repository: ExternalLink } as const
function linkIcon(link: PluginLink): typeof Globe {
  return LINK_ICONS[link.kind]
}

const facts = computed(() => {
  const p = props.plugin
  const rows: { label: string; value: string; mono?: boolean }[] = []
  if (p.author) rows.push({ label: t('Autor'), value: p.author })
  rows.push({ label: t('Marketplace'), value: p.marketplace })
  if (p.category) rows.push({ label: t('Categoría'), value: categoryLabel(p.category) })
  if (p.version) rows.push({ label: t('Versión'), value: p.version, mono: true })
  if (p.updatedAt) rows.push({ label: t('Actualizado'), value: longDateTime(p.updatedAt) })
  if (p.installCount !== undefined)
    rows.push({ label: t('Instalaciones'), value: installCountLabel(p.installCount) })
  return rows
})

const inventory = ref<PluginInventory | null>(null)
const inventoryError = ref<string | null>(null)
let ticket = 0

async function loadInventory(id: string): Promise<void> {
  const mine = ++ticket
  inventory.value = null
  inventoryError.value = null
  const result = await window.api.plugins.inventory(id)
  if (mine !== ticket) return
  if (result.ok) inventory.value = result.data
  else inventoryError.value = result.error.message
}

/** El panel se reutiliza al cambiar de plugin: la ficha nueva empieza arriba. */
const body = ref<HTMLElement | null>(null)

watch(
  () => props.plugin.id,
  (id) => {
    void loadInventory(id)
    if (body.value) body.value.scrollTop = 0
  },
  { immediate: true }
)

const groups = computed(() => {
  const inv = inventory.value
  if (!inv?.known) return []
  return [
    { label: t('Comandos'), items: inv.commands },
    { label: t('Skills'), items: inv.skills },
    { label: t('Agentes'), items: inv.agents },
    { label: t('Hooks'), items: inv.hooks, risky: true },
    { label: t('Servidores MCP'), items: inv.mcpServers, risky: true }
  ].filter((g) => g.items.length > 0)
})
</script>

<template>
  <aside
    class="flex h-full w-80 shrink-0 flex-col border-l border-border bg-bg"
    :aria-label="t('Ficha del plugin')"
  >
    <header class="flex h-12 shrink-0 items-center gap-1 border-b border-border px-3">
      <h2 class="min-w-0 flex-1 truncate font-medium" :title="plugin.id">{{ title }}</h2>
      <IconButton :icon="X" :label="t('Cerrar la ficha')" @click="emit('close')" />
    </header>

    <div ref="body" class="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-4">
      <!-- Cabecera: icono, nombre, sellos y acción. -->
      <section class="flex flex-col gap-3">
        <div class="flex items-start gap-3">
          <PluginAvatar :id="plugin.id" :name="title" size="lg" />
          <div class="min-w-0 flex-1">
            <p class="font-medium break-words">{{ title }}</p>
            <p class="truncate font-mono text-xs text-muted" :title="plugin.id">{{ plugin.id }}</p>
          </div>
        </div>
        <div v-if="plugin.official || plugin.reviewed" class="flex flex-wrap gap-1.5">
          <span
            v-if="plugin.official"
            class="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-xs text-muted"
          >
            <BadgeCheck :size="12" :stroke-width="1.75" aria-hidden="true" />
            {{ t('Oficial') }}
          </span>
          <span
            v-if="plugin.reviewed"
            class="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-xs text-muted"
          >
            <ShieldCheck :size="12" :stroke-width="1.75" aria-hidden="true" />
            {{ reviewLabel(plugin.reviewed) }}
          </span>
        </div>
        <span
          v-if="installed"
          class="inline-flex h-8 items-center gap-1.5 self-start text-sm text-muted"
        >
          <Check :size="16" :stroke-width="1.75" aria-hidden="true" />
          {{ t('Instalado') }}
        </span>
        <button
          v-else
          type="button"
          :disabled="busy"
          class="btn-primary inline-flex h-8 items-center gap-1.5 self-start rounded-item bg-accent px-3 text-sm text-on-accent transition-colors duration-150 hover:bg-accent-hover disabled:opacity-50"
          @click="emit('install')"
        >
          <component
            :is="busy ? LoaderCircle : Download"
            :size="16"
            :stroke-width="1.75"
            :class="busy ? 'motion-safe:animate-spin' : ''"
            aria-hidden="true"
          />
          {{ busy ? t('Instalando…') : t('Instalar…') }}
        </button>
      </section>

      <p v-if="plugin.description" class="text-sm whitespace-pre-line">
        {{ plugin.description }}
      </p>

      <!-- Enlaces: los abre el navegador del sistema. -->
      <nav v-if="links.length > 0" class="flex flex-col gap-1" :aria-label="t('Enlaces')">
        <a
          v-for="link in links"
          :key="link.url"
          :href="link.url"
          target="_blank"
          rel="noreferrer"
          :title="link.url"
          class="group flex items-center gap-2 rounded-item px-2 py-1.5 text-sm transition-colors duration-150 hover:bg-surface-hover"
        >
          <component :is="linkIcon(link)" :size="16" :stroke-width="1.75" aria-hidden="true" />
          <span class="shrink-0">{{ link.label }}</span>
          <span class="min-w-0 flex-1 truncate text-xs text-muted">{{ shortUrl(link.url) }}</span>
        </a>
      </nav>

      <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <template v-for="row in facts" :key="row.label">
          <dt class="text-muted">{{ row.label }}</dt>
          <dd :class="['min-w-0 break-words', row.mono ? 'font-mono text-[13px]' : '']">
            {{ row.value }}
          </dd>
        </template>
      </dl>

      <!-- Lo que incluye, si se puede saber sin instalarlo. -->
      <section class="flex flex-col gap-3" :aria-label="t('Qué incluye')">
        <h3 class="text-xs font-medium text-muted">{{ t('Qué incluye') }}</h3>
        <div
          v-if="!inventory && !inventoryError"
          class="h-16 animate-pulse rounded-item bg-surface-hover"
          aria-busy="true"
        />
        <p v-else-if="inventoryError" class="text-sm text-danger">{{ inventoryError }}</p>
        <p v-else-if="inventory && !inventory.known" class="text-sm text-muted">
          {{ t('No se puede saber qué incluye hasta instalarlo.') }}
        </p>
        <p v-else-if="groups.length === 0 && !inventory?.lsp" class="text-sm text-muted">
          {{ t('Este plugin no declara comandos, skills, agentes, hooks ni servidores MCP.') }}
        </p>
        <template v-else>
          <div v-for="g in groups" :key="g.label" class="flex flex-col gap-1">
            <h4
              :class="[
                'flex items-center gap-1.5 text-sm font-medium',
                g.risky ? 'text-warning' : ''
              ]"
            >
              <CircleAlert v-if="g.risky" :size="14" :stroke-width="1.75" aria-hidden="true" />
              {{ g.label }}
              <span class="text-xs text-muted tabular-nums">({{ g.items.length }})</span>
            </h4>
            <ul class="flex flex-wrap gap-1">
              <li
                v-for="item in g.items"
                :key="item"
                class="max-w-full truncate rounded-item bg-surface-hover px-1.5 py-0.5 font-mono text-xs"
              >
                {{ item }}
              </li>
            </ul>
          </div>
          <p v-if="inventory?.lsp" class="text-sm">
            {{ t('Incluye servidores de lenguaje (LSP).') }}
          </p>
        </template>
      </section>

      <!-- De dónde se instala. -->
      <section class="flex flex-col gap-2" :aria-label="t('Origen')">
        <h3 class="text-xs font-medium text-muted">{{ t('Origen') }}</h3>
        <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <template v-for="row in source" :key="row.label">
            <dt class="text-muted">{{ row.label }}</dt>
            <dd :class="['min-w-0 break-all', row.mono ? 'font-mono text-[13px]' : '']">
              {{ row.value }}
            </dd>
          </template>
        </dl>
      </section>
    </div>
  </aside>
</template>

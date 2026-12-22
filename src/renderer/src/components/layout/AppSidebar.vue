<script setup lang="ts">
import { t } from '../../i18n'
import {
  Activity,
  Download,
  FolderPen,
  FolderPlus,
  Gauge,
  FolderSearch,
  Monitor,
  PanelLeftClose,
  PanelLeftOpen,
  Puzzle,
  Search,
  Settings,
  SquarePen,
  SquareTerminal
} from 'lucide-vue-next'
import { computed, onBeforeUnmount, ref } from 'vue'
import type { ProjectView } from '../../../../shared/projects'
import logo from '../../assets/logo.png'
import { effectiveSidebarWidth } from '../../lib/sidebar-width'
import { useProjectsStore } from '../../stores/projects'
import { useSearchStore } from '../../stores/search'
import { useUiStore } from '../../stores/ui'
import { useUpdateStore } from '../../stores/update'
import DiscoverProjectsDialog from '../projects/DiscoverProjectsDialog.vue'
import ProjectEditDialog from '../projects/ProjectEditDialog.vue'
import ProjectMenu from '../projects/ProjectMenu.vue'
import ProjectRelocateDialog from '../projects/ProjectRelocateDialog.vue'
import ProjectPicker from '../projects/ProjectPicker.vue'
import SessionList from '../sessions/SessionList.vue'
import ConfirmDialog from '../ui/ConfirmDialog.vue'
import IconButton from '../ui/IconButton.vue'
import ThemeToggle from '../ui/ThemeToggle.vue'
import SidebarItem from './SidebarItem.vue'
import SidebarResizer from './SidebarResizer.vue'

const ui = useUiStore()
const search = useSearchStore()
const projects = useProjectsStore()
const update = useUpdateStore()
/** Versión descargada que espera a reiniciar. */
const readyVersion = computed(() =>
  update.status.state === 'ready' ? update.status.version : null
)

/** Ancho de la ventana: el pintado se ajusta a ella sin tocar el guardado. */
const windowWidth = ref(window.innerWidth)
function onWindowResize(): void {
  windowWidth.value = window.innerWidth
}
window.addEventListener('resize', onWindowResize)
onBeforeUnmount(() => window.removeEventListener('resize', onWindowResize))

/** Ancho provisional mientras se arrastra el asa. */
const dragWidth = ref<number | null>(null)
const shownWidth = computed(() =>
  effectiveSidebarWidth(dragWidth.value ?? ui.sidebarWidth, windowWidth.value)
)
const maxWidth = computed(() => effectiveSidebarWidth(Infinity, windowWidth.value))

const discoverOpen = ref(false)
const removing = ref<ProjectView | null>(null)
const confirmOpen = ref(false)

function askRemove(project: ProjectView): void {
  removing.value = project
  confirmOpen.value = true
}

/** Acceso directo cuando la carpeta del proyecto activo ya no existe. */
async function relocateActive(): Promise<void> {
  if (!projects.active) return
  const outcome = await projects.askRelocate(projects.active)
  if (outcome === 'unchanged') ui.toast(t('El proyecto ya usa esa carpeta.'))
  else if (typeof outcome === 'object') ui.toast(outcome.error, { tone: 'danger' })
}

async function confirmRemove(): Promise<void> {
  if (removing.value) await projects.remove(removing.value.id)
  removing.value = null
}
</script>

<template>
  <!-- Ancho elegido desplegada, riel de 56 px plegada. Plegada, cada bloque mide ya 56 px
       para que los iconos no se recoloquen mientras se anima el ancho. Al arrastrar el asa
       no hay transición: el ancho sigue al puntero. -->
  <aside
    :class="[
      'app-sidebar relative flex h-full shrink-0 flex-col overflow-hidden bg-bg-sidebar',
      dragWidth === null ? 'transition-[width] duration-200' : '',
      ui.sidebarCollapsed ? 'w-14' : 'w-[var(--sidebar-width)]'
    ]"
    :style="{ '--sidebar-width': `${shownWidth}px` }"
    :aria-label="t('Barra lateral')"
  >
    <!-- Cabecera: también sirve para arrastrar la ventana. -->
    <div
      :class="[
        'drag-region flex h-12 shrink-0 items-center gap-2 px-3',
        ui.sidebarCollapsed ? 'w-14 justify-center' : ''
      ]"
    >
      <IconButton
        :icon="ui.sidebarCollapsed ? PanelLeftOpen : PanelLeftClose"
        :label="ui.sidebarCollapsed ? t('Desplegar barra lateral') : t('Plegar barra lateral')"
        :aria-expanded="!ui.sidebarCollapsed"
        @click="ui.toggleSidebar()"
      />
      <span v-if="!ui.sidebarCollapsed" class="flex min-w-0 items-center gap-2">
        <img :src="logo" alt="" class="size-6 shrink-0 select-none" draggable="false" />
        <span class="truncate font-serif text-lg">OpenClod</span>
      </span>
    </div>

    <nav
      :class="['flex shrink-0 flex-col gap-0.5 px-3 pb-2', ui.sidebarCollapsed ? 'w-14' : '']"
      :aria-label="t('Acciones')"
    >
      <SidebarItem
        :label="t('Nueva sesión')"
        :icon="SquarePen"
        to="/"
        :collapsed="ui.sidebarCollapsed"
      />
      <SidebarItem
        :label="t('Buscar')"
        :icon="Search"
        :collapsed="ui.sidebarCollapsed"
        :title="t('Buscar (Ctrl+K)')"
        @click="search.open = true"
      />
      <SidebarItem
        :label="t('Uso')"
        :icon="Gauge"
        to="/uso"
        :collapsed="ui.sidebarCollapsed"
        :title="t('Uso (Ctrl+U)')"
      />
      <SidebarItem
        :label="t('Terminal')"
        :icon="SquareTerminal"
        to="/terminal"
        :collapsed="ui.sidebarCollapsed"
        :title="t('Terminal (Ctrl+`)')"
      />
    </nav>

    <!-- Proyecto activo. En el riel solo se ve su icono, que despliega la barra. -->
    <div :class="['flex shrink-0 items-center gap-1 px-3 pb-1', ui.sidebarCollapsed ? 'w-14' : '']">
      <div class="min-w-0 flex-1">
        <ProjectPicker
          :collapsed="ui.sidebarCollapsed"
          @discover="discoverOpen = true"
          @remove="askRemove"
        />
      </div>
      <button
        v-if="!ui.sidebarCollapsed && projects.active?.missing"
        type="button"
        :aria-label="t('Cambiar carpeta…')"
        :title="t('Cambiar carpeta…')"
        class="no-drag inline-flex size-8 shrink-0 items-center justify-center rounded-item text-warning transition-colors duration-150 hover:bg-surface-hover"
        @click="relocateActive"
      >
        <FolderPen :size="18" :stroke-width="1.75" />
      </button>
      <!-- También sin carpeta: sus Ajustes permiten restablecerla. -->
      <ProjectMenu v-if="!ui.sidebarCollapsed && projects.active" />
    </div>

    <div
      v-if="!ui.sidebarCollapsed"
      class="min-h-0 flex-1 overflow-y-auto px-3 pb-3 [scrollbar-gutter:stable]"
    >
      <!-- Sin proyecto activo. -->
      <section
        v-if="projects.loaded && !projects.active"
        class="mt-4 flex flex-col gap-1"
        :aria-label="t('Sin proyectos')"
      >
        <p class="mb-1 px-2 text-muted">
          {{
            t(
              'Usa Mi PC para consultas sobre tu ordenador, importa una carpeta de proyecto o elige entre las que ya usaste con Claude Code.'
            )
          }}
        </p>
        <button
          v-if="projects.computer"
          type="button"
          class="flex h-8 items-center gap-2 rounded-item px-2 transition-colors duration-150 hover:bg-surface-hover"
          @click="projects.select(projects.computer.id)"
        >
          <Monitor :size="16" :stroke-width="1.75" /> {{ projects.computer.name }}
        </button>
        <button
          type="button"
          class="flex h-8 items-center gap-2 rounded-item px-2 transition-colors duration-150 hover:bg-surface-hover"
          @click="projects.importFolder()"
        >
          <FolderPlus :size="16" :stroke-width="1.75" /> {{ t('Importar carpeta') }}
        </button>
        <button
          type="button"
          class="flex h-8 items-center gap-2 rounded-item px-2 transition-colors duration-150 hover:bg-surface-hover"
          @click="discoverOpen = true"
        >
          <FolderSearch :size="16" :stroke-width="1.75" /> {{ t('Descubrir proyectos') }}
        </button>
        <p v-if="projects.error" class="px-2 text-sm text-danger" role="alert">
          {{ projects.error }}
        </p>
      </section>

      <SessionList v-else-if="projects.active" />
    </div>
    <div v-else class="flex-1" />

    <!-- Pie: diagnóstico, plugins, ajustes y tema. -->
    <footer
      :class="[
        'flex shrink-0 gap-2 px-3 py-3',
        ui.sidebarCollapsed ? 'w-14 flex-col items-center' : 'items-center'
      ]"
    >
      <button
        v-if="readyVersion"
        type="button"
        :title="t('Reiniciar para actualizar a la {version}', { version: readyVersion })"
        :aria-label="t('Reiniciar para actualizar a la {version}', { version: readyVersion })"
        class="btn-primary inline-flex size-8 shrink-0 items-center justify-center rounded-item bg-accent text-on-accent transition-colors duration-150 hover:bg-accent-hover"
        @click="update.install()"
      >
        <Download :size="18" :stroke-width="1.75" />
      </button>
      <SidebarItem
        v-if="ui.sidebarCollapsed"
        :label="t('Diagnóstico')"
        :icon="Activity"
        to="/diagnostico"
        collapsed
      />
      <RouterLink
        v-else
        to="/diagnostico"
        :title="t('Diagnóstico')"
        :aria-label="t('Diagnóstico')"
        class="inline-flex size-8 shrink-0 items-center justify-center rounded-item text-muted transition-colors duration-150 hover:bg-surface-hover hover:text-text aria-[current=page]:bg-surface-hover aria-[current=page]:text-text"
      >
        <Activity :size="18" :stroke-width="1.75" />
      </RouterLink>
      <SidebarItem
        v-if="ui.sidebarCollapsed"
        :label="t('Plugins')"
        :icon="Puzzle"
        to="/plugins"
        collapsed
      />
      <RouterLink
        v-else
        to="/plugins"
        :title="t('Plugins')"
        :aria-label="t('Plugins')"
        class="inline-flex size-8 shrink-0 items-center justify-center rounded-item text-muted transition-colors duration-150 hover:bg-surface-hover hover:text-text aria-[current=page]:bg-surface-hover aria-[current=page]:text-text"
      >
        <Puzzle :size="18" :stroke-width="1.75" />
      </RouterLink>
      <SidebarItem
        v-if="ui.sidebarCollapsed"
        :label="t('Ajustes')"
        :icon="Settings"
        to="/ajustes"
        collapsed
      />
      <RouterLink
        v-else
        to="/ajustes"
        :title="t('Ajustes (Ctrl+,)')"
        :aria-label="t('Ajustes')"
        class="inline-flex size-8 shrink-0 items-center justify-center rounded-item text-muted transition-colors duration-150 hover:bg-surface-hover hover:text-text aria-[current=page]:bg-surface-hover aria-[current=page]:text-text"
      >
        <Settings :size="18" :stroke-width="1.75" />
      </RouterLink>
      <ThemeToggle :vertical="ui.sidebarCollapsed" />
    </footer>

    <DiscoverProjectsDialog v-model:open="discoverOpen" />
    <ConfirmDialog
      v-model:open="confirmOpen"
      :title="t('¿Quitar «{name}» de OpenClod?', { name: removing?.name ?? '' })"
      :description="t('No se borra nada de la carpeta ni de las sesiones de Claude Code.')"
      :confirm-label="t('Quitar')"
      @confirm="confirmRemove"
    />
    <ProjectEditDialog />
    <ProjectRelocateDialog />
    <SidebarResizer
      v-if="!ui.sidebarCollapsed"
      :width="shownWidth"
      :max="maxWidth"
      @preview="dragWidth = $event"
    />
  </aside>
</template>

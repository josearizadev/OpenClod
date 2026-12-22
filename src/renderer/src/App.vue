<script setup lang="ts">
import { t } from './i18n'
import { TooltipProvider } from 'reka-ui'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { CloseRequest } from '../../shared/chat'
import AppSidebar from './components/layout/AppSidebar.vue'
import MainHeader from './components/layout/MainHeader.vue'
import SessionTabs from './components/layout/SessionTabs.vue'
import SearchDialog from './components/search/SearchDialog.vue'
import RenameSessionDialog from './components/sessions/RenameSessionDialog.vue'
import TrashSessionsDialog from './components/sessions/TrashSessionsDialog.vue'
import MoveSessionsDialog from './components/sessions/MoveSessionsDialog.vue'
import SessionLookDialog from './components/sessions/SessionLookDialog.vue'
import SessionTagsDialog from './components/sessions/SessionTagsDialog.vue'
import FolderDialog from './components/sessions/FolderDialog.vue'
import FolderRemoveDialog from './components/sessions/FolderRemoveDialog.vue'
import RemoveSelectionDialog from './components/sessions/RemoveSelectionDialog.vue'
import NewSpecFolderDialog from './components/spec/NewSpecFolderDialog.vue'
import AboutDialog from './components/ui/AboutDialog.vue'
import UpdateDialog from './components/ui/UpdateDialog.vue'
import AppToast from './components/ui/AppToast.vue'
import EditContextMenu from './components/ui/EditContextMenu.vue'
import type { AppCommand } from '../../shared/types'
import ConfirmDialog from './components/ui/ConfirmDialog.vue'
import Expand from './components/ui/Expand.vue'
import DelineantePanel from './components/delineante/DelineantePanel.vue'
import WelcomeScreen from './components/welcome/WelcomeScreen.vue'
import { useShortcut } from './composables/useShortcut'
import { useLiquidGlass } from './composables/useLiquidGlass'
import { useSpotlight } from './composables/useSpotlight'
import { useChatStore } from './stores/chat'
import { useGitStore } from './stores/git'
import { useTerminalStore } from './stores/terminal'
import { useProjectsStore } from './stores/projects'
import { useSearchStore } from './stores/search'
import { useSessionsStore } from './stores/sessions'
import { useTabsStore } from './stores/tabs'
import { useUiStore } from './stores/ui'
import { useUpdateStore } from './stores/update'
import { useSpecStore } from './stores/spec'
import { useDelineanteStore } from './stores/delineante'
import { usePaulaStore } from './stores/paula'
import { useUsageStore } from './stores/usage'

const route = useRoute()
const ui = useUiStore()
useSpotlight()
useLiquidGlass()
const title = computed(() => ui.pageTitle ?? route.meta.title ?? 'OpenClod')

const projects = useProjectsStore()
const sessions = useSessionsStore()
const chat = useChatStore()

/**
 * Vista de incógnito (la sesión nueva con el fantasma o una sesión de incógnito): el marco pasa
 * a oscuro y el contenido queda como una tarjeta, como en la app de Claude. La barra lateral
 * sigue a la vista con sus proyectos.
 */
const incognito = computed(
  () =>
    (route.name === 'home' && ui.incognitoNext) ||
    (route.name === 'session' && chat.isIncognito(String(route.params['id'] ?? '')))
)
watch(incognito, (on) => void window.api.system.setIncognitoFrame(on))
const frameTitle = computed(() =>
  incognito.value && route.name === 'home' ? t('Incógnito') : title.value
)

// Una sola suscripción a `index:updated` y otra a `chat:event` para toda la
// app: así se siguen todas las sesiones de chat aunque no se vean.
let unsubscribe: (() => void) | null = null
let unsubscribeChat: (() => void) | null = null
let unsubscribeClose: (() => void) | null = null
let unsubscribeLimits: (() => void) | null = null
let unsubscribeUpdate: (() => void) | null = null
const usage = useUsageStore()
const update = useUpdateStore()
const spec = useSpecStore()
let unsubscribeSpec: (() => void) | null = null
const delineante = useDelineanteStore()
const paula = usePaulaStore()
let unsubscribeDelineante: (() => void) | null = null
let unsubscribePaula: (() => void) | null = null

/** Por debajo de 880 px el panel del Delineante se superpone, como el de Archivos. */
const row = ref<HTMLElement | null>(null)
const overlay = ref(false)
let rowObserver: ResizeObserver | null = null
watch(row, (el) => {
  rowObserver?.disconnect()
  if (!el) return
  rowObserver = new ResizeObserver(() => (overlay.value = el.clientWidth < 560 + 320))
  rowObserver.observe(el)
})

/** Cerrar con sesiones trabajando o esperando permiso pide confirmación. */
const closing = ref<CloseRequest | null>(null)
const closeOpen = computed({
  get: () => closing.value !== null,
  set: (open: boolean) => {
    if (!open) closing.value = null
  }
})
const closeText = computed(() => {
  const c = closing.value
  if (!c) return ''
  const parts: string[] = []
  if (c.working)
    parts.push(
      c.working === 1 ? t('1 sesión trabajando') : t('{n} sesiones trabajando', { n: c.working })
    )
  if (c.waiting)
    parts.push(
      c.waiting === 1
        ? t('1 sesión esperando permiso')
        : t('{n} sesiones esperando permiso', { n: c.waiting })
    )
  if (c.terminals)
    parts.push(
      c.terminals === 1 ? t('1 terminal abierta') : t('{n} terminales abiertas', { n: c.terminals })
    )
  if (c.delineante) parts.push(t('1 encargo de Paula en marcha'))
  const list = parts.join(` ${t('y')} `)
  return c.restart
    ? t(
        'Hay {list}. Al reiniciar se detendrán; las sesiones podrás continuarlas cuando se abra la versión nueva.',
        { list }
      )
    : t(
        'Hay {list}. Al salir se detendrán; las sesiones podrás continuarlas al volver a abrir la app.',
        { list }
      )
})

function quit(): void {
  void window.api.app.quit(closing.value?.restart ?? false)
}

const router = useRouter()

// Pestañas: cada navegación cae en la suya; `Ctrl+W` cierra y `Ctrl+(Mayús+)Tab` cambia.
const tabs = useTabsStore()
// `Ctrl+N`: sesión nueva (en su pestaña).
useShortcut('ctrl+n', () => tabs.openNew())
// Con el nombre: antes de resolver la primera ruta, `fullPath` ya es `/` pero sin nombre.
watch(
  () => [route.name, route.fullPath],
  () => tabs.syncRoute(route),
  { immediate: true }
)
useShortcut('ctrl+w', () => tabs.closeActive())
useShortcut('ctrl+tab', () => tabs.cycle(1))
useShortcut('ctrl+shift+tab', () => tabs.cycle(-1))
// `Ctrl+Mayús+RePág/AvPág`: mueve la pestaña activa.
useShortcut('ctrl+shift+pageup', () => tabs.shift(-1))
useShortcut('ctrl+shift+pagedown', () => tabs.shift(1))
// `Ctrl+K`: búsqueda global, también con el foco en el compositor.
const search = useSearchStore()
useShortcut('ctrl+k', () => (search.open = true))
// `Ctrl+U`: vista Uso.
useShortcut('ctrl+u', () => void router.push('/uso'))
// `Ctrl+,`: Ajustes.
useShortcut('ctrl+,', () => void router.push('/ajustes'))

// `Ctrl+`` (la tecla a la izquierda del 1, sea cual sea su carácter): Terminal.
const onTerminalKey = (event: KeyboardEvent): void => {
  if (!event.ctrlKey || event.shiftKey || event.altKey || event.code !== 'Backquote') return
  event.preventDefault()
  void router.push('/terminal')
}
const terminal = useTerminalStore()
const resumeOpen = computed({
  get: () => terminal.confirmResume !== null,
  set: (open: boolean) => {
    if (!open) terminal.confirmResume = null
  }
})
function confirmResume(): void {
  const id = terminal.confirmResume
  terminal.confirmResume = null
  if (id) void terminal.resume(id, true)
}

let unsubscribeCommand: (() => void) | null = null
function runCommand(command: AppCommand): void {
  switch (command) {
    case 'new-session':
      return tabs.openNew()
    case 'open-project':
      return void projects.importFolder()
    case 'search':
      search.open = true
      return
    case 'usage':
      return void router.push('/uso')
    case 'terminal':
      return void router.push('/terminal')
    case 'settings':
      return void router.push('/ajustes')
    case 'diagnostics':
      return void router.push('/diagnostico')
    case 'about':
      ui.aboutOpen = true
      return
  }
}

// Git se refresca al volver el foco y tras cada pasada con cambios.
const git = useGitStore()
let unsubscribeNavigate: (() => void) | null = null
let unsubscribeOpened: (() => void) | null = null
const onFocus = (): void => git.refresh()

onMounted(() => {
  unsubscribeClose = window.api.app.onCloseRequest((request) => (closing.value = request))
  // Notificación pulsada.
  unsubscribeNavigate = window.api.app.onNavigate(({ path }) => {
    if (path.startsWith('/')) void router.push(path)
  })
  // Menú nativo y bandeja: lo mismo que los atajos.
  unsubscribeCommand = window.api.app.onCommand(({ command }) => runCommand(command))
  // «Abrir en OpenClod» desde el Explorador: el main ya lo importó y lo dejó activo.
  unsubscribeOpened = window.api.app.onOpenedProject(() => {
    void projects.load().then(() => tabs.openNew())
  })
  window.addEventListener('focus', onFocus)
  window.addEventListener('keydown', onTerminalKey)
  unsubscribe = window.api.index.onUpdated((event) => {
    sessions.onIndexUpdated(event)
    if (event.changed) tabs.refreshTitles()
    usage.onIndexUpdated(event.changed)
    if (event.changed) git.refresh()
  })
  void usage.init().then((off) => (unsubscribeLimits = off))
  void sessions.loadStatus()
  void projects.load().then(() => tabs.refreshTitles())
  void chat.init().then((off) => (unsubscribeChat = off))
  void update.init().then((off) => (unsubscribeUpdate = off))
  unsubscribeSpec = spec.init()
  unsubscribeDelineante = delineante.init()
  unsubscribePaula = paula.init()
})
onBeforeUnmount(() => {
  unsubscribe?.()
  unsubscribeChat?.()
  unsubscribeClose?.()
  unsubscribeLimits?.()
  unsubscribeUpdate?.()
  unsubscribeSpec?.()
  unsubscribeDelineante?.()
  unsubscribePaula?.()
  rowObserver?.disconnect()
  unsubscribeNavigate?.()
  unsubscribeCommand?.()
  unsubscribeOpened?.()
  window.removeEventListener('focus', onFocus)
  window.removeEventListener('keydown', onTerminalKey)
})
</script>

<template>
  <TooltipProvider>
    <!-- Hasta leer los ajustes no se sabe si toca la bienvenida: no se pinta nada. -->
    <div v-if="!ui.settingsLoaded" class="h-full bg-bg" />
    <WelcomeScreen v-else-if="!ui.welcomed" />
    <div v-else class="flex h-full overflow-hidden" :class="incognito ? 'bg-incognito-frame' : ''">
      <AppSidebar :class="incognito ? 'incognito text-text' : ''" />
      <div class="flex min-w-0 flex-1 flex-col" :class="incognito ? '' : 'bg-bg'">
        <MainHeader :title="frameTitle" :class="incognito ? 'incognito text-text' : ''" />
        <SessionTabs :class="incognito ? 'incognito text-text' : ''" />
        <div ref="row" class="relative flex min-h-0 flex-1">
          <!-- `relative`: lo posicionado dentro (p. ej. tablas `sr-only`) se queda en este scroll. -->
          <main
            class="relative min-h-0 min-w-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]"
            :class="incognito ? 'mr-2 mb-2 rounded-dialog bg-bg' : ''"
          >
            <RouterView v-slot="{ Component, route: view }">
              <Transition name="oc-view" mode="out-in">
                <component
                  :is="Component"
                  :key="`${String(view.name)}:${view.params['id'] ?? ''}`"
                />
              </Transition>
            </RouterView>
          </main>
          <Expand axis="x" from="translateX(12px)">
            <DelineantePanel
              v-if="ui.paulaEnabled && delineante.panelOpen"
              :class="
                overlay ? 'right-panel-overlay absolute inset-y-0 right-0 z-20 shadow-float' : ''
              "
              @close="ui.setRightPanel(null)"
            />
          </Expand>
        </div>
      </div>
    </div>
    <RenameSessionDialog />
    <TrashSessionsDialog />
    <MoveSessionsDialog />
    <SessionLookDialog />
    <SessionTagsDialog />
    <FolderDialog />
    <FolderRemoveDialog />
    <RemoveSelectionDialog />
    <NewSpecFolderDialog />
    <SearchDialog />
    <AppToast />
    <EditContextMenu />
    <AboutDialog v-model:open="ui.aboutOpen" />
    <UpdateDialog />
    <ConfirmDialog
      v-model:open="resumeOpen"
      :title="t('¿Continuar en la terminal?')"
      :description="
        t(
          'La sesión está abierta en la app; escribir en los dos sitios a la vez mezclaría los mensajes. Se cerrará el chat de la app y se abrirá con claude --resume.'
        )
      "
      :confirm-label="t('Cerrar el chat y abrir')"
      @confirm="confirmResume"
    />
    <ConfirmDialog
      v-model:open="closeOpen"
      :title="closing?.restart ? t('¿Reiniciar para actualizar?') : t('¿Salir de OpenClod?')"
      :description="closeText"
      :confirm-label="closing?.restart ? t('Reiniciar') : t('Salir')"
      danger
      @confirm="quit"
    />
  </TooltipProvider>
</template>

import type { SearchScope } from '../../../shared/search'
import type { Language } from '../../../shared/i18n'
import type { SddRole } from '../../../shared/spec'
import { paulaActive } from '../../../shared/local-ai'
import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import {
  DEFAULT_CHAT_SETTINGS,
  DEFAULT_NOTIFICATIONS,
  DEFAULT_TERMINAL,
  DEFAULT_VIEWER,
  type ChatSettings,
  type NotificationSettings,
  type RightPanel,
  type Settings,
  type TerminalSettings,
  type WindowSettings,
  type Skin,
  type Theme,
  type Viewer
} from '../../../shared/types'
import { clampSidebarWidth, parseSidebarWidth } from '../lib/sidebar-width'

/** Aviso breve abajo a la derecha (`AppToast`). */
export interface Toast {
  id: number
  text: string
  tone?: 'danger'
  action?: { label: string; run: () => void }
}

const SIDEBAR_KEY = 'bitacora.sidebarCollapsed'

// localStorage puede fallar (almacenamiento bloqueado): la preferencia es solo una comodidad.
function readSidebarCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_KEY) === 'true'
  } catch {
    return false
  }
}

function writeSidebarCollapsed(collapsed: boolean): void {
  try {
    localStorage.setItem(SIDEBAR_KEY, String(collapsed))
  } catch {
    // Sin persistencia: la barra vuelve a su estado por defecto al reiniciar.
  }
}

const SIDEBAR_WIDTH_KEY = 'bitacora.sidebarWidth'

function readSidebarWidth(): number {
  try {
    return parseSidebarWidth(localStorage.getItem(SIDEBAR_WIDTH_KEY))
  } catch {
    return parseSidebarWidth(null)
  }
}

function writeSidebarWidth(width: number): void {
  try {
    localStorage.setItem(SIDEBAR_WIDTH_KEY, String(width))
  } catch {
    // Sin persistencia: la barra vuelve a su ancho por defecto al reiniciar.
  }
}

const SKIN_KEY = 'openclod.skin'

/**
 * Copia del tema en `localStorage`: se lee de forma síncrona al crear el store, así el primer
 * pintado ya sale con el tema bueno. La fuente de verdad sigue siendo `state.json`.
 */
function readSkinMirror(): Skin {
  try {
    const saved = localStorage.getItem(SKIN_KEY)
    // `neon`: nombre de Liquid Glass en su primera versión.
    return saved === 'glass' || saved === 'neon' ? 'glass' : 'classic'
  } catch {
    return 'classic'
  }
}

function writeSkinMirror(skin: Skin): void {
  try {
    localStorage.setItem(SKIN_KEY, skin)
  } catch {
    // Sin copia: al arrancar se pinta un instante con Clásico hasta leer los ajustes.
  }
}

const SECTIONS_KEY = 'openclod.lista.secciones'

/** Secciones de la lista de sesiones que se pueden plegar (`status:none` = «Sin estado»). */
export type ListSectionId = 'favorites' | 'folders' | 'sessions' | `status:${string}`
type FoldedSections = Record<string, Partial<Record<ListSectionId, true>>>

function readFoldedSections(): FoldedSections {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(SECTIONS_KEY) ?? '{}')
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as FoldedSections) : {}
  } catch {
    return {}
  }
}

/**
 * Estado de la interfaz. La preferencia de tema vive en el main (`state.json`) y
 * se aplica con `nativeTheme.themeSource`; el renderer solo observa `prefers-color-scheme`,
 * que ya refleja esa elección, y pone o quita `.dark` en `<html>`.
 * El plegado y el ancho de la barra lateral, y las secciones plegadas de la lista, se guardan en
 * `localStorage`.
 */
export const useUiStore = defineStore('ui', () => {
  const media = window.matchMedia('(prefers-color-scheme: dark)')
  const theme = ref<Theme>('system')
  const isDark = ref(media.matches)

  media.addEventListener('change', (event) => {
    isDark.value = event.matches
  })
  // `immediate`: la clase se pone al crear el store, antes de montar la app.
  watch(isDark, (dark) => document.documentElement.classList.toggle('dark', dark), {
    immediate: true
  })

  /** Tema de la app («Tema» en Ajustes): se refleja en `<html data-skin>`. */
  const skin = ref<Skin>(readSkinMirror())
  watch(
    skin,
    (next) => {
      document.documentElement.dataset['skin'] = next
      writeSkinMirror(next)
    },
    { immediate: true }
  )

  /** Idioma elegido (`system` = el del sistema) y bienvenida ya vista. */
  const language = ref<Language>('system')
  const welcomed = ref(true)
  /** Los ajustes ya se leyeron: hasta entonces no se sabe si toca la bienvenida. */
  const settingsLoaded = ref(false)

  async function loadSettings(): Promise<void> {
    const result = await window.api.settings.get()
    settingsLoaded.value = true
    if (result.ok) {
      language.value = result.data.language
      welcomed.value = result.data.welcomed
      theme.value = result.data.theme
      skin.value = result.data.skin
      viewer.value = result.data.viewer
      chat.value = result.data.chat
      searchScope.value = result.data.search.scope
      notifications.value = result.data.notifications
      terminal.value = result.data.terminal
      windowSettings.value = result.data.window
      paula.value = result.data.paula
    } else console.error('No se pudieron leer los ajustes:', result.error.message)
  }

  /** Filtros del visor: preferencia de la app, guardada en `state.json`. */
  const viewer = ref<Viewer>({ ...DEFAULT_VIEWER })

  async function setViewer(patch: Partial<Viewer>): Promise<void> {
    const previous = viewer.value
    const next: Viewer = { ...previous, ...patch }
    viewer.value = next
    // Objeto plano: un proxy reactivo no se puede clonar por IPC.
    const result = await window.api.settings.set({
      viewer: { tools: next.tools, thinking: next.thinking, internal: next.internal }
    })
    if (!result.ok) {
      viewer.value = previous
      console.error('No se pudieron guardar los filtros:', result.error.message)
    }
  }

  /** Preferencias del chat: valores para las sesiones nuevas. */
  const chat = ref<ChatSettings>({ ...DEFAULT_CHAT_SETTINGS })

  async function setChat(patch: Partial<ChatSettings>): Promise<void> {
    const previous = chat.value
    const next: ChatSettings = { ...previous, ...patch }
    chat.value = next
    const result = await window.api.settings.set({
      chat: { model: next.model, permissionMode: next.permissionMode, rightPanel: next.rightPanel }
    })
    if (!result.ok) {
      chat.value = previous
      console.error('No se pudieron guardar las preferencias del chat:', result.error.message)
    }
  }

  /** Panel derecho abierto: Archivos o el Delineante, nunca los dos a la vez. */
  const rightPanel = computed(() => chat.value.rightPanel)
  function setRightPanel(panel: RightPanel | null): void {
    if (chat.value.rightPanel !== panel) void setChat({ rightPanel: panel })
  }
  /** Abre `panel`, o lo cierra si ya estaba abierto. */
  function toggleRightPanel(panel: RightPanel): void {
    setRightPanel(chat.value.rightPanel === panel ? null : panel)
  }

  async function setTheme(next: Theme): Promise<void> {
    const previous = theme.value
    theme.value = next
    const result = await window.api.settings.set({ theme: next })
    if (result.ok) theme.value = result.data.theme
    else {
      theme.value = previous
      console.error('No se pudo guardar el tema:', result.error.message)
    }
  }

  async function setSkin(next: Skin): Promise<void> {
    const previous = skin.value
    skin.value = next
    const result = await window.api.settings.set({ skin: next })
    if (result.ok) skin.value = result.data.skin
    else {
      skin.value = previous
      console.error('No se pudo guardar el tema:', result.error.message)
    }
  }

  /** Ámbito de la búsqueda global: se recuerda entre ejecuciones. */
  const searchScope = ref<SearchScope>('project')
  async function setSearchScope(next: SearchScope): Promise<void> {
    searchScope.value = next
    const result = await window.api.settings.set({ search: { scope: next } })
    if (!result.ok) console.error('No se pudo guardar el ámbito de búsqueda:', result.error.message)
  }

  /** Notificaciones del sistema. */
  const notifications = ref<NotificationSettings>({ ...DEFAULT_NOTIFICATIONS })
  async function setNotifications(patch: Partial<NotificationSettings>): Promise<void> {
    const previous = notifications.value
    notifications.value = { ...previous, ...patch }
    const result = await window.api.settings.set({ notifications: { ...notifications.value } })
    if (result.ok) notifications.value = result.data.notifications
    else {
      notifications.value = previous
      console.error('No se pudieron guardar las notificaciones:', result.error.message)
    }
  }

  /** Terminal de respaldo: shell, tamaño de letra y lector de pantalla. */
  const terminal = ref<TerminalSettings>({ ...DEFAULT_TERMINAL })
  async function setTerminal(patch: Partial<TerminalSettings>): Promise<void> {
    const previous = terminal.value
    terminal.value = { ...previous, ...patch }
    const result = await window.api.settings.set({ terminal: { ...terminal.value } })
    if (result.ok) terminal.value = result.data.terminal
    else {
      terminal.value = previous
      console.error('No se pudieron guardar los ajustes de la terminal:', result.error.message)
    }
  }

  /** Paula (IA local): oculta en toda la app mientras esté desactivada. */
  const paula = ref<Settings['paula']>({ enabled: false })
  const paulaEnabled = computed(() => paulaActive({ paula: paula.value }))
  async function setPaulaEnabled(enabled: boolean): Promise<boolean> {
    const previous = paula.value
    paula.value = { enabled }
    if (!enabled && chat.value.rightPanel === 'delineante') setRightPanel(null)
    const result = await window.api.settings.set({ paula: { enabled } })
    if (result.ok) paula.value = result.data.paula
    else {
      paula.value = previous
      console.error('No se pudo guardar el ajuste de Paula:', result.error.message)
    }
    return result.ok
  }

  /** Ventana: mantener en la bandeja al cerrar. */
  const windowSettings = ref<WindowSettings>({ closeToTray: false })
  async function setWindow(patch: Partial<WindowSettings>): Promise<void> {
    const previous = windowSettings.value
    windowSettings.value = { ...previous, ...patch }
    const result = await window.api.settings.set({ window: { ...windowSettings.value } })
    if (result.ok) windowSettings.value = result.data.window
    else {
      windowSettings.value = previous
      console.error('No se pudo guardar el ajuste de la ventana:', result.error.message)
    }
  }

  /**
   * Cambiar de idioma recarga la ventana: los textos se fijan al cargar. Los chats y las
   * terminales viven en el main y siguen como estaban.
   */
  async function setLanguage(next: Language): Promise<void> {
    if (next === language.value) return
    const result = await window.api.settings.set({ language: next })
    if (!result.ok) return console.error('No se pudo guardar el idioma:', result.error.message)
    language.value = next
    window.location.reload()
  }

  async function finishWelcome(): Promise<void> {
    welcomed.value = true
    const result = await window.api.settings.set({ welcomed: true })
    if (!result.ok) console.error('No se pudo guardar la bienvenida:', result.error.message)
  }

  /** Diálogo «Acerca de OpenClod». */
  const aboutOpen = ref(false)

  const toastState = ref<Toast | null>(null)
  let toastSeq = 0
  function toast(text: string, options: Omit<Toast, 'id' | 'text'> = {}): void {
    toastState.value = { id: ++toastSeq, text, ...options }
  }

  const sidebarCollapsed = ref(readSidebarCollapsed())
  watch(sidebarCollapsed, writeSidebarCollapsed)

  function toggleSidebar(): void {
    sidebarCollapsed.value = !sidebarCollapsed.value
  }

  /** Ancho elegido de la barra desplegada; el que se pinta lo recorta la ventana. */
  const sidebarWidth = ref(readSidebarWidth())
  function setSidebarWidth(px: number): void {
    sidebarWidth.value = clampSidebarWidth(px, sidebarWidth.value)
    writeSidebarWidth(sidebarWidth.value)
  }

  /** Secciones plegadas de la lista de sesiones, por proyecto. */
  const foldedSections = ref<FoldedSections>(readFoldedSections())

  function isSectionFolded(projectId: string | null, section: ListSectionId): boolean {
    return projectId ? foldedSections.value[projectId]?.[section] === true : false
  }

  function toggleSection(projectId: string | null, section: ListSectionId): void {
    if (!projectId) return
    const current = { ...foldedSections.value[projectId] }
    if (current[section]) delete current[section]
    else current[section] = true
    const next = { ...foldedSections.value }
    if (Object.keys(current).length > 0) next[projectId] = current
    else delete next[projectId]
    foldedSections.value = next
    try {
      localStorage.setItem(SECTIONS_KEY, JSON.stringify(next))
    } catch {
      // Sin persistencia: las secciones vuelven a verse desplegadas al reiniciar.
    }
  }

  /** Título de la cabecera que fija la vista abierta (p. ej. la ficha de una sesión). */
  const pageTitle = ref<string | null>(null)
  /** Fantasma activado en «Nueva sesión»: la próxima sesión será de incógnito. */
  const incognitoNext = ref(false)
  /**
   * Modo SDD de la próxima sesión: planificar (chip «SDD») o una tarea de la spec. Se manda al
   * empezarla y se limpia; también al cambiar de proyecto o, el de una tarea, de carpeta destino.
   */
  const nextSdd = ref<SddRole | null>(null)

  return {
    theme,
    isDark,
    language,
    welcomed,
    settingsLoaded,
    setLanguage,
    finishWelcome,
    loadSettings,
    setTheme,
    skin,
    setSkin,
    viewer,
    setViewer,
    chat,
    setChat,
    rightPanel,
    setRightPanel,
    toggleRightPanel,
    searchScope,
    setSearchScope,
    notifications,
    setNotifications,
    terminal,
    setTerminal,
    windowSettings,
    setWindow,
    paulaEnabled,
    setPaulaEnabled,
    aboutOpen,
    toastState,
    toast,
    sidebarCollapsed,
    toggleSidebar,
    sidebarWidth,
    setSidebarWidth,
    isSectionFolded,
    toggleSection,
    pageTitle,
    incognitoNext,
    nextSdd
  }
})

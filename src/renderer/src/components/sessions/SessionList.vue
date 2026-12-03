<script setup lang="ts">
import { t } from '../../i18n'
import { Archive, FolderPlus } from 'lucide-vue-next'
import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue'
import { LIST_ORDER, visibleOrder } from '../../lib/list-order'
import { draggedSessions, isSessionsDrag, sessionsDrag } from '../../lib/session-drag'
import { activeContent, archivedContent, archivedCount } from '../../lib/sessions-groups'
import { useFoldersStore } from '../../stores/folders'
import { useProjectsStore } from '../../stores/projects'
import { useSelectionStore } from '../../stores/selection'
import { useSessionsStore } from '../../stores/sessions'
import { useUiStore } from '../../stores/ui'
import FolderGroup from './FolderGroup.vue'
import ListSection from './ListSection.vue'
import SessionListItem from './SessionListItem.vue'
import SessionListToolbar from './SessionListToolbar.vue'

/**
 * Sesiones del proyecto activo, en dos vistas («Activas» y «Archivadas») con dos secciones
 * plegables: «Carpetas» y «Sesiones» (favoritas primero y el resto por actividad). Selección como
 * en el Explorador de Windows (`selection.ts`); soltar sesiones en «Sesiones» las saca de su
 * carpeta.
 */
const sessions = useSessionsStore()
const folders = useFoldersStore()
const projects = useProjectsStore()
const selection = useSelectionStore()
const ui = useUiStore()

// La hora de referencia se renueva cada minuto para que «hace 5 min» no se quede viejo.
const now = ref(new Date())
const timer = window.setInterval(() => (now.value = new Date()), 60_000)
onBeforeUnmount(() => window.clearInterval(timer))

const archived = computed(() => archivedCount(sessions.items, folders.items))
const inArchived = computed(() => sessions.view === 'archived')
const content = computed(() =>
  inArchived.value
    ? archivedContent(sessions.items, folders.items)
    : activeContent(sessions.items, folders.items)
)
const sessionCount = computed(
  () => content.value.sessions.favorites.length + content.value.sessions.rest.length
)

// Si «Archivadas» se queda vacía, de vuelta a «Activas» (el control desaparece).
watch(archived, (n) => {
  if (n === 0 && inArchived.value) sessions.view = 'active'
})

const folded = computed(() => ({
  folders: ui.isSectionFolded(projects.activeId, 'folders'),
  sessions: ui.isSectionFolded(projects.activeId, 'sessions')
}))
const order = computed(() => visibleOrder(content.value, folded.value))
provide(LIST_ORDER, order)

// Soltar en «Sesiones»: las que estaban en una carpeta salen de ella.
const overRest = ref(false)
let restDepth = 0
const restTarget = computed(() => !inArchived.value && sessionsDrag.value?.inFolder === true)
function onRestDragEnter(event: DragEvent): void {
  if (inArchived.value || !isSessionsDrag(event)) return
  event.preventDefault()
  restDepth += 1
  overRest.value = true
}
function onRestDragOver(event: DragEvent): void {
  if (inArchived.value || !isSessionsDrag(event)) return
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
}
function onRestDragLeave(): void {
  restDepth = Math.max(0, restDepth - 1)
  if (restDepth === 0) overRest.value = false
}
function onRestDrop(event: DragEvent): void {
  restDepth = 0
  overRest.value = false
  sessionsDrag.value = null
  const ids = draggedSessions(event)
  if (!ids) return
  event.preventDefault()
  const inFolder = ids.filter((id) => sessions.items.find((i) => i.sessionId === id)?.folderId)
  if (inFolder.length > 0) void sessions.setFolderMany(inFolder, null)
}

// Teclas, con el foco en la lista o en ninguna parte (en el compositor o en un diálogo son
// suyas): `Esc` vacía la selección, `Supr` pide eliminar y `Ctrl+A` selecciona todo lo visible.
const root = ref<HTMLElement | null>(null)
function onKeydown(event: KeyboardEvent): void {
  if (event.defaultPrevented) return
  const focus = document.activeElement
  const inList = !!focus && !!root.value?.contains(focus)
  if (focus && focus !== document.body && !inList) return
  if (event.key === 'a' && (event.ctrlKey || event.metaKey) && inList) {
    event.preventDefault()
    selection.all(order.value)
    return
  }
  if (selection.count === 0) return
  if (event.key === 'Escape') {
    event.preventDefault()
    selection.clear()
  } else if (event.key === 'Delete') {
    event.preventDefault()
    selection.askRemove()
  }
}
window.addEventListener('keydown', onKeydown)
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))

// Borde inferior de la barra solo cuando la lista ya se ha desplazado bajo ella.
const sentinel = ref<HTMLElement | null>(null)
const stuck = ref(false)
let observer: IntersectionObserver | null = null
onMounted(() => {
  if (!sentinel.value) return
  observer = new IntersectionObserver(([entry]) => (stuck.value = !entry?.isIntersecting))
  observer.observe(sentinel.value)
})
onBeforeUnmount(() => observer?.disconnect())

const running = computed(() => sessions.status?.running ?? false)
const indexError = computed(() => sessions.status?.ok === false)
const showSkeleton = computed(
  () => sessions.items.length === 0 && !indexError.value && (!sessions.loaded || running.value)
)
const showEmpty = computed(
  () =>
    sessions.loaded &&
    sessions.items.length === 0 &&
    folders.items.length === 0 &&
    !running.value &&
    !indexError.value &&
    !sessions.error
)

// Marca de rendimiento: la primera vez que la lista se pinta con datos.
let painted = false
watch(
  () => sessions.items.length,
  async (length) => {
    if (painted || length === 0) return
    painted = true
    await nextTick()
    requestAnimationFrame(() => performance.mark('bitacora:lista-pintada'))
  },
  { immediate: true }
)

const iconButton =
  'no-drag inline-flex size-6 items-center justify-center rounded-[6px] text-muted transition-colors duration-150 hover:bg-surface-hover hover:text-text'
</script>

<template>
  <section ref="root" :aria-label="t('Sesiones del proyecto')" class="mt-2">
    <div ref="sentinel" class="h-px" aria-hidden="true" />
    <SessionListToolbar :archived="archived" :stuck="stuck" />

    <p v-if="indexError" class="px-2 py-2 text-muted" role="alert">
      {{ t('No se pudo abrir el índice. Más detalles en') }}
      <RouterLink to="/diagnostico" class="text-text underline underline-offset-2">{{
        t('Diagnóstico')
      }}</RouterLink
      >.
    </p>
    <p v-else-if="sessions.error" class="px-2 py-2 text-sm text-danger" role="alert">
      {{ sessions.error }}
    </p>

    <ul v-if="showSkeleton" class="mt-1 flex flex-col gap-0.5" :aria-label="t('Cargando sesiones')">
      <li v-for="n in 3" :key="n" class="flex flex-col gap-1.5 px-2 py-2" aria-hidden="true">
        <span class="h-3 w-4/5 animate-pulse rounded-full bg-surface-hover" />
        <span class="h-2.5 w-1/3 animate-pulse rounded-full bg-surface-hover" />
      </li>
    </ul>

    <p v-else-if="showEmpty" class="px-2 py-2 text-muted">
      {{ t('Este proyecto no tiene sesiones de Claude Code.') }}
    </p>

    <template v-else>
      <p
        v-if="inArchived"
        class="mt-1 flex items-center gap-1.5 px-2 text-xs whitespace-nowrap text-muted"
        role="status"
      >
        <Archive :size="12" :stroke-width="1.75" class="shrink-0" aria-hidden="true" />
        <span class="min-w-0 truncate">{{ t('Viendo lo archivado') }}</span>
        <button
          type="button"
          class="no-drag ml-auto shrink-0 text-text underline-offset-2 hover:underline"
          @click="sessions.view = 'active'"
        >
          {{ t('Volver a activas') }}
        </button>
      </p>

      <ListSection
        v-if="!inArchived || content.folders.length > 0"
        :title="t('Carpetas')"
        :count="content.folders.length || undefined"
        :folded="folded.folders"
        @toggle="ui.toggleSection(projects.activeId, 'folders')"
      >
        <template v-if="!inArchived" #actions>
          <button
            type="button"
            :aria-label="t('Nueva carpeta')"
            :title="t('Nueva carpeta')"
            :class="iconButton"
            @click="folders.startCreate()"
          >
            <FolderPlus :size="14" :stroke-width="1.75" />
          </button>
        </template>
        <FolderGroup
          v-for="group in content.folders"
          :key="group.folder.id"
          :group="group"
          :now="now"
          :archived="inArchived"
        />
      </ListSection>

      <ListSection
        :title="t('Sesiones')"
        :count="sessionCount"
        :folded="folded.sessions"
        @toggle="ui.toggleSection(projects.activeId, 'sessions')"
      >
        <div
          class="min-h-8 rounded-item border transition-colors duration-150"
          :class="
            overRest
              ? 'border-transparent bg-surface-hover ring-1 ring-accent'
              : restTarget
                ? 'border-dashed border-border'
                : 'border-transparent'
          "
          @dragenter="onRestDragEnter"
          @dragover="onRestDragOver"
          @dragleave="onRestDragLeave"
          @drop="onRestDrop"
        >
          <p v-if="restTarget" class="px-2 py-1 text-xs text-muted">
            {{ t('Suelta aquí para sacarlas de la carpeta.') }}
          </p>
          <template v-if="content.sessions.favorites.length > 0">
            <h4 class="px-2 pt-1 pb-0.5 text-xs text-muted">{{ t('Favoritas') }}</h4>
            <ul class="flex flex-col gap-0.5">
              <li v-for="item in content.sessions.favorites" :key="item.sessionId">
                <SessionListItem :item="item" :now="now" />
              </li>
            </ul>
            <div
              v-if="content.sessions.rest.length > 0"
              class="my-1.5 ml-2 h-px w-6 bg-border"
              aria-hidden="true"
            />
          </template>
          <ul class="flex flex-col gap-0.5">
            <li v-for="item in content.sessions.rest" :key="item.sessionId">
              <SessionListItem :item="item" :now="now" />
            </li>
          </ul>
          <p v-if="sessionCount === 0 && !restTarget" class="px-2 py-1 text-xs text-muted">
            {{
              inArchived ? t('No hay sesiones archivadas sueltas.') : t('No hay sesiones sueltas.')
            }}
          </p>
        </div>
      </ListSection>
    </template>
  </section>
</template>

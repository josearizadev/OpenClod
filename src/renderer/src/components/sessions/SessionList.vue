<script setup lang="ts">
import { t } from '../../i18n'
import { Archive, FolderPlus, Tag } from 'lucide-vue-next'
import { useSessionDrop } from '../../composables/useSessionDrop'
import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue'
import { LIST_ORDER, visibleOrder } from '../../lib/list-order'
import { sessionsDrag } from '../../lib/session-drag'
import {
  activeContent,
  archivedContent,
  archivedCount,
  filterByTags
} from '../../lib/sessions-groups'
import { useFoldersStore } from '../../stores/folders'
import { useProjectsStore } from '../../stores/projects'
import { useSelectionStore } from '../../stores/selection'
import { useSessionsStore } from '../../stores/sessions'
import { useUiStore } from '../../stores/ui'
import type { SessionListItem as SessionListItemData } from '../../../../shared/projects'
import Expand from '../ui/Expand.vue'
import MotionList from '../ui/MotionList.vue'
import FolderGroup from './FolderGroup.vue'
import ListSection from './ListSection.vue'
import SessionListItem from './SessionListItem.vue'
import SessionListToolbar from './SessionListToolbar.vue'
import TagFilterBar from './TagFilterBar.vue'

/**
 * Sesiones del proyecto activo, en dos vistas («Activas» y «Archivadas») con tres secciones
 * plegables: «Favoritas» (carpetas y sesiones), «Carpetas» y «Sesiones» (por actividad). Selección
 * como en el Explorador de Windows (`selection.ts`). Soltar sesiones en «Favoritas» las marca;
 * en «Sesiones», las saca de su carpeta y de favoritas.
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
// Filtro por etiqueta: solo cuentan las marcadas que siguen en uso en el proyecto.
const filterKeys = computed(() => new Set(folders.filterKeys))
const filtering = computed(() => filterKeys.value.size > 0)
const content = computed(() =>
  filterByTags(
    inArchived.value
      ? archivedContent(sessions.items, folders.items)
      : activeContent(sessions.items, folders.items),
    filterKeys.value
  )
)
const nothingFiltered = computed(
  () =>
    filtering.value &&
    content.value.folders.length === 0 &&
    content.value.sessions.length === 0 &&
    content.value.favorites.folders.length === 0 &&
    content.value.favorites.sessions.length === 0
)
const favoriteCount = computed(
  () => content.value.favorites.folders.length + content.value.favorites.sessions.length
)

// Si «Archivadas» se queda vacía, de vuelta a «Activas» (el control desaparece).
watch(archived, (n) => {
  if (n === 0 && inArchived.value) sessions.view = 'active'
})

const folded = computed(() => ({
  favorites: ui.isSectionFolded(projects.activeId, 'favorites'),
  folders: ui.isSectionFolded(projects.activeId, 'folders'),
  sessions: ui.isSectionFolded(projects.activeId, 'sessions')
}))
const order = computed(() => visibleOrder(content.value, folded.value))
provide(LIST_ORDER, order)

const itemOf = (id: string): SessionListItemData | undefined =>
  sessions.items.find((i) => i.sessionId === id)

// Soltar en «Favoritas»: se marcan (y se quedan en su carpeta, si tienen).
const favoriteDrop = useSessionDrop(
  () => !inArchived.value,
  (ids) => {
    const plain = ids.filter((id) => !itemOf(id)?.favorite)
    if (plain.length > 0) void sessions.setFavoriteMany(plain, true)
  }
)
const favoriteTarget = computed(() => !inArchived.value && sessionsDrag.value !== null)

// Soltar en «Sesiones»: salen de su carpeta y de favoritas.
const restDrop = useSessionDrop(
  () => !inArchived.value,
  async (ids) => {
    const favorites = ids.filter((id) => itemOf(id)?.favorite)
    const inFolder = ids.filter((id) => itemOf(id)?.folderId)
    if (favorites.length > 0) await sessions.setFavoriteMany(favorites, false)
    if (inFolder.length > 0) await sessions.setFolderMany(inFolder, null)
  }
)
const restTarget = computed(
  () =>
    !inArchived.value &&
    (sessionsDrag.value?.inFolder === true || sessionsDrag.value?.favorite === true)
)

/** Borde de una zona de soltar: resaltada encima, discontinua si es destino posible. */
const dropClass = (over: boolean, target: boolean): string =>
  over
    ? 'border-transparent bg-surface-hover ring-1 ring-accent'
    : target
      ? 'border-dashed border-border'
      : 'border-transparent'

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

    <Transition v-else name="oc-fade" mode="out-in">
      <div :key="sessions.view">
        <Expand>
          <TagFilterBar v-if="filtering" />
        </Expand>
        <Expand>
          <div
            v-if="nothingFiltered"
            class="mt-2 flex flex-col items-start gap-1 px-2 text-sm text-muted"
            role="status"
          >
            <span class="inline-flex items-center gap-1.5">
              <Tag :size="14" :stroke-width="1.75" aria-hidden="true" />
              {{ t('Nada con estas etiquetas') }}
            </span>
            <button
              type="button"
              class="no-drag text-text underline-offset-2 hover:underline"
              @click="sessions.clearTagFilter()"
            >
              {{ t('Quitar filtro') }}
            </button>
          </div>
        </Expand>
        <Expand>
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
        </Expand>

        <Expand>
          <ListSection
            v-if="favoriteCount > 0 || favoriteTarget"
            :title="t('Favoritas')"
            :count="favoriteCount || undefined"
            :folded="folded.favorites"
            @toggle="ui.toggleSection(projects.activeId, 'favorites')"
          >
            <div
              class="min-h-8 rounded-item border transition-colors duration-150"
              :class="dropClass(favoriteDrop.over.value, favoriteTarget)"
              v-on="favoriteDrop.handlers"
            >
              <Expand>
                <p
                  v-if="favoriteTarget && favoriteCount === 0"
                  class="px-2 py-1 text-xs text-muted"
                >
                  {{ t('Suelta aquí para marcarlas como favoritas.') }}
                </p>
              </Expand>
              <MotionList>
                <FolderGroup
                  v-for="group in content.favorites.folders"
                  :key="group.folder.id"
                  :group="group"
                  :now="now"
                  :archived="inArchived"
                />
              </MotionList>
              <MotionList tag="ul" class="flex flex-col gap-0.5 pl-4">
                <li v-for="item in content.favorites.sessions" :key="item.sessionId">
                  <SessionListItem :item="item" :now="now" />
                </li>
              </MotionList>
            </div>
          </ListSection>
        </Expand>

        <ListSection
          v-if="(!inArchived && !filtering) || content.folders.length > 0"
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
          <MotionList>
            <FolderGroup
              v-for="group in content.folders"
              :key="group.folder.id"
              :group="group"
              :now="now"
              :archived="inArchived"
            />
          </MotionList>
        </ListSection>

        <ListSection
          v-if="!filtering || content.sessions.length > 0"
          :title="t('Sesiones')"
          :count="content.sessions.length"
          :folded="folded.sessions"
          @toggle="ui.toggleSection(projects.activeId, 'sessions')"
        >
          <div
            class="min-h-8 rounded-item border transition-colors duration-150"
            :class="dropClass(restDrop.over.value, restTarget)"
            v-on="restDrop.handlers"
          >
            <Expand>
              <p v-if="restTarget" class="px-2 py-1 pl-4 text-xs text-muted">
                {{ t('Suelta aquí para sacarlas de la carpeta o de favoritas.') }}
              </p>
            </Expand>
            <MotionList tag="ul" class="flex flex-col gap-0.5 pl-4">
              <li v-for="item in content.sessions" :key="item.sessionId">
                <SessionListItem :item="item" :now="now" />
              </li>
            </MotionList>
            <Expand>
              <p
                v-if="content.sessions.length === 0 && !restTarget"
                class="px-2 py-1 pl-4 text-xs text-muted"
              >
                {{
                  inArchived
                    ? t('No hay sesiones archivadas sueltas.')
                    : t('No hay sesiones sueltas.')
                }}
              </p>
            </Expand>
          </div>
        </ListSection>
      </div>
    </Transition>
  </section>
</template>

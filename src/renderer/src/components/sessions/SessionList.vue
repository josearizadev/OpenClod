<script setup lang="ts">
import { t } from '../../i18n'
import { Archive, FolderPlus, Funnel } from 'lucide-vue-next'
import { useListDrop } from '../../composables/useListDrop'
import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue'
import { LIST_ORDER, visibleOrder } from '../../lib/list-order'
import { dropZoneClass, listDrag, type DragKind } from '../../lib/session-drag'
import {
  activeContent,
  archivedContent,
  archivedCount,
  filterList,
  statusContent,
  statusResolver,
  type ListContent,
  type StatusContent
} from '../../lib/sessions-groups'
import { useFoldersStore } from '../../stores/folders'
import { useProjectsStore } from '../../stores/projects'
import { useSelectionStore } from '../../stores/selection'
import { useSessionsStore } from '../../stores/sessions'
import { useStatusesStore } from '../../stores/statuses'
import { useUiStore } from '../../stores/ui'
import type { SessionListItem as SessionListItemData } from '../../../../shared/projects'
import Expand from '../ui/Expand.vue'
import MotionList from '../ui/MotionList.vue'
import FolderGroup from './FolderGroup.vue'
import ListSection from './ListSection.vue'
import SessionListItem from './SessionListItem.vue'
import SessionListToolbar from './SessionListToolbar.vue'
import StatusSection from './StatusSection.vue'
import ListFilterBar from './ListFilterBar.vue'

/**
 * Sesiones del proyecto activo, en dos vistas («Activas» y «Archivadas») con tres secciones
 * plegables: «Favoritas» (carpetas y sesiones), «Carpetas» y «Sesiones» (por actividad). Con
 * estados activos, «Activas» cambia «Carpetas» y «Sesiones» por una sección por estado y «Sin
 * estado». Selección como en el Explorador de Windows (`selection.ts`). Soltar sesiones en
 * «Favoritas» las marca; en «Sesiones», las saca de su carpeta y de favoritas; en un estado (carpetas
 * o sesiones), se lo da y las saca de su carpeta y de favoritas.
 */
const sessions = useSessionsStore()
const folders = useFoldersStore()
const projects = useProjectsStore()
const selection = useSelectionStore()
const ui = useUiStore()
const statuses = useStatusesStore()

// La hora de referencia se renueva cada minuto para que «hace 5 min» no se quede viejo.
const now = ref(new Date())
const timer = window.setInterval(() => (now.value = new Date()), 60_000)
onBeforeUnmount(() => window.clearInterval(timer))

const archived = computed(() => archivedCount(sessions.items, folders.items))
const inArchived = computed(() => sessions.view === 'archived')
// Filtro: solo cuentan las etiquetas que siguen en uso y los estados que siguen existiendo (y solo
// con la lista agrupada por estado).
const filterKeys = computed(() => new Set(folders.filterKeys))
const filterStatuses = computed(() => new Set(statuses.filterKeys))
const filtering = computed(() => filterKeys.value.size + filterStatuses.value.size > 0)
/** Agrupada por estado: solo en «Activas» y con los estados del proyecto encendidos. */
const byStatus = computed(() => statuses.enabled && !inArchived.value)
const content = computed<ListContent | StatusContent>(() => {
  const filter = {
    tags: filterKeys.value,
    statuses: filterStatuses.value,
    resolve: statusResolver(folders.items, statuses.items)
  }
  if (byStatus.value)
    return filterList(statusContent(sessions.items, folders.items, statuses.items), filter)
  return filterList(
    inArchived.value
      ? archivedContent(sessions.items, folders.items)
      : activeContent(sessions.items, folders.items),
    filter
  )
})
/** Las dos formas de la lista, para la plantilla. */
const flat = computed(() => ('groups' in content.value ? null : content.value))
/** Con un filtro, las secciones de estado vacías no se pintan (las no marcadas ya no están). */
const statusGroups = computed(() =>
  'groups' in content.value
    ? content.value.groups.filter(
        (g) => !filtering.value || g.folders.length + g.sessions.length > 0
      )
    : []
)
const nothingFiltered = computed(
  () =>
    filtering.value &&
    content.value.favorites.folders.length === 0 &&
    content.value.favorites.sessions.length === 0 &&
    (flat.value
      ? flat.value.folders.length === 0 && flat.value.sessions.length === 0
      : statusGroups.value.length === 0)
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
  sessions: ui.isSectionFolded(projects.activeId, 'sessions'),
  status: (statusId: string | null) =>
    ui.isSectionFolded(projects.activeId, `status:${statusId ?? 'none'}`)
}))
const order = computed(() => visibleOrder(content.value, folded.value))
provide(LIST_ORDER, order)

const itemOf = (id: string): SessionListItemData | undefined =>
  sessions.items.find((i) => i.sessionId === id)

// Soltar en «Favoritas»: se marcan (y se quedan en su carpeta, si tienen).
const sessionsOnly = (): readonly DragKind[] => (inArchived.value ? [] : ['sessions'])
const favoriteDrop = useListDrop(sessionsOnly, ({ sessionIds: ids }) => {
  const plain = ids.filter((id) => !itemOf(id)?.favorite)
  if (plain.length > 0) void sessions.setFavoriteMany(plain, true)
})
const favoriteTarget = computed(() => !inArchived.value && listDrag.value?.sessions === true)

// Soltar en «Sesiones»: salen de su carpeta y de favoritas.
const restDrop = useListDrop(sessionsOnly, async ({ sessionIds: ids }) => {
  const favorites = ids.filter((id) => itemOf(id)?.favorite)
  const inFolder = ids.filter((id) => itemOf(id)?.folderId)
  if (favorites.length > 0) await sessions.setFavoriteMany(favorites, false)
  if (inFolder.length > 0) await sessions.setFolderMany(inFolder, null)
})
const restTarget = computed(
  () =>
    !inArchived.value &&
    listDrag.value?.sessions === true &&
    (listDrag.value.inFolder || listDrag.value.favorite)
)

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
          <ListFilterBar v-if="filtering" />
        </Expand>
        <Expand>
          <div
            v-if="nothingFiltered"
            class="mt-2 flex flex-col items-start gap-1 px-2 text-sm text-muted"
            role="status"
          >
            <span class="inline-flex items-center gap-1.5">
              <Funnel :size="14" :stroke-width="1.75" aria-hidden="true" />
              {{ t('Nada con este filtro') }}
            </span>
            <button
              type="button"
              class="no-drag text-text underline-offset-2 hover:underline"
              @click="sessions.clearFilter()"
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
              :class="dropZoneClass(favoriteDrop.over.value, favoriteTarget)"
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
                  :show-status="byStatus"
                />
              </MotionList>
              <MotionList tag="ul" class="flex flex-col gap-0.5 pl-4">
                <li v-for="item in content.favorites.sessions" :key="item.sessionId">
                  <SessionListItem :item="item" :now="now" :show-status="byStatus" />
                </li>
              </MotionList>
            </div>
          </ListSection>
        </Expand>

        <template v-if="!flat">
          <StatusSection
            v-for="group in statusGroups"
            :key="group.statusId ?? 'none'"
            :group="group"
            :now="now"
          />
        </template>

        <template v-else>
          <ListSection
            v-if="(!inArchived && !filtering) || flat.folders.length > 0"
            :title="t('Carpetas')"
            :count="flat.folders.length || undefined"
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
                v-for="group in flat.folders"
                :key="group.folder.id"
                :group="group"
                :now="now"
                :archived="inArchived"
              />
            </MotionList>
          </ListSection>

          <ListSection
            v-if="!filtering || flat.sessions.length > 0"
            :title="t('Sesiones')"
            :count="flat.sessions.length"
            :folded="folded.sessions"
            @toggle="ui.toggleSection(projects.activeId, 'sessions')"
          >
            <div
              class="min-h-8 rounded-item border transition-colors duration-150"
              :class="dropZoneClass(restDrop.over.value, restTarget)"
              v-on="restDrop.handlers"
            >
              <Expand>
                <p v-if="restTarget" class="px-2 py-1 pl-4 text-xs text-muted">
                  {{ t('Suelta aquí para sacarlas de la carpeta o de favoritas.') }}
                </p>
              </Expand>
              <MotionList tag="ul" class="flex flex-col gap-0.5 pl-4">
                <li v-for="item in flat.sessions" :key="item.sessionId">
                  <SessionListItem :item="item" :now="now" />
                </li>
              </MotionList>
              <Expand>
                <p
                  v-if="flat.sessions.length === 0 && !restTarget"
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
        </template>
      </div>
    </Transition>
  </section>
</template>

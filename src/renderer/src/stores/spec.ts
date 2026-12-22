import { defineStore } from 'pinia'
import { ref, shallowRef, triggerRef, watch } from 'vue'
import type { SessionListItem } from '../../../shared/projects'
import type { SessionFolder } from '../../../shared/types'
import type { SddRole, SpecCreatedEvent, SpecTask, SpecView } from '../../../shared/spec'
import { t } from '../i18n'
import { linkChats, progressOf, type SpecChats } from '../lib/spec-links'
import { router } from '../router'
import { NEW_DRAFT, useChatStore } from './chat'
import { useFoldersStore } from './folders'
import { useProjectsStore } from './projects'
import { useSessionsStore } from './sessions'
import { useUiStore } from './ui'

/**
 * Specs de las carpetas SDD del proyecto activo. Se leen al pedirlas (la barra lateral las pide al
 * pintar una carpeta SDD) y se releen con `spec:changed`. `spec:created` avisa con «Deshacer».
 */
export const useSpecStore = defineStore('spec', () => {
  const projects = useProjectsStore()
  const sessions = useSessionsStore()
  const folders = useFoldersStore()
  const ui = useUiStore()
  const chat = useChatStore()

  /** Spec leída de cada carpeta SDD. */
  const views = shallowRef(new Map<string, SpecView>())
  /** Lecturas en curso: `ensure` no repite las que ya van. */
  const pending = new Map<string, Promise<void>>()
  /** Se descartan las respuestas de un proyecto anterior. */
  let generation = 0

  function set(folderId: string, view: SpecView | null): void {
    if (view) views.value.set(folderId, view)
    else views.value.delete(folderId)
    triggerRef(views)
  }

  function load(folderId: string): Promise<void> {
    const mine = generation
    const run = (async () => {
      const result = await window.api.spec.read(folderId)
      if (mine !== generation) return
      if (result.ok) set(folderId, result.data)
      // La carpeta ya no existe o ya no es SDD.
      else if (result.error.code === 'NOT_FOUND' || result.error.code === 'INVALID_ARGS')
        set(folderId, null)
      else console.error('No se pudo leer la spec:', result.error.message)
    })().finally(() => {
      if (pending.get(folderId) === run) pending.delete(folderId)
    })
    pending.set(folderId, run)
    return run
  }

  /** Lee la spec si aún no se tiene. */
  function ensure(folderId: string): void {
    if (!views.value.has(folderId) && !pending.has(folderId)) void load(folderId)
  }

  function viewOf(folderId: string | null | undefined): SpecView | null {
    return folderId ? (views.value.get(folderId) ?? null) : null
  }

  /** `hechas/total`, o `null` si aún no se ha leído o no tiene tareas. */
  function progress(folderId: string): { done: number; total: number } | null {
    const view = views.value.get(folderId)
    if (!view || view.missing || view.tasks.length === 0) return null
    return progressOf(view.tasks)
  }

  /** Chats de la carpeta repartidos entre planificación, tareas y quitadas del plan. */
  function chatsOf(folderId: string): SpecChats<SessionListItem> {
    const inFolder = sessions.items.filter((item) => item.folderId === folderId)
    return linkChats(views.value.get(folderId)?.tasks ?? [], inFolder)
  }

  watch(
    () => projects.activeId,
    () => {
      generation += 1
      pending.clear()
      views.value = new Map()
      picker.value = null
    }
  )

  /** Carpeta SDD creada sola: se enseña y se avisa con «Deshacer». */
  async function onCreated(event: SpecCreatedEvent): Promise<void> {
    await Promise.all([folders.load(), sessions.load()])
    ensure(event.folder.id)
    ui.toast(t('Carpeta SDD «{name}» creada', { name: event.folder.name }), {
      // Borra solo la carpeta: la spec no se toca y la sesión vuelve a la lista del proyecto.
      action: { label: t('Deshacer'), run: () => void folders.remove(event.folder.id) }
    })
  }

  // --- Enlazar carpetas a specs ---------------------------------------------
  /**
   * Diálogo de elegir spec: crear una carpeta SDD («Nueva carpeta SDD…») o enlazar una carpeta
   * existente a otra spec.
   */
  const picker = ref<{ mode: 'create' } | { mode: 'relink'; folderId: string } | null>(null)

  function fail(message: string): void {
    ui.toast(message, { tone: 'danger' })
  }

  /** Carpeta SDD de una spec (del proyecto o, con `store`, del almacén); si ya la tiene, la misma. */
  async function createFolder(dir: string, store?: 'app'): Promise<SessionFolder | null> {
    const projectId = projects.activeId
    if (!projectId) return null
    const result = await window.api.spec.createFolder(projectId, dir, store)
    if (!result.ok) {
      fail(result.error.message)
      return null
    }
    await folders.load()
    void load(result.data.id)
    return result.data
  }

  /** Enlaza la carpeta a otra spec o, con `null`, la convierte en carpeta normal. */
  async function relink(folderId: string, dir: string | null, store?: 'app'): Promise<boolean> {
    const before = folders.byId(folderId)?.spec ?? null
    const result = await window.api.spec.relink(folderId, dir, store)
    if (!result.ok) {
      fail(result.error.message)
      return false
    }
    set(folderId, null)
    await folders.load()
    if (dir) void load(folderId)
    // Convertirla no toca sus sesiones ni la spec: se puede volver a enlazar.
    else if (before)
      ui.toast(t('«{name}» ya es una carpeta normal', { name: result.data.name }), {
        action: { label: t('Deshacer'), run: () => void relink(folderId, before.dir, before.store) }
      })
    return true
  }

  /** Copia la spec de la carpeta al almacén de OpenClod y la enlaza a la copia. */
  async function copyToStore(folderId: string): Promise<boolean> {
    const result = await window.api.spec.copyToStore(folderId)
    if (!result.ok) {
      fail(result.error.message)
      return false
    }
    set(folderId, null)
    await folders.load()
    void load(folderId)
    ui.toast(
      t('Spec copiada a OpenClod: ya no depende de la rama. El original sigue en el proyecto.')
    )
    return true
  }

  /**
   * Sesión nueva en la carpeta con el compositor ya escrito y sin enviar. El papel SDD se manda al
   * empezarla (ahí queda el enlace); si no se envía, no queda nada.
   */
  function prepare(folderId: string, role: SddRole, text: string): void {
    ui.incognitoNext = false
    // Primero la carpeta: al cambiarla se olvida la tarea pendiente de otra.
    folders.nextFolderId = folderId
    ui.nextSdd = role
    chat.drafts.set(NEW_DRAFT, text)
    void router.push('/')
  }

  /** Chat nuevo para una tarea (R33.21). */
  function startTask(folderId: string, task: Pick<SpecTask, 'n' | 'title'>): void {
    const dir = views.value.get(folderId)?.dir ?? folders.byId(folderId)?.spec?.dir
    if (!dir) return
    prepare(
      folderId,
      { role: 'task', n: task.n, title: task.title },
      t(
        'Implementa la tarea {n} («{title}») de {dir}/tasks.md. La spec está en {dir}/requirements.md y {dir}/design.md.',
        { n: task.n, title: task.title, dir }
      )
    )
  }

  /** «Replanificar»: el chat de planificación o, si no hay, uno nuevo para revisar el plan. */
  function replan(folderId: string): void {
    const plan = chatsOf(folderId).plan[0]
    if (plan) return openChat(plan.sessionId)
    const dir = views.value.get(folderId)?.dir ?? folders.byId(folderId)?.spec?.dir
    if (!dir) return
    prepare(folderId, { role: 'plan' }, t('Revisa el plan de {dir} y actualízalo: ', { dir }))
  }

  /** Abre un chat (en su pestaña si ya la tiene). */
  function openChat(sessionId: string): void {
    void router.push(`/sesion/${sessionId}`)
  }

  function init(): () => void {
    const offChanged = window.api.spec.onChanged(({ folderId }) => {
      if (views.value.has(folderId) || pending.has(folderId)) void load(folderId)
    })
    const offCreated = window.api.spec.onCreated((event) => void onCreated(event))
    return () => {
      offChanged()
      offCreated()
    }
  }

  return {
    views,
    load,
    ensure,
    viewOf,
    progress,
    chatsOf,
    onCreated,
    startTask,
    replan,
    openChat,
    picker,
    createFolder,
    relink,
    copyToStore,
    init
  }
})

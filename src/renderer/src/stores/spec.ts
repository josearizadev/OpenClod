import { defineStore } from 'pinia'
import { shallowRef, triggerRef, watch } from 'vue'
import type { SessionListItem } from '../../../shared/projects'
import type { SpecCreatedEvent, SpecView } from '../../../shared/spec'
import { t } from '../i18n'
import { linkChats, progressOf, type SpecChats } from '../lib/spec-links'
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

  return { views, load, ensure, viewOf, progress, chatsOf, onCreated, init }
})

import { computed, ref, watch, type ComputedRef, type Ref } from 'vue'
import type { ChatAttachment } from '../../../shared/chat'
import type { Delegation, LocalCompose } from '../lib/delineante'
import { useDelineanteStore } from '../stores/delineante'
import { usePaulaStore } from '../stores/paula'
import { useProjectsStore } from '../stores/projects'
import { useUiStore } from '../stores/ui'

/** Encargo que toca archivos de otro pendiente: se pregunta antes de crearlo. */
export interface PendingOverlap {
  paths: string[]
  resolve: (go: boolean) => void
}

export interface DelegateApi {
  /** Lo que el compositor ofrece; `null` si no se pueden hacer encargos (incógnito, «Mi PC»). */
  local: ComputedRef<LocalCompose | null>
  overlap: Ref<PendingOverlap | null>
  /** Crea el encargo; `false` si no se creó (error avisado o solape cancelado). */
  delegate: (delegation: Delegation) => Promise<boolean>
}

/** El texto y los adjuntos de un encargo que no se creó, para devolverlos al compositor. */
export function delegationDraft(delegation: Delegation): {
  text: string
  attachments: ChatAttachment[]
} {
  return {
    text: ['@local', delegation.template, delegation.request].filter(Boolean).join(' '),
    attachments: delegation.attachments.map((a) => ({ kind: 'file', name: a.name, path: a.path }))
  }
}

/**
 * Encargos a Paula desde un compositor del proyecto activo: sus plantillas, la carpeta de las
 * menciones y el envío, con el aviso de solape. Nada de esto pasa por Claude. Sin sesión (sesión
 * nueva o panel), el panel de Paula se abre para ver el encargo.
 */
export function useDelegate(opts: {
  sessionId: () => string | null
  /** No se ofrecen encargos (incógnito, otra carpeta de trabajo). */
  off?: () => boolean
}): DelegateApi {
  const delineante = useDelineanteStore()
  const paula = usePaulaStore()
  const projects = useProjectsStore()
  const ui = useUiStore()

  const project = computed(() => {
    const active = projects.active
    return active && active.kind !== 'computer' ? active : null
  })
  // Las plantillas del proyecto; la primera vez el main siembra las de serie.
  watch(
    () => [project.value?.id, ui.paulaEnabled] as const,
    ([id, enabled]) => {
      if (id && enabled && !delineante.projects[id]) void delineante.loadProject(id)
    },
    { immediate: true }
  )

  const local = computed<LocalCompose | null>(() => {
    const current = project.value
    if (!current || !ui.paulaEnabled || opts.off?.()) return null
    return {
      templates: delineante.projects[current.id]?.templates ?? [],
      target: { projectId: current.id }
    }
  })

  const overlap = ref<PendingOverlap | null>(null)

  async function delegate(delegation: Delegation): Promise<boolean> {
    const current = project.value
    if (!current || !local.value) return false
    const sessionId = opts.sessionId()
    const input = {
      projectId: current.id,
      ...(sessionId ? { sessionId } : {}),
      ...(delegation.brainId ? { brainId: delegation.brainId } : {}),
      ...(delegation.template ? { template: delegation.template } : {}),
      request: delegation.request,
      mentions: delegation.mentions,
      attachments: delegation.attachments
    }
    let result = await delineante.create(input)
    if (result && 'overlap' in result) {
      const paths = result.overlap
      const go = await new Promise<boolean>((resolve) => (overlap.value = { paths, resolve }))
      overlap.value = null
      if (!go) return false
      result = await delineante.create({ ...input, force: true })
    }
    if (!result || 'overlap' in result) return false
    // El cerebro de este encargo pasa a ser el último usado.
    void paula.load()
    if (!sessionId) delineante.openPanel()
    return true
  }

  return { local, overlap, delegate }
}

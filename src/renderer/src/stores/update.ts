import { defineStore } from 'pinia'
import { ref, shallowRef } from 'vue'
import type { UpdateStatus } from '../../../shared/update'

/**
 * Actualizaciones de la app. El estado lo empuja el main (`update:status`); al detectar una
 * versión nueva (descargándose o lista) se abre una vez la ventana «Hay una versión nueva».
 * «Más tarde» solo vale en esta ejecución y hasta buscar a mano; «Omitir» lo guarda el main.
 */
export const useUpdateStore = defineStore('update', () => {
  const status = shallowRef<UpdateStatus>({ state: 'disabled' })
  /** Última búsqueda sin versión nueva (ISO); se conserva mientras busca otra vez. */
  const checkedAt = shallowRef<string | null>(null)

  const dialogOpen = ref(false)
  /** Versión que anuncia la ventana; se conserva si después llega un error. */
  const dialogVersion = ref<string | null>(null)
  /** Versión aplazada con «Más tarde» (u omitida): no vuelve a abrir la ventana. */
  const laterVersion = ref<string | null>(null)
  /** «Actualizar ahora» durante la descarga: se reinicia en cuanto esté lista. */
  const installPending = ref(false)

  /** Abre la ventana si `s` es una versión nueva sin omitir ni aplazar. */
  function announce(s: UpdateStatus): void {
    if (s.state !== 'downloading' && s.state !== 'ready') return
    if (s.skipped || dialogOpen.value || s.version === laterVersion.value) return
    dialogVersion.value = s.version
    dialogOpen.value = true
  }

  function apply(next: UpdateStatus): void {
    status.value = next
    if (next.state === 'latest') checkedAt.value = next.checkedAt
    if (next.state === 'error') installPending.value = false
    if ((next.state === 'downloading' || next.state === 'ready') && next.skipped) {
      if (dialogVersion.value === next.version) dialogOpen.value = false
      return
    }
    announce(next)
    if (next.state === 'ready' && installPending.value) {
      installPending.value = false
      install()
    }
  }

  async function init(): Promise<() => void> {
    const off = window.api.update.onStatus(apply)
    const result = await window.api.update.status()
    if (result.ok) apply(result.data)
    return off
  }

  /** `manual`: lo pide el usuario, así que vuelve a avisar de la versión aplazada. */
  function check(manual = true): void {
    if (manual) {
      laterVersion.value = null
      announce(status.value)
    }
    void window.api.update.check()
  }

  function install(): void {
    void window.api.update.install()
  }

  /** «Actualizar ahora»: reinicia ya o, si aún descarga, al terminar. */
  function installNow(): void {
    if (status.value.state === 'ready') install()
    else if (status.value.state === 'downloading') installPending.value = true
  }

  /** «Más tarde» (también cerrar la ventana): no se repite el aviso de esta versión. */
  function later(): void {
    laterVersion.value = dialogVersion.value
    installPending.value = false
    dialogOpen.value = false
  }

  /** Omite esa versión (no se avisa ni se instala al salir); `null` vuelve a avisar. */
  function skip(version: string | null): void {
    if (version) {
      laterVersion.value = version
      installPending.value = false
      if (dialogVersion.value === version) dialogOpen.value = false
    }
    void window.api.update.skip(version)
  }

  return {
    status,
    checkedAt,
    dialogOpen,
    dialogVersion,
    installPending,
    init,
    check,
    install,
    installNow,
    later,
    skip
  }
})

import { CircleAlert, CircleCheck, Download, Info, LoaderCircle } from 'lucide-vue-next'
import { computed, type Component, type ComputedRef } from 'vue'
import { t } from '../i18n'
import { useUpdateStore } from '../stores/update'

/**
 * Texto e icono del estado de la actualización («Acerca de» y Ajustes), y si se puede buscar
 * ahora (no mientras busca, descarga o en desarrollo; con una versión lista no hace falta).
 */
export function useUpdateText(): {
  text: ComputedRef<string>
  icon: ComputedRef<Component>
  canCheck: ComputedRef<boolean>
} {
  const update = useUpdateStore()

  const text = computed(() => {
    const s = update.status
    switch (s.state) {
      case 'disabled':
        return t('Las actualizaciones solo funcionan en la versión instalada.')
      case 'idle':
        return ''
      case 'checking':
        return t('Buscando actualizaciones…')
      case 'latest':
        return t('Tienes la última versión.')
      case 'downloading':
        return t('Descargando la {version}… {pct} %', { version: s.version, pct: s.percent })
      case 'ready':
        return t('La {version} está lista para instalarse.', { version: s.version })
      case 'error':
        return s.message
    }
    return ''
  })

  const icon = computed<Component>(() => {
    switch (update.status.state) {
      case 'checking':
        return LoaderCircle
      case 'downloading':
      case 'ready':
        return Download
      case 'error':
        return CircleAlert
      case 'disabled':
        return Info
      default:
        return CircleCheck
    }
  })

  const canCheck = computed(() => ['idle', 'latest', 'error'].includes(update.status.state))

  return { text, icon, canCheck }
}

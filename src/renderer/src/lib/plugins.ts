import type { PluginScope } from '../../../shared/plugins'
import { t } from '../i18n'

/** Nombre del ámbito de un plugin para la píldora. */
export function scopeLabel(scope: PluginScope): string {
  switch (scope) {
    case 'user':
      return t('Usuario')
    case 'project':
      return t('Proyecto')
    case 'local':
      return t('Local')
    case 'managed':
      return t('Gestionado')
    default:
      return t('Desconocido')
  }
}

/** Explicación del ámbito para el `title` de la píldora. */
export function scopeHint(scope: PluginScope): string {
  switch (scope) {
    case 'user':
      return t('Instalado para ti, en todos los proyectos')
    case 'project':
      return t('Lo declara el repositorio en su .claude/settings.json')
    case 'local':
      return t('Solo en este proyecto, sin versionar')
    case 'managed':
      return t('Lo gestiona tu organización')
    default:
      return t('Ámbito que no se reconoce')
  }
}

export function optionsMissingLabel(n: number): string {
  return n === 1 ? t('1 opción sin configurar') : t('{n} opciones sin configurar', { n })
}

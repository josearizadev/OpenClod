<script setup lang="ts">
import { t } from '../../i18n'
import { CircleDashed } from 'lucide-vue-next'
import type { Status } from '../../../../shared/statuses'
import { PROJECT_COLOR_CLASSES, PROJECT_ICON_COMPONENTS } from '../../lib/project-look'

/**
 * Icono de un estado teñido con su color; sin estado (`null`), un círculo discontinuo atenuado.
 * Con `label`, lleva el nombre del estado como etiqueta accesible y `title`.
 */
withDefaults(
  defineProps<{
    status: Pick<Status, 'name' | 'icon' | 'color'> | null
    size?: number
    label?: boolean
  }>(),
  { size: 14, label: false }
)
</script>

<template>
  <component
    :is="status ? PROJECT_ICON_COMPONENTS[status.icon] : CircleDashed"
    :size="size"
    :stroke-width="1.75"
    :class="['shrink-0', status ? PROJECT_COLOR_CLASSES[status.color].text : 'text-muted']"
    :role="label ? 'img' : undefined"
    :aria-label="label ? t('Estado: {name}', { name: status?.name ?? t('Sin estado') }) : undefined"
    :aria-hidden="label ? undefined : 'true'"
    :title="label ? (status?.name ?? t('Sin estado')) : undefined"
  />
</template>

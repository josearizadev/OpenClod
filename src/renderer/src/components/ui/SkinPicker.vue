<script setup lang="ts">
import { t } from '../../i18n'
import { RadioGroupItem, RadioGroupRoot, type AcceptableValue } from 'reka-ui'
import { SkinSchema, type Skin } from '../../../../shared/types'
import { useUiStore } from '../../stores/ui'

const ui = useUiStore()

const options = [
  { value: 'classic', label: t('Clásico') },
  { value: 'glass', label: t('Liquid Glass') }
] as const satisfies readonly { value: Skin; label: string }[]

function onChange(value: AcceptableValue): void {
  const parsed = SkinSchema.safeParse(value)
  if (parsed.success && parsed.data !== ui.skin) void ui.setSkin(parsed.data)
}
</script>

<template>
  <RadioGroupRoot
    :model-value="ui.skin"
    :aria-label="t('Tema')"
    orientation="horizontal"
    class="flex gap-3"
    @update:model-value="onChange"
  >
    <RadioGroupItem
      v-for="option in options"
      :key="option.value"
      :value="option.value"
      class="group flex flex-col items-center gap-1.5 rounded-item p-1 text-xs text-muted transition-colors duration-150 hover:text-text data-[state=checked]:text-text"
    >
      <!-- Miniatura de cada tema: sus colores son fijos, no dependen del tema activo. -->
      <span
        :class="[
          'skin-swatch relative block h-12 w-20 overflow-hidden rounded-item border-2 transition-colors duration-150',
          'border-transparent group-hover:border-border group-data-[state=checked]:border-accent',
          `skin-swatch--${option.value}`
        ]"
        aria-hidden="true"
      >
        <span class="skin-swatch__side absolute inset-y-0 left-0 w-5" />
        <span class="skin-swatch__card absolute top-2 right-2 left-7 h-4 rounded-[3px]" />
        <span class="skin-swatch__accent absolute right-2 bottom-2 h-2.5 w-6 rounded-[3px]" />
      </span>
      <span>{{ option.label }}</span>
    </RadioGroupItem>
  </RadioGroupRoot>
</template>

<style scoped>
.skin-swatch--classic {
  background-color: var(--swatch-classic-bg);
}
.skin-swatch--classic .skin-swatch__side {
  background-color: var(--swatch-classic-side);
}
.skin-swatch--classic .skin-swatch__card {
  background-color: var(--swatch-classic-card);
}
.skin-swatch--classic .skin-swatch__accent {
  background-color: var(--swatch-classic-accent);
}
.skin-swatch--glass {
  background:
    radial-gradient(circle at 25% 30%, var(--swatch-glass-blob-1), transparent 55%),
    radial-gradient(circle at 85% 85%, var(--swatch-glass-blob-2), transparent 55%),
    var(--swatch-glass-bg);
}
.skin-swatch--glass .skin-swatch__side {
  background-color: var(--swatch-glass-pane);
  box-shadow: inset -1px 0 0 var(--swatch-glass-edge);
}
.skin-swatch--glass .skin-swatch__card {
  background-color: var(--swatch-glass-pane);
  box-shadow: inset 0 1px 0 var(--swatch-glass-edge);
  backdrop-filter: blur(3px);
}
.skin-swatch--glass .skin-swatch__accent {
  background-color: var(--swatch-glass-accent);
  box-shadow: inset 0 1px 0 var(--swatch-glass-edge);
}
</style>

<script setup lang="ts">
import { ChevronRight } from 'lucide-vue-next'
import { useId } from 'vue'
import Expand from '../ui/Expand.vue'

/**
 * Sección de la lista («Carpetas», «Sesiones»): título plegable con contador y un hueco a la
 * derecha para acciones (`actions`); `icon`, antes del título. El contenido va en el slot por defecto.
 */
defineProps<{ title: string; count?: number | undefined; folded: boolean }>()
const emit = defineEmits<{ toggle: [] }>()

const id = useId()
</script>

<template>
  <section class="mt-3" :aria-labelledby="id">
    <div class="flex h-7 items-center gap-0.5 pr-1">
      <h3 :id="id" class="min-w-0 flex-1">
        <button
          type="button"
          class="no-drag flex h-7 w-full items-center gap-1 rounded-item pl-1 text-left text-xs font-medium text-muted transition-colors duration-150 hover:text-text"
          :aria-expanded="!folded"
          @click="emit('toggle')"
        >
          <ChevronRight
            :size="12"
            :stroke-width="2"
            class="shrink-0 transition-transform duration-150"
            :class="folded ? '' : 'rotate-90'"
            aria-hidden="true"
          />
          <slot name="icon" />
          <span class="truncate">{{ title }}</span>
          <span v-if="count !== undefined" class="tabular-nums opacity-80">{{ count }}</span>
        </button>
      </h3>
      <slot name="actions" />
    </div>
    <Expand>
      <div v-if="!folded">
        <slot />
      </div>
    </Expand>
  </section>
</template>

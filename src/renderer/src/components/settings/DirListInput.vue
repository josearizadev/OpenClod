<script setup lang="ts">
import { t } from '../../i18n'
import { Plus, X } from 'lucide-vue-next'
import { computed, ref } from 'vue'
import { RelDirSchema } from '../../../../shared/local-ai'

/**
 * Carpetas relativas al proyecto como chips, con un campo para añadir más. Admite «\» y «/» al
 * final, como se copian del explorador; `.` = todo el proyecto.
 */
const props = withDefaults(defineProps<{ max?: number; disabled?: boolean; label: string }>(), {
  max: 50,
  disabled: false
})
const dirs = defineModel<string[]>({ required: true })

const draft = ref('')
const error = ref<string | null>(null)
const full = computed(() => dirs.value.length >= props.max)

function add(): void {
  const dir = draft.value.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '')
  if (!dir) return
  if (!RelDirSchema.safeParse(dir).success) {
    error.value = t('Escribe una carpeta del proyecto, relativa y sin «..» (p. ej. src/api).')
    return
  }
  error.value = null
  draft.value = ''
  if (!dirs.value.includes(dir)) dirs.value = [...dirs.value, dir]
}

function remove(dir: string): void {
  dirs.value = dirs.value.filter((d) => d !== dir)
}
</script>

<template>
  <div class="flex flex-col gap-1.5">
    <ul v-if="dirs.length > 0" class="flex flex-wrap gap-1.5" :aria-label="label">
      <li
        v-for="dir in dirs"
        :key="dir"
        class="inline-flex max-w-full items-center gap-1 rounded-item border border-border py-0.5 pr-0.5 pl-2"
      >
        <code class="min-w-0 truncate font-mono text-[12px]" :title="dir">{{
          dir === '.' ? t('. (todo el proyecto)') : dir
        }}</code>
        <button
          type="button"
          class="inline-flex size-5 shrink-0 items-center justify-center rounded-[4px] text-muted hover:bg-surface-hover hover:text-text disabled:opacity-50"
          :aria-label="t('Quitar {name}', { name: dir })"
          :disabled="disabled"
          @click="remove(dir)"
        >
          <X :size="12" :stroke-width="2" aria-hidden="true" />
        </button>
      </li>
    </ul>
    <p v-else class="text-xs text-warning">
      {{ t('Sin carpetas: no podrá escribir en ninguna.') }}
    </p>
    <div class="flex gap-2">
      <input
        v-model="draft"
        type="text"
        spellcheck="false"
        maxlength="200"
        placeholder="src/api"
        :aria-label="t('Añadir carpeta a {name}', { name: label })"
        :aria-invalid="error ? 'true' : undefined"
        :disabled="disabled || full"
        class="h-8 min-w-0 flex-1 rounded-item border border-border bg-bg px-2 font-mono text-[13px] outline-none placeholder:text-muted focus-visible:border-accent disabled:opacity-50"
        @input="error = null"
        @keydown.enter.prevent="add"
      />
      <button
        type="button"
        class="inline-flex h-8 items-center gap-1 rounded-item border border-border px-3 text-sm transition-colors duration-150 hover:bg-surface-hover disabled:opacity-50"
        :disabled="disabled || full || !draft.trim()"
        @click="add"
      >
        <Plus :size="14" :stroke-width="2" aria-hidden="true" /> {{ t('Añadir') }}
      </button>
    </div>
    <p v-if="error" class="text-xs text-danger" role="alert">{{ error }}</p>
  </div>
</template>

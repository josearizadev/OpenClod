<script setup lang="ts">
import { t } from '../../i18n'
import { X } from 'lucide-vue-next'
import { computed, ref, useId, watch } from 'vue'
import {
  FOLDER_TAG_COUNT,
  FOLDER_TAG_MAX,
  normalizeTags,
  tagKey
} from '../../../../shared/folder-tags'

/**
 * Lista de etiquetas como chips con un campo para añadir más. Enter, coma o Tab añaden lo escrito;
 * Retroceso con el campo vacío quita la última; pegar «a, b» añade varias. Al escribir sugiere las
 * de `suggestions` que contienen el texto (↑/↓ y Enter). Todo cambio pasa por `normalizeTags`:
 * sin duplicados (ni por mayúsculas ni por tildes) y con los límites de longitud y número.
 */
const props = withDefaults(
  defineProps<{
    suggestions?: readonly string[]
    max?: number
    maxLength?: number
    /** Id del texto que nombra el campo. */
    labelledby?: string
  }>(),
  { suggestions: () => [], max: FOLDER_TAG_COUNT, maxLength: FOLDER_TAG_MAX, labelledby: undefined }
)

const tags = defineModel<string[]>({ required: true })

const draft = ref('')
const focused = ref(false)
const active = ref(-1)
const input = ref<HTMLInputElement | null>(null)
const listId = useId()

const full = computed(() => tags.value.length >= props.max)

const options = computed(() => {
  const query = tagKey(draft.value)
  if (!query || full.value) return []
  const taken = new Set(tags.value.map(tagKey))
  return props.suggestions
    .filter((s) => !taken.has(tagKey(s)) && tagKey(s).includes(query))
    .slice(0, 8)
})
const open = computed(() => focused.value && options.value.length > 0)

watch(options, () => (active.value = -1))

function add(raw: readonly string[]): void {
  const next = normalizeTags([...tags.value, ...raw]).slice(0, props.max)
  if (next.length !== tags.value.length) tags.value = next
  draft.value = ''
}

function removeAt(index: number): void {
  tags.value = tags.value.filter((_, i) => i !== index)
  input.value?.focus()
}

function pick(option: string): void {
  add([option])
  input.value?.focus()
}

/** Una coma escrita (o llegada por un método de entrada) cierra la etiqueta. */
function onInput(): void {
  if (!draft.value.includes(',')) return
  const parts = draft.value.split(',')
  const rest = parts.pop() ?? ''
  add(parts)
  draft.value = rest.trimStart()
}

function onKeydown(event: KeyboardEvent): void {
  if (event.isComposing) return
  const text = draft.value.trim()
  switch (event.key) {
    case 'Enter': {
      const option = active.value >= 0 ? options.value[active.value] : undefined
      // Con el campo vacío, Enter envía el formulario.
      if (!option && !text) return
      event.preventDefault()
      add([option ?? text])
      return
    }
    case ',':
      event.preventDefault()
      if (text) add([text])
      return
    case 'Tab':
      if (!text || event.shiftKey) return
      event.preventDefault()
      add([text])
      return
    case 'Backspace':
      if (draft.value === '' && tags.value.length > 0) {
        event.preventDefault()
        tags.value = tags.value.slice(0, -1)
      }
      return
    case 'ArrowDown':
    case 'ArrowUp': {
      if (!open.value) return
      event.preventDefault()
      const n = options.value.length
      const step = event.key === 'ArrowDown' ? 1 : -1
      active.value = active.value < 0 && step < 0 ? n - 1 : (active.value + step + n) % n
      return
    }
    case 'Escape':
      // Primero cierra las sugerencias; no el diálogo.
      if (!open.value) return
      event.preventDefault()
      event.stopPropagation()
      draft.value = ''
      return
  }
}

function onPaste(event: ClipboardEvent): void {
  const text = event.clipboardData?.getData('text') ?? ''
  if (!/[,\n]/.test(text)) return
  event.preventDefault()
  add([draft.value, ...text.split(/[,\n]/)])
}

/** Al salir del campo, lo escrito se queda como etiqueta. */
function onBlur(): void {
  focused.value = false
  if (draft.value.trim()) add([draft.value])
}
</script>

<template>
  <div class="flex flex-col gap-1">
    <div
      class="flex min-h-9 w-full flex-wrap items-center gap-1 rounded-item border border-border bg-bg px-1.5 py-1 focus-within:border-accent"
      @click="input?.focus()"
    >
      <span
        v-for="(tag, index) in tags"
        :key="tagKey(tag)"
        class="inline-flex h-6 max-w-full min-w-0 items-center gap-0.5 rounded-full bg-surface-hover pr-0.5 pl-2 text-xs"
      >
        <span class="min-w-0 truncate">{{ tag }}</span>
        <button
          type="button"
          :aria-label="t('Quitar la etiqueta {name}', { name: tag })"
          class="inline-flex size-5 shrink-0 items-center justify-center rounded-full text-muted transition-colors duration-150 hover:bg-surface hover:text-text"
          @click.stop="removeAt(index)"
        >
          <X :size="12" :stroke-width="2" aria-hidden="true" />
        </button>
      </span>
      <input
        ref="input"
        v-model="draft"
        type="text"
        role="combobox"
        autocomplete="off"
        spellcheck="false"
        :maxlength="maxLength"
        :disabled="full"
        :aria-labelledby="labelledby"
        :aria-expanded="open"
        :aria-controls="listId"
        aria-autocomplete="list"
        :aria-activedescendant="open && active >= 0 ? `${listId}-${active}` : undefined"
        :placeholder="full ? t('Máximo {n} etiquetas', { n: max }) : t('Añadir etiqueta…')"
        class="h-6 min-w-24 flex-1 bg-transparent px-1 text-sm text-text outline-none placeholder:text-muted disabled:cursor-not-allowed"
        @focus="focused = true"
        @blur="onBlur"
        @input="onInput"
        @keydown="onKeydown"
        @paste="onPaste"
      />
    </div>
    <ul
      v-show="open"
      :id="listId"
      role="listbox"
      :aria-label="t('Sugerencias')"
      class="flex flex-col rounded-item border border-border bg-surface p-1 shadow-float"
    >
      <li
        v-for="(option, index) in options"
        :id="`${listId}-${index}`"
        :key="option"
        role="option"
        :aria-selected="active === index"
        class="cursor-pointer truncate rounded-item px-2 py-1 text-sm"
        :class="active === index ? 'bg-surface-hover' : ''"
        @mousedown.prevent
        @click="pick(option)"
        @mousemove="active = index"
      >
        {{ option }}
      </li>
    </ul>
  </div>
</template>

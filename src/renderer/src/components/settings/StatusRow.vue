<script setup lang="ts">
import { t } from '../../i18n'
import { ArrowDown, ArrowUp, Folder, GripVertical, Trash2 } from 'lucide-vue-next'
import { PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from 'reka-ui'
import { computed, ref, watch } from 'vue'
import { STATUS_NAME_MAX, statusNameKey, type Status } from '../../../../shared/statuses'
import type { ProjectColor, ProjectIcon } from '../../../../shared/types'
import { PROJECT_COLOR_CLASSES, PROJECT_ICON_COMPONENTS } from '../../lib/project-look'
import IconButton from '../ui/IconButton.vue'
import LookPicker from '../ui/LookPicker.vue'

/**
 * Fila editable de un estado: asa para reordenar arrastrando, icono y color (catálogo de
 * proyectos), nombre (se guarda al salir del campo o con Intro), subir, bajar y eliminar.
 */
const props = defineProps<{
  status: Status
  index: number
  total: number
  /** Nombres de los demás estados del proyecto, para no repetir. */
  otherNames: readonly string[]
  disabled?: boolean
  /** Dónde se soltaría el estado que se arrastra. */
  dropAt?: 'before' | 'after' | null
  dragging?: boolean
}>()

const emit = defineEmits<{
  update: [patch: Partial<Pick<Status, 'name' | 'color' | 'icon'>>]
  move: [delta: -1 | 1]
  remove: []
  dragstart: [event: DragEvent]
  dragend: []
}>()

// --- Nombre ------------------------------------------------------------
const draft = ref(props.status.name)
const nameError = ref<string | null>(null)
watch(
  () => props.status.name,
  (name) => {
    draft.value = name
    nameError.value = null
  }
)

function validate(name: string): string | null {
  if (!name) return t('Escribe un nombre.')
  if (name.length > STATUS_NAME_MAX) return t('Como mucho {n} caracteres.', { n: STATUS_NAME_MAX })
  const key = statusNameKey(name)
  if (props.otherNames.some((other) => statusNameKey(other) === key))
    return t('Ya hay un estado con ese nombre.')
  return null
}

function commitName(): void {
  const name = draft.value.trim()
  if (name === props.status.name) {
    draft.value = name
    nameError.value = null
    return
  }
  nameError.value = validate(name)
  if (!nameError.value) emit('update', { name })
}

function revertName(event: KeyboardEvent): void {
  draft.value = props.status.name
  nameError.value = null
  ;(event.target as HTMLInputElement).blur()
}

// --- Icono y color -----------------------------------------------------
// El selector admite «ninguno», pero con `required` no lo ofrece.
const icon = computed<ProjectIcon | null>({
  get: () => props.status.icon,
  set: (value) => {
    if (value && value !== props.status.icon) emit('update', { icon: value })
  }
})
const color = computed<ProjectColor | null>({
  get: () => props.status.color,
  set: (value) => {
    if (value && value !== props.status.color) emit('update', { color: value })
  }
})

// --- Arrastre ------------------------------------------------------------
/** Solo se arrastra desde el asa: así el campo de nombre sigue dejando seleccionar texto. */
const armed = ref(false)

function onDragStart(event: DragEvent): void {
  if (!armed.value || props.disabled) {
    event.preventDefault()
    return
  }
  emit('dragstart', event)
}

function onDragEnd(): void {
  armed.value = false
  emit('dragend')
}

const inputId = computed(() => `estado-${props.status.id}`)
</script>

<template>
  <li
    class="relative flex flex-col gap-1 py-2"
    :class="dragging ? 'opacity-50' : ''"
    :draggable="armed && !disabled"
    @dragstart="onDragStart"
    @dragend="onDragEnd"
  >
    <span
      v-if="dropAt"
      class="pointer-events-none absolute inset-x-0 h-0.5 rounded-full bg-accent"
      :class="dropAt === 'before' ? '-top-px' : '-bottom-px'"
      aria-hidden="true"
    />
    <div class="flex min-w-0 items-center gap-1.5">
      <span
        class="inline-flex size-6 shrink-0 items-center justify-center rounded-item text-muted"
        :class="disabled ? '' : 'cursor-grab hover:text-text'"
        :title="disabled ? undefined : t('Arrastra para reordenar')"
        aria-hidden="true"
        @pointerdown="armed = true"
        @pointerup="armed = false"
      >
        <GripVertical :size="14" :stroke-width="1.75" />
      </span>

      <PopoverRoot>
        <PopoverTrigger
          :disabled="disabled"
          class="inline-flex size-8 shrink-0 items-center justify-center rounded-item border border-border transition-colors duration-150 hover:bg-surface-hover disabled:pointer-events-none"
          :aria-label="t('Icono y color de {name}', { name: status.name })"
          :title="t('Icono y color')"
        >
          <component
            :is="PROJECT_ICON_COMPONENTS[status.icon]"
            :size="16"
            :stroke-width="1.75"
            :class="PROJECT_COLOR_CLASSES[status.color].text"
            aria-hidden="true"
          />
        </PopoverTrigger>
        <PopoverPortal>
          <PopoverContent
            align="start"
            :side-offset="6"
            :collision-padding="8"
            class="z-30 flex w-[19rem] max-w-[calc(100vw-1rem)] flex-col gap-3 rounded-menu bg-surface p-3 text-text shadow-float"
          >
            <LookPicker
              v-model:icon="icon"
              v-model:color="color"
              :default-icon="Folder"
              :no-icon-label="t('Predeterminado')"
              required
            />
          </PopoverContent>
        </PopoverPortal>
      </PopoverRoot>

      <input
        :id="inputId"
        v-model="draft"
        type="text"
        spellcheck="false"
        :maxlength="STATUS_NAME_MAX"
        :disabled="disabled"
        :aria-label="t('Nombre del estado')"
        :aria-invalid="nameError ? 'true' : undefined"
        :aria-describedby="nameError ? `${inputId}-error` : undefined"
        class="h-8 min-w-0 flex-1 rounded-item border border-border bg-surface px-2 text-sm outline-none focus-visible:border-accent aria-[invalid=true]:border-danger"
        @input="nameError = null"
        @blur="commitName"
        @keydown.enter.prevent="($event.target as HTMLInputElement).blur()"
        @keydown.esc.prevent="revertName"
      />

      <IconButton
        :icon="ArrowUp"
        :label="t('Subir {name}', { name: status.name })"
        :disabled="disabled || index === 0"
        @click="emit('move', -1)"
      />
      <IconButton
        :icon="ArrowDown"
        :label="t('Bajar {name}', { name: status.name })"
        :disabled="disabled || index === total - 1"
        @click="emit('move', 1)"
      />
      <IconButton
        :icon="Trash2"
        :label="t('Eliminar {name}', { name: status.name })"
        :disabled="disabled"
        @click="emit('remove')"
      />
    </div>
    <p
      v-if="nameError"
      :id="`${inputId}-error`"
      class="pl-[4.25rem] text-xs text-danger"
      role="alert"
    >
      {{ nameError }}
    </p>
  </li>
</template>

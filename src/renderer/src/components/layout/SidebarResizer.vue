<script setup lang="ts">
import { t } from '../../i18n'
import { onBeforeUnmount, ref } from 'vue'
import { DEFAULT_SIDEBAR_WIDTH, MIN_SIDEBAR_WIDTH } from '../../lib/sidebar-width'
import { useUiStore } from '../../stores/ui'

/** Paso de las flechas del teclado (px). */
const KEY_STEP = 16

const props = defineProps<{
  /** Ancho que se pinta ahora. */
  width: number
  /** Ancho máximo que admite la ventana en este momento. */
  max: number
}>()
/** Ancho provisional mientras se arrastra; `null` al terminar. */
const emit = defineEmits<{ preview: [width: number | null] }>()

const ui = useUiStore()
const dragging = ref(false)

let startX = 0
let startWidth = 0
let pending: number | null = null
let frame = 0

function clamp(px: number): number {
  return Math.max(MIN_SIDEBAR_WIDTH, Math.min(px, props.max))
}

function setBodyDragging(on: boolean): void {
  document.body.classList.toggle('select-none', on)
  document.body.classList.toggle('cursor-col-resize', on)
}

function onPointerDown(event: PointerEvent): void {
  if (event.button !== 0) return
  event.preventDefault()
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  startX = event.clientX
  startWidth = props.width
  dragging.value = true
  setBodyDragging(true)
}

// Como mucho un cambio de ancho por fotograma.
function onPointerMove(event: PointerEvent): void {
  if (!dragging.value) return
  pending = clamp(startWidth + event.clientX - startX)
  if (frame) return
  frame = requestAnimationFrame(() => {
    frame = 0
    if (pending !== null) emit('preview', pending)
  })
}

function stopDrag(save: boolean): void {
  if (!dragging.value) return
  dragging.value = false
  setBodyDragging(false)
  if (frame) cancelAnimationFrame(frame)
  frame = 0
  if (save && pending !== null) ui.setSidebarWidth(pending)
  pending = null
  emit('preview', null)
}

function onKeydown(event: KeyboardEvent): void {
  const step = event.key === 'ArrowLeft' ? -KEY_STEP : event.key === 'ArrowRight' ? KEY_STEP : 0
  if (!step) return
  event.preventDefault()
  ui.setSidebarWidth(clamp(props.width + step))
}

onBeforeUnmount(() => stopDrag(false))
</script>

<template>
  <div
    role="separator"
    aria-orientation="vertical"
    :aria-valuenow="width"
    :aria-valuemin="MIN_SIDEBAR_WIDTH"
    :aria-valuemax="Math.max(MIN_SIDEBAR_WIDTH, max)"
    :aria-label="t('Cambiar el ancho de la barra lateral')"
    tabindex="0"
    class="group no-drag absolute inset-y-0 right-0 z-10 flex w-1.5 cursor-col-resize justify-end outline-none"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="stopDrag(true)"
    @pointercancel="stopDrag(true)"
    @lostpointercapture="stopDrag(true)"
    @dblclick="ui.setSidebarWidth(DEFAULT_SIDEBAR_WIDTH)"
    @keydown="onKeydown"
  >
    <span
      :class="[
        'h-full w-px transition-colors duration-150',
        dragging
          ? 'bg-accent'
          : 'bg-transparent group-hover:bg-border group-focus-visible:bg-accent'
      ]"
    />
  </div>
</template>

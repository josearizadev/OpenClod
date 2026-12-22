<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

/**
 * Etiquetas de una carpeta o sesión: chips y «+N», con todas en el `title`. Cuántos chips caben
 * lo decide el ancho de la fila (contenedor `@container` del padre): 1 si es estrecha, 2 si no.
 * Se encogen antes que el nombre o la fecha, sin bajar de un mínimo para que siempre se vea alguna.
 *
 * Con `fill` ocupan una línea propia: se miden los chips en una copia invisible y se pintan
 * tantos como quepan en el ancho disponible, más «+N» con el resto.
 */
const props = defineProps<{
  tags: readonly string[]
  /** Chips de 16 px: caben en una línea `text-xs` sin cambiar su alto. */
  compact?: boolean
  /** Llenar el ancho disponible con tantos chips como quepan. */
  fill?: boolean
}>()

const first = computed(() => props.tags[0])
const second = computed(() => props.tags[1])
/** Ocultas con 1 chip (fila estrecha) y con 2 (fila ancha). */
const restNarrow = computed(() => props.tags.length - 1)
const restWide = computed(() => props.tags.length - 2)
const all = computed(() => props.tags.join(', '))

const chip = computed(
  () =>
    `rounded-full bg-surface-hover px-1.5 text-[11px] text-muted ${props.compact ? 'leading-4' : 'leading-[18px]'}`
)

/** Separación entre chips (`gap-1`). */
const GAP = 4
const root = ref<HTMLElement | null>(null)
const ruler = ref<HTMLElement | null>(null)
/** Chips visibles en modo `fill`; hasta medir, todos (el exceso queda recortado). */
const fitCount = ref(Infinity)
const shown = computed(() => props.tags.slice(0, Math.max(1, fitCount.value)))
const rest = computed(() => props.tags.length - shown.value.length)

/**
 * Cuántos chips caben en `available` px: los primeros `k` más «+N» si quedan ocultos, o todos
 * sin «+N». `plus` es el ancho de «+N» con el número mayor posible. Nunca menos de 1.
 */
function countFitting(widths: number[], plus: number, available: number): number {
  const total = widths.reduce((sum, w) => sum + w, 0) + GAP * (widths.length - 1)
  if (total <= available) return widths.length
  let used = plus
  let k = 0
  for (const w of widths) {
    if (used + w + GAP > available) break
    used += w + GAP
    k++
  }
  return Math.max(1, k)
}

function measure(): void {
  if (!root.value || !ruler.value) return
  const nodes = Array.from(ruler.value.children) as HTMLElement[]
  const plus = nodes.pop()?.getBoundingClientRect().width ?? 0
  const widths = nodes.map((n) => n.getBoundingClientRect().width)
  fitCount.value = countFitting(widths, plus, root.value.clientWidth)
}

/** Observa la fila (ancho disponible) y la copia invisible (cambian los chips o la fuente). */
const observer = props.fill ? new ResizeObserver(() => measure()) : null

function observe(): void {
  if (!observer) return
  observer.disconnect()
  if (root.value) observer.observe(root.value)
  if (ruler.value) observer.observe(ruler.value)
}

onMounted(observe)
// Los elementos aparecen y desaparecen con las etiquetas (`v-if`): se vuelven a observar.
watch([root, ruler], observe, { flush: 'post' })

onBeforeUnmount(() => observer?.disconnect())

watch(
  () => props.tags.join('\n'),
  () => {
    if (props.fill) void nextTick(measure)
  }
)
</script>

<template>
  <span
    v-if="first && fill"
    ref="root"
    class="relative flex w-full min-w-0 items-center gap-1 overflow-hidden"
    :title="all"
  >
    <span v-for="(tag, i) in shown" :key="i" :class="chip" class="max-w-24 min-w-0 truncate">{{
      tag
    }}</span>
    <span v-if="rest > 0" :class="chip" class="shrink-0 tabular-nums">+{{ rest }}</span>
    <span
      ref="ruler"
      class="pointer-events-none invisible absolute top-0 left-0 flex w-max gap-1"
      aria-hidden="true"
    >
      <span v-for="(tag, i) in tags" :key="i" :class="chip" class="max-w-24 shrink-0 truncate">{{
        tag
      }}</span>
      <span :class="chip" class="shrink-0 tabular-nums">+{{ tags.length }}</span>
    </span>
  </span>
  <span
    v-else-if="first"
    class="flex min-w-[min(5.5rem,35%)] shrink-[100] items-center gap-1 overflow-hidden"
    :title="all"
  >
    <span :class="chip" class="max-w-24 min-w-0 truncate">{{ first }}</span>
    <span
      v-if="second"
      :class="chip"
      class="hidden max-w-24 min-w-0 shrink-[4] truncate @xs:inline"
      >{{ second }}</span
    >
    <span v-if="restNarrow > 0" :class="chip" class="shrink-0 tabular-nums @xs:hidden"
      >+{{ restNarrow }}</span
    >
    <span v-if="restWide > 0" :class="chip" class="hidden shrink-0 tabular-nums @xs:inline"
      >+{{ restWide }}</span
    >
  </span>
</template>

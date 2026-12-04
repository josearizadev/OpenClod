<script setup lang="ts">
import { t } from '../../i18n'
import { ClipboardPaste, Copy, Scissors, TextCursorInput, TextQuote } from 'lucide-vue-next'
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuRoot,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from 'reka-ui'
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import type { QuoteAuthor } from '../../lib/quotes'
import { useChatStore } from '../../stores/chat'
import { useUiStore } from '../../stores/ui'

/**
 * Menú contextual de edición para toda la app: Cortar, Copiar, Pegar y Seleccionar todo en
 * los campos de texto; Copiar sobre un texto seleccionado; y Citar si la selección está dentro
 * de un mensaje (`data-quote`) de una sesión con compositor (`data-quote-session`). Donde ya
 * hay un menú contextual propio (Reka lo marca con `preventDefault`) no aparece.
 */
const chat = useChatStore()
const ui = useUiStore()

type Field = HTMLInputElement | HTMLTextAreaElement
type Action = 'cut' | 'copy' | 'paste' | 'selectAll' | 'quote'

interface Target {
  field: Field | null
  /** Texto seleccionado (en el campo o en la página). */
  text: string
  /** Rango del campo al abrir, para recuperarlo al volver el foco. */
  range: [number, number] | null
  readOnly: boolean
  secret: boolean
  quote: { sessionId: string; author: QuoteAuthor } | null
}

const open = ref(false)
const point = ref({ x: 0, y: 0 })
const target = ref<Target | null>(null)
const canPaste = ref(false)
let pending: Action | null = null

const TEXT_INPUTS = new Set(['text', 'search', 'url', 'email', 'tel', 'password'])

function fieldOf(element: Element | null): Field | null {
  const field = element?.closest('textarea, input')
  if (field instanceof HTMLTextAreaElement) return field
  if (field instanceof HTMLInputElement && TEXT_INPUTS.has(field.type)) return field
  return null
}

/** Autor y sesión si toda la selección cae dentro de un mismo mensaje citable. */
function quoteOf(selection: Selection): Target['quote'] {
  if (selection.rangeCount === 0) return null
  const node = selection.getRangeAt(0).commonAncestorContainer
  const element = node instanceof Element ? node : node.parentElement
  const message = element?.closest<HTMLElement>('[data-quote]')
  const sessionId = message
    ?.closest<HTMLElement>('[data-quote-session]')
    ?.getAttribute('data-quote-session')
  const author = message?.dataset['quote']
  if (!sessionId || (author !== 'user' && author !== 'assistant')) return null
  return { sessionId, author }
}

/** ¿Cae el clic sobre el texto seleccionado? Con el teclado (sin puntero) vale siempre. */
function hits(selection: Selection, event: MouseEvent): boolean {
  if (event.clientX === 0 && event.clientY === 0) return true
  const slack = 4
  for (let i = 0; i < selection.rangeCount; i++)
    for (const box of selection.getRangeAt(i).getClientRects())
      if (
        event.clientX >= box.left - slack &&
        event.clientX <= box.right + slack &&
        event.clientY >= box.top - slack &&
        event.clientY <= box.bottom + slack
      )
        return true
  return false
}

function read(event: MouseEvent): Target | null {
  const element = event.target instanceof Element ? event.target : null
  if (!element || element.closest('.xterm')) return null
  const field = fieldOf(element)
  if (field) {
    const start = field.selectionStart ?? 0
    const end = field.selectionEnd ?? start
    return {
      field,
      text: field.value.slice(start, end),
      range: [start, end],
      readOnly: field.readOnly || field.disabled,
      secret: field instanceof HTMLInputElement && field.type === 'password',
      quote: null
    }
  }
  const selection = window.getSelection()
  const text = selection && !selection.isCollapsed ? selection.toString() : ''
  if (!selection || text.trim() === '' || !hits(selection, event)) return null
  return {
    field: null,
    text,
    range: null,
    readOnly: true,
    secret: false,
    quote: quoteOf(selection)
  }
}

/** Con el teclado (tecla Menú, `Mayús+F10`) no hay puntero: se abre bajo el elemento. */
function anchorOf(event: MouseEvent, found: Target): { x: number; y: number } {
  if (event.clientX !== 0 || event.clientY !== 0) return { x: event.clientX, y: event.clientY }
  const box = (found.field ?? (event.target as Element)).getBoundingClientRect()
  return { x: box.left + 8, y: box.top + Math.min(box.height, 24) }
}

function onContextMenu(event: MouseEvent): void {
  if (event.defaultPrevented) return
  const found = read(event)
  if (!found) return
  const at = anchorOf(event, found)
  // Los menús contextuales de Reka deciden tras un `nextTick` y marcan el evento con
  // `preventDefault`: se espera a que lo hagan y, si uno se abre, este no.
  window.setTimeout(async () => {
    if (event.defaultPrevented || open.value) return
    target.value = found
    canPaste.value = false
    if (found.field && !found.readOnly) {
      const result = await window.api.system.clipboardHasData()
      canPaste.value = result.ok && result.data
    }
    point.value = at
    await nextTick()
    open.value = true
  }, 0)
}

const field = computed(() => target.value?.field ?? null)
const hasText = computed(() => (target.value?.text ?? '') !== '')
const canCut = computed(() => hasText.value && !target.value?.readOnly && !target.value?.secret)
const canCopy = computed(() => hasText.value && !target.value?.secret)
const canSelectAll = computed(() => (field.value?.value ?? '') !== '')

function choose(action: Action): void {
  pending = action
}

function refocus(): void {
  const current = target.value
  if (!current?.field) return
  current.field.focus({ preventScroll: true })
  if (current.range) current.field.setSelectionRange(current.range[0], current.range[1])
}

async function run(action: Action, current: Target): Promise<void> {
  if (action === 'quote') {
    if (!current.quote) return
    const result = chat.addQuote(current.quote.sessionId, current.quote.author, current.text)
    if (result === 'full') ui.toast(t('Ya hay 10 citas en el mensaje.'), { tone: 'danger' })
    else if (result === 'truncated') ui.toast(t('La cita era muy larga: se ha recortado.'))
    return
  }
  if (action === 'copy' && !current.field) {
    try {
      await navigator.clipboard.writeText(current.text)
    } catch {
      ui.toast(t('No se pudo copiar'), { tone: 'danger' })
    }
    return
  }
  if (action === 'selectAll') {
    current.field?.select()
    return
  }
  await window.api.system.edit(action)
}

/** Al cerrar, el foco vuelve al campo (con su selección) y entonces se ejecuta la acción. */
function onCloseAutoFocus(event: Event): void {
  event.preventDefault()
  const action = pending
  const current = target.value
  pending = null
  if (action !== 'quote') refocus()
  if (action && current) void run(action, current)
}

onMounted(() => window.addEventListener('contextmenu', onContextMenu))
onBeforeUnmount(() => window.removeEventListener('contextmenu', onContextMenu))

const itemClass =
  'flex h-8 cursor-default items-center gap-2 rounded-item px-2 text-sm outline-none select-none data-[highlighted]:bg-surface-hover data-[disabled]:pointer-events-none data-[disabled]:opacity-40'
</script>

<template>
  <DropdownMenuRoot v-model:open="open">
    <DropdownMenuTrigger as-child>
      <span
        aria-hidden="true"
        tabindex="-1"
        class="pointer-events-none fixed size-px opacity-0"
        :style="{ left: `${point.x}px`, top: `${point.y}px` }"
      />
    </DropdownMenuTrigger>
    <DropdownMenuPortal>
      <DropdownMenuContent
        align="start"
        side="bottom"
        :side-offset="2"
        :collision-padding="8"
        class="glass-clear z-50 min-w-52 rounded-menu bg-surface p-1 text-text shadow-float"
        @close-auto-focus="onCloseAutoFocus"
      >
        <template v-if="field">
          <DropdownMenuItem :class="itemClass" :disabled="!canCut" @select="choose('cut')">
            <Scissors :size="16" :stroke-width="1.75" aria-hidden="true" />
            <span class="flex-1">{{ t('Cortar') }}</span>
            <kbd class="text-xs text-muted">Ctrl+X</kbd>
          </DropdownMenuItem>
          <DropdownMenuItem :class="itemClass" :disabled="!canCopy" @select="choose('copy')">
            <Copy :size="16" :stroke-width="1.75" aria-hidden="true" />
            <span class="flex-1">{{ t('Copiar') }}</span>
            <kbd class="text-xs text-muted">Ctrl+C</kbd>
          </DropdownMenuItem>
          <DropdownMenuItem
            :class="itemClass"
            :disabled="!canPaste || target?.readOnly"
            @select="choose('paste')"
          >
            <ClipboardPaste :size="16" :stroke-width="1.75" aria-hidden="true" />
            <span class="flex-1">{{ t('Pegar') }}</span>
            <kbd class="text-xs text-muted">Ctrl+V</kbd>
          </DropdownMenuItem>
          <DropdownMenuSeparator class="my-1 h-px bg-border" />
          <DropdownMenuItem
            :class="itemClass"
            :disabled="!canSelectAll"
            @select="choose('selectAll')"
          >
            <TextCursorInput :size="16" :stroke-width="1.75" aria-hidden="true" />
            <span class="flex-1">{{ t('Seleccionar todo') }}</span>
            <kbd class="text-xs text-muted">Ctrl+A</kbd>
          </DropdownMenuItem>
        </template>
        <template v-else>
          <DropdownMenuItem :class="itemClass" @select="choose('copy')">
            <Copy :size="16" :stroke-width="1.75" aria-hidden="true" />
            <span class="flex-1">{{ t('Copiar') }}</span>
            <kbd class="text-xs text-muted">Ctrl+C</kbd>
          </DropdownMenuItem>
          <template v-if="target?.quote">
            <DropdownMenuSeparator class="my-1 h-px bg-border" />
            <DropdownMenuItem :class="itemClass" @select="choose('quote')">
              <TextQuote :size="16" :stroke-width="1.75" aria-hidden="true" />
              <span class="flex-1">{{ t('Citar') }}</span>
            </DropdownMenuItem>
          </template>
        </template>
      </DropdownMenuContent>
    </DropdownMenuPortal>
  </DropdownMenuRoot>
</template>

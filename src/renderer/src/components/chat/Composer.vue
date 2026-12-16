<script setup lang="ts">
import { t } from '../../i18n'
import { ArrowUp, ChevronDown, Paperclip, Square } from 'lucide-vue-next'
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuRoot,
  DropdownMenuTrigger
} from 'reka-ui'
import { computed, nextTick, onMounted, ref, toRaw, useTemplateRef, watch } from 'vue'
import type { ChatAttachment, ChatMode, ChatModel } from '../../../../shared/chat'
import type { MentionEntry, MentionTarget } from '../../../../shared/files'
import { attachFiles, attachPaths, imageCount, type AttachResult } from '../../lib/attachments'
import {
  extractMentions,
  parseLocal,
  type Delegation,
  type LocalCompose
} from '../../lib/delineante'
import { composeWithQuotes, type Quote } from '../../lib/quotes'
import type { SlashEntry } from '../../lib/slash-commands'
import AttachmentChip from './AttachmentChip.vue'
import QuoteChip from './QuoteChip.vue'
import ModePicker from './ModePicker.vue'
import ModelPicker from './ModelPicker.vue'
import MentionMenu, { type LocalEntry } from './MentionMenu.vue'
import SlashMenu from './SlashMenu.vue'
import Expand from '../ui/Expand.vue'
import BrainPicker from '../delineante/BrainPicker.vue'
import PaulaAvatar from '../delineante/PaulaAvatar.vue'
import { useDelineanteStore } from '../../stores/delineante'
import { usePaulaStore } from '../../stores/paula'

/**
 * Compositor del chat: textarea autoexpandible, selectores de modo y
 * modelo, enviar y detener. Mientras Claude trabaja sigue activo: `Enter` envía (el main
 * lo encola), `Ctrl+Enter` lo envía ya, `Shift+Enter` salto de línea y `Esc` detiene.
 * Adjuntos: clip, pegar y soltar; se envían con el mensaje. `@ruta` menciona un archivo
 * como en la terminal: va tal cual en el texto y Claude Code lo lee. Las citas («Citar» en el
 * menú contextual) van como bloques `> …` delante del texto. Un mensaje que empieza por `@local` es
 * un encargo a Paula: no va a Claude, sale por `delegate`.
 */
const props = defineProps<{
  /** Claude está trabajando: aparece detener y enviar encola. */
  working?: boolean
  /** Compositor bloqueado entero (p. ej. sin carpeta de trabajo). */
  disabled?: boolean
  placeholder?: string
  models?: ChatModel[]
  /** Sin selectores (la sesión aún no ha arrancado). */
  hidePickers?: boolean
  /** Comandos para el autocompletado de `/` (pregunta abierta 6). */
  commands?: SlashEntry[]
  /** Sin adjuntos (p. ej. editando un mensaje de la cola, que no los cambia). */
  noAttach?: boolean
  /** Carpeta de las menciones `@`; sin ella no se sugieren archivos. */
  mentions?: MentionTarget | null
  /** Sesión de incógnito: borde discontinuo a la vista. */
  incognito?: boolean
  /** Encargos a Paula con `@local`; sin esto no se ofrecen (incógnito, «Mi PC»). */
  local?: LocalCompose | null
  /** Compositor de encargos: todo lo escrito es un encargo, sin `@local` delante. */
  jobOnly?: boolean
}>()

const emit = defineEmits<{
  send: [text: string, now: boolean, attachments: ChatAttachment[]]
  delegate: [delegation: Delegation]
  stop: []
}>()

const text = defineModel<string>({ default: '' })
const model = defineModel<string | null>('model', { default: null })
const mode = defineModel<ChatMode>('mode', { default: 'default' })
const attachments = defineModel<ChatAttachment[]>('attachments', { default: () => [] })
const quotes = defineModel<Quote[]>('quotes', { default: () => [] })
const textarea = useTemplateRef<HTMLTextAreaElement>('textarea')

// --- Encargo a Paula ----------------------------------------------------------------
const delineante = useDelineanteStore()
const paula = usePaulaStore()
/** Cerebro elegido en el chip; `null` = el de por defecto (el último usado). */
const brainId = ref<string | null>(null)
const templateNames = computed(() => props.local?.templates.map((tpl) => tpl.name) ?? [])
/** El texto es un encargo: su plantilla y su petición. */
const job = computed(() =>
  props.local ? parseLocal(text.value, templateNames.value, props.jobOnly) : null
)
const configured = computed(() => delineante.status?.state !== 'unconfigured')
/** Paula solo lee texto: con imágenes no se puede encargar. */
const jobImages = computed(() => job.value !== null && imageCount(attachments.value) > 0)

const canSend = computed(() => {
  if (props.disabled) return false
  if (job.value) return configured.value && !jobImages.value && job.value.request !== ''
  return text.value.trim() !== '' || attachments.value.length > 0 || quotes.value.length > 0
})

// --- Adjuntos ---------------------------------------------------------------------------
const attachError = ref<string | null>(null)
const dragging = ref(false)
const canAttach = computed(() => !props.disabled && !props.noAttach)

function add(result: AttachResult): void {
  if (result.attachments.length > 0)
    attachments.value = [...attachments.value, ...result.attachments]
  attachError.value = result.errors[0] ?? null
}

function removeQuote(id: number): void {
  quotes.value = quotes.value.filter((q) => q.id !== id)
  focus()
}

function remove(index: number): void {
  attachments.value = attachments.value.filter((_, i) => i !== index)
  attachError.value = null
  focus()
}

async function pickFiles(): Promise<void> {
  const result = await window.api.system.pickFiles()
  if (result.ok && result.data.length > 0) add(attachPaths(result.data, attachments.value))
  focus()
}

/** Pegar archivos o una captura; si el portapapeles trae texto, se pega el texto. */
async function onPaste(event: ClipboardEvent): Promise<void> {
  const data = event.clipboardData
  if (!canAttach.value || !data || data.files.length === 0) return
  if (data.getData('text/plain').trim() !== '') return
  event.preventDefault()
  add(await attachFiles([...data.files], attachments.value))
}

function hasFiles(event: DragEvent): boolean {
  return event.dataTransfer?.types.includes('Files') ?? false
}

function onDragOver(event: DragEvent): void {
  if (!canAttach.value || !hasFiles(event)) return
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
  dragging.value = true
}

async function onDrop(event: DragEvent): Promise<void> {
  dragging.value = false
  if (!canAttach.value || !hasFiles(event)) return
  event.preventDefault()
  add(await attachFiles([...(event.dataTransfer?.files ?? [])], attachments.value))
  focus()
}

// --- Autocompletado de comandos ---------------------------------------------------------
const MAX_SUGGESTIONS = 8
const dismissed = ref<string | null>(null)
const active = ref(0)
/** `/nombre` sin espacios al principio del texto: lo que se completa. */
const slashQuery = computed(() => /^\/([^\s/]*)$/.exec(text.value)?.[1] ?? null)
const suggestions = computed<SlashEntry[]>(() => {
  const query = slashQuery.value
  if (query === null || dismissed.value === text.value) return []
  const q = query.toLowerCase()
  return (props.commands ?? [])
    .filter((c) => c.name.toLowerCase().startsWith(q))
    .sort((a, b) => a.name.length - b.name.length || a.name.localeCompare(b.name))
    .slice(0, MAX_SUGGESTIONS)
})
watch(suggestions, () => (active.value = 0))

function pick(name: string): void {
  text.value = `/${name} `
  dismissed.value = null
  focus()
}

// --- Menciones de archivos con `@` -------------------------------------------------------
/** Posición del cursor: la mención que se completa es la que acaba justo ahí. */
const caret = ref(0)
function syncCaret(): void {
  caret.value = textarea.value?.selectionStart ?? text.value.length
}

/** Dónde se buscan los archivos: en un encargo, en la carpeta del proyecto. */
const mentionTarget = computed(() =>
  job.value && props.local ? props.local.target : props.mentions
)

/** `@consulta` (o `@"con espacios`) al principio o tras un espacio, pegada al cursor. */
const mention = computed<{ start: number; query: string } | null>(() => {
  if (!mentionTarget.value) return null
  const before = text.value.slice(0, caret.value)
  const match = /(?:^|\s)@(?:"([^"]*)|([^\s"]*))$/.exec(before)
  if (!match) return null
  return { start: match.index + match[0].indexOf('@'), query: match[1] ?? match[2] ?? '' }
})
const mentionItems = ref<MentionEntry[]>([])
const mentionActive = ref(0)
const mentionDismissed = ref<string | null>(null)
const mentionEntries = computed(() =>
  mention.value && mentionDismissed.value !== text.value ? mentionItems.value : []
)
/** `@` al principio del mensaje con lo escrito como prefijo de `local`: Paula, arriba. */
const localEntries = computed<LocalEntry[]>(() => {
  const current = mention.value
  if (!props.local || props.jobOnly || !current || current.start !== 0) return []
  if (mentionDismissed.value === text.value) return []
  if (!'local'.startsWith(current.query.toLowerCase())) return []
  return [
    { template: null, description: t('Encargar a Paula') },
    ...props.local.templates.map((tpl) => ({ template: tpl.name, description: tpl.description }))
  ]
})
const menuCount = computed(() => localEntries.value.length + mentionEntries.value.length)
watch([mentionEntries, localEntries], () => (mentionActive.value = 0))

let mentionTicket = 0
let mentionTimer: number | undefined
watch(
  () => mention.value?.query ?? null,
  (query) => {
    window.clearTimeout(mentionTimer)
    const ticket = ++mentionTicket
    const target = mentionTarget.value
    if (query === null || !target) {
      mentionItems.value = []
      return
    }
    // Espera breve: no se pide una lista por cada tecla al escribir deprisa.
    mentionTimer = window.setTimeout(async () => {
      const result = await window.api.files.mentions({ target: toRaw(target), query })
      if (ticket === mentionTicket) mentionItems.value = result.ok ? result.data : []
    }, 80)
  }
)

/** Sustituye la mención por la ruta elegida: un archivo cierra con espacio, una carpeta sigue. */
function pickMention(entry: MentionEntry): void {
  const quoted = /\s/.test(entry.path)
  const path = entry.dir ? `${entry.path}/` : entry.path
  const inserted = quoted
    ? entry.dir
      ? `@"${path}`
      : `@"${path}" `
    : entry.dir
      ? `@${path}`
      : `@${path} `
  insertMention(inserted)
}

function pickLocal(entry: LocalEntry): void {
  insertMention(entry.template ? `@local ${entry.template} ` : '@local ')
}

/** Elige por posición en el menú: primero las entradas de Paula y luego los archivos. */
function pickMenu(index: number): void {
  const local = localEntries.value
  const entry = local[index]
  if (entry) return pickLocal(entry)
  const file = mentionEntries.value[index - local.length]
  if (file) pickMention(file)
}

function insertMention(inserted: string): void {
  const current = mention.value
  if (!current) return
  const end = caret.value
  text.value = text.value.slice(0, current.start) + inserted + text.value.slice(end)
  const at = current.start + inserted.length
  caret.value = at
  mentionDismissed.value = null
  // Un `keyup` antes del repintado leería el cursor del texto viejo: se fija otra vez.
  void nextTick(() => {
    textarea.value?.setSelectionRange(at, at)
    caret.value = at
    focus()
  })
}

/** El menú abierto (comandos o archivos): mismas teclas para los dos. */
function onMenuKey(event: KeyboardEvent): boolean {
  const slash = suggestions.value.length > 0
  const count = slash ? suggestions.value.length : menuCount.value
  if (count === 0) return false
  const index = slash ? active : mentionActive
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    const step = event.key === 'ArrowDown' ? 1 : -1
    index.value = (index.value + step + count) % count
    return true
  }
  if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey && !event.isComposing)) {
    event.preventDefault()
    if (slash) {
      const choice = suggestions.value[active.value]
      if (choice) pick(choice.name)
    } else {
      pickMenu(mentionActive.value)
    }
    return true
  }
  if (event.key === 'Escape') {
    event.preventDefault()
    if (slash) dismissed.value = text.value
    else mentionDismissed.value = text.value
    return true
  }
  return false
}

const menuId = computed(() =>
  suggestions.value.length > 0
    ? { list: 'slash-menu', option: `slash-${active.value}` }
    : menuCount.value > 0
      ? { list: 'mention-menu', option: `mention-${mentionActive.value}` }
      : null
)

function onKeydown(event: KeyboardEvent): void {
  if (onMenuKey(event)) {
    event.stopImmediatePropagation()
    return
  }
  if (event.key === 'Enter') onEnter(event)
  else if (event.key === 'Escape') onEscape(event)
}

function send(now = false): void {
  // Del propio textarea: el `v-model` del padre puede no haberse propagado aún.
  const typed = (textarea.value?.value ?? text.value).trim()
  if (job.value) return delegate(typed)
  const value =
    quotes.value.length > 0
      ? composeWithQuotes(quotes.value, typed, {
          user: t('Yo escribí:'),
          assistant: t('Claude escribió:')
        })
      : typed
  if (props.disabled || (value === '' && attachments.value.length === 0)) return
  emit('send', value, now, [...attachments.value])
  clear()
}

/** Manda el encargo con sus menciones y sus adjuntos de archivo; nada va a Claude. */
function delegate(typed: string): void {
  const parsed = props.local ? parseLocal(typed, templateNames.value, props.jobOnly) : null
  if (!parsed || !canSend.value || parsed.request === '') return
  const request =
    quotes.value.length > 0
      ? composeWithQuotes(quotes.value, parsed.request, {
          user: t('Yo escribí:'),
          assistant: t('Claude escribió:')
        })
      : parsed.request
  const brain = paula.brains.find((b) => b.id === brainId.value) ?? paula.defaultBrain
  emit('delegate', {
    ...(brain ? { brainId: brain.id } : {}),
    template: parsed.template,
    request,
    mentions: extractMentions(parsed.request),
    attachments: attachments.value.flatMap((a) =>
      a.kind === 'file' ? [{ name: a.name, path: a.path }] : []
    )
  })
  clear()
}

function clear(): void {
  text.value = ''
  caret.value = 0
  attachments.value = []
  quotes.value = []
  attachError.value = null
}

// Durante la composición de un IME, Enter confirma el carácter y no envía.
function onEnter(event: KeyboardEvent): void {
  if (event.shiftKey || event.isComposing) return
  event.preventDefault()
  send(event.ctrlKey || event.metaKey)
}

function onEscape(event: KeyboardEvent): void {
  if (!props.working) return
  event.preventDefault()
  emit('stop')
}

function focus(): void {
  textarea.value?.focus()
}

onMounted(focus)
defineExpose({ focus, textarea })
</script>

<template>
  <div class="flex w-full flex-col gap-2">
    <slot name="above" />
    <!-- Clic en cualquier zona vacía de la tarjeta lleva el foco al texto. -->
    <div
      class="spot flex w-full cursor-text flex-col gap-2 rounded-composer border border-dashed bg-surface p-3 shadow-float"
      :class="dragging ? 'border-accent' : incognito ? 'border-muted/60' : 'border-transparent'"
      @click.self="focus"
      @dragover="onDragOver"
      @dragleave.self="dragging = false"
      @drop="onDrop"
    >
      <SlashMenu :commands="suggestions" :active="active" @pick="pick" @hover="active = $event" />
      <MentionMenu
        v-if="suggestions.length === 0"
        :entries="mentionEntries"
        :local="localEntries"
        :active="mentionActive"
        @pick="pickMention"
        @pick-local="pickLocal"
        @hover="mentionActive = $event"
      />
      <Expand>
        <div v-if="job" class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 px-1 text-sm">
          <span
            class="inline-flex min-w-0 items-center gap-1.5 rounded-full bg-paula-soft py-0.5 pr-2.5 pl-0.5 font-medium text-paula"
          >
            <PaulaAvatar :size="20" />
            <span class="truncate">{{
              job.template
                ? t('Encargo a Paula · {template}', { template: job.template })
                : t('Encargo a Paula')
            }}</span>
          </span>
          <template v-if="!configured">
            <span class="text-muted">{{ t('Paula aún no tiene cerebro.') }}</span>
            <button
              type="button"
              class="rounded-item px-1 font-medium text-accent-text hover:text-accent-hover"
              @click="delineante.openSettings()"
            >
              {{ t('Ir a Ajustes → Paula') }}
            </button>
          </template>
          <template v-else>
            <BrainPicker v-model="brainId" />
            <span class="text-xs text-muted">{{ t('No se envía a Claude') }}</span>
          </template>
        </div>
      </Expand>
      <Expand>
        <ul v-if="quotes.length > 0" class="flex flex-wrap gap-2" :aria-label="t('Citas')">
          <QuoteChip
            v-for="quote in quotes"
            :key="quote.id"
            :quote="quote"
            @remove="removeQuote(quote.id)"
          />
        </ul>
      </Expand>
      <Expand>
        <ul v-if="attachments.length > 0" class="flex flex-wrap gap-2" :aria-label="t('Adjuntos')">
          <AttachmentChip
            v-for="(attachment, index) in attachments"
            :key="attachment.kind === 'file' ? attachment.path : `${index}-${attachment.name}`"
            :attachment="attachment"
            @remove="remove(index)"
          />
        </ul>
      </Expand>
      <p v-if="attachError" class="px-1 text-sm text-danger" role="alert">{{ attachError }}</p>
      <p v-if="jobImages" class="px-1 text-sm text-danger" role="alert">
        {{ t('Paula no lee imágenes: quítalas para hacer el encargo.') }}
      </p>
      <!-- `field-sizing: content` crece con el texto (1 → 12 líneas) sin medir en JS. -->
      <textarea
        ref="textarea"
        v-model="text"
        rows="1"
        :disabled="disabled"
        :placeholder="placeholder ?? t('Escribe un mensaje…')"
        :aria-label="t('Mensaje')"
        class="field-sizing-content max-h-[18rem] min-h-6 w-full resize-none bg-transparent px-1 text-base leading-6 outline-none placeholder:text-muted disabled:cursor-not-allowed"
        :aria-autocomplete="commands || mentions || local ? 'list' : undefined"
        :aria-controls="menuId?.list"
        :aria-activedescendant="menuId?.option"
        @keydown="onKeydown"
        @input="syncCaret"
        @keyup="syncCaret"
        @click="syncCaret"
        @paste="onPaste"
      />

      <div class="flex items-center gap-1" @click.self="focus">
        <button
          v-if="!noAttach"
          type="button"
          :disabled="disabled"
          :aria-label="t('Adjuntar archivos')"
          :title="t('Adjuntar archivos (o pégalos y suéltalos aquí)')"
          class="inline-flex size-8 items-center justify-center rounded-item text-muted transition-colors duration-150 hover:bg-surface-hover hover:text-text disabled:pointer-events-none disabled:opacity-40"
          @click="pickFiles"
        >
          <Paperclip :size="16" :stroke-width="1.75" />
        </button>
        <ModePicker v-if="!hidePickers" v-model="mode" />
        <slot name="tools" />
        <div class="flex-1" @click="focus" />
        <ModelPicker v-if="!hidePickers" v-model="model" :models="models ?? []" />
        <button
          v-if="working"
          type="button"
          :aria-label="t('Detener')"
          :title="t('Detener (Esc)')"
          class="inline-flex size-8 items-center justify-center rounded-item border border-border text-text transition-colors duration-150 hover:bg-surface-hover"
          @click="emit('stop')"
        >
          <Square :size="12" fill="currentColor" :stroke-width="0" aria-hidden="true" />
        </button>
        <div class="flex items-center">
          <button
            v-if="job"
            type="button"
            :title="t('Encargar a Paula (Enter): no se envía a Claude')"
            :disabled="!canSend"
            class="inline-flex h-8 items-center gap-1.5 rounded-item bg-paula px-3 text-sm font-medium text-on-paula transition-opacity duration-150 hover:opacity-90 disabled:opacity-40"
            @click="send(false)"
          >
            <ArrowUp :size="16" :stroke-width="2" aria-hidden="true" />
            {{ t('Encargar a Paula') }}
          </button>
          <button
            v-else
            type="button"
            :aria-label="working ? t('Poner en cola') : t('Enviar')"
            :title="
              working ? t('Poner en cola (Enter) · Enviar ya (Ctrl+Enter)') : t('Enviar (Enter)')
            "
            :disabled="!canSend"
            class="btn-primary inline-flex size-8 items-center justify-center bg-accent text-on-accent transition-colors duration-150 hover:bg-accent-hover disabled:opacity-40 disabled:hover:bg-accent"
            :class="working ? 'rounded-l-item' : 'rounded-item'"
            @click="send(false)"
          >
            <ArrowUp :size="18" :stroke-width="2" aria-hidden="true" />
          </button>
          <!-- Mientras trabaja: menú con «Enviar ya». -->
          <DropdownMenuRoot v-if="working && !job">
            <DropdownMenuTrigger
              :disabled="!canSend"
              :aria-label="t('Más opciones de envío')"
              class="btn-primary inline-flex h-8 w-5 items-center justify-center rounded-r-item border-l border-on-accent/30 bg-accent text-on-accent transition-colors duration-150 hover:bg-accent-hover disabled:opacity-40 disabled:hover:bg-accent"
            >
              <ChevronDown :size="14" :stroke-width="2" aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuPortal>
              <DropdownMenuContent
                align="end"
                side="top"
                :side-offset="6"
                class="z-30 w-64 rounded-menu bg-surface p-1 text-text shadow-float"
              >
                <DropdownMenuItem
                  class="flex min-h-8 cursor-default flex-col items-start gap-0.5 rounded-item px-2 py-1.5 text-sm outline-none select-none data-[highlighted]:bg-surface-hover"
                  @select="send(true)"
                >
                  <span
                    >{{ t('Enviar ya') }}
                    <kbd class="ml-1 text-xs text-muted">Ctrl+Enter</kbd></span
                  >
                  <span class="text-xs text-muted">{{
                    t('Claude lo recibe en el turno en curso')
                  }}</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  class="flex min-h-8 cursor-default flex-col items-start gap-0.5 rounded-item px-2 py-1.5 text-sm outline-none select-none data-[highlighted]:bg-surface-hover"
                  @select="send(false)"
                >
                  <span
                    >{{ t('Poner en cola') }} <kbd class="ml-1 text-xs text-muted">Enter</kbd></span
                  >
                  <span class="text-xs text-muted">{{ t('Se envía al terminar el turno') }}</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenuPortal>
          </DropdownMenuRoot>
        </div>
      </div>
    </div>
  </div>
</template>

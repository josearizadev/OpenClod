<script setup lang="ts">
import { t } from '../i18n'
import { Ghost } from 'lucide-vue-next'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { ChatAttachment, ChatMode, ChromeState } from '../../../shared/chat'
import { effective, type ProjectSettings } from '../../../shared/project-settings'
import ChromeChip from '../components/commands/ChromeChip.vue'
import SlashCommandHost from '../components/commands/SlashCommandHost.vue'
import { slashEntries } from '../lib/slash-commands'
import { imageCount } from '../lib/attachments'
import { useRouter } from 'vue-router'
import Composer from '../components/chat/Composer.vue'
import UserMessage from '../components/chat/UserMessage.vue'
import WelcomeHero from '../components/chat/WelcomeHero.vue'
import WorkdirChip from '../components/chat/WorkdirChip.vue'
import IconButton from '../components/ui/IconButton.vue'
import FolderChip from '../components/sessions/FolderChip.vue'
import ContextChip from '../components/chat/ContextChip.vue'
import SddChip from '../components/spec/SddChip.vue'
import type { SddRole } from '../../../shared/spec'
import type { ComposedContext } from '../../../shared/context'
import { NEW_DRAFT, useChatStore } from '../stores/chat'
import { delegationDraft, useDelegate } from '../composables/useDelegate'
import type { Delegation } from '../lib/delineante'
import OverlapDialog from '../components/delineante/OverlapDialog.vue'
import { useFoldersStore } from '../stores/folders'
import { useProjectsStore } from '../stores/projects'
import { useUiStore } from '../stores/ui'

/**
 * Sesión nueva: bienvenida, compositor y carpeta de trabajo (la del proyecto
 * activo). Al enviar arranca Claude Code y, en cuanto se conoce el id, pasa a la vista de la
 * sesión, que sigue mostrando la respuesta en streaming. El fantasma la hace de incógnito:
 * Claude Code no la guarda y desaparece al cerrar su pestaña.
 */
const chat = useChatStore()
const projects = useProjectsStore()
const ui = useUiStore()
const router = useRouter()
const folders = useFoldersStore()

/** Carpeta de sesiones donde nacerá: solo si se trabaja en la carpeta del proyecto. */
const targetFolder = computed(() =>
  folders.nextFolder && cwd.value === projects.active?.path ? folders.nextFolder : null
)

const cwd = ref<string | null>(projects.active?.path ?? null)
/** Modelo y modo de la sesión nueva: la última elección; «Saltar permisos» no se guarda. */
const model = computed<string | null>({
  get: () => ui.chat.model,
  set: (value) => void ui.setChat({ model: value })
})
watch(
  () => projects.active?.path,
  (path) => {
    if (path && !pending.value) cwd.value = path
  }
)

/** Modo SDD de la sesión nueva (chip «SDD» o tarea de una spec); no existe en incógnito. */
const sdd = computed<SddRole | null>({
  get: () => (ui.incognitoNext ? null : ui.nextSdd),
  set: (value) => (ui.nextSdd = value)
})

/**
 * Contexto de OpenClod que recibirá la sesión (archivos del proyecto y carpeta de sesiones).
 * `contextOn` se puede apagar solo para la próxima sesión.
 */
const context = ref<ComposedContext | null>(null)
const contextOn = ref(true)
let contextTicket = 0
async function loadContext(): Promise<void> {
  const mine = ++contextTicket
  const folder = cwd.value
  if (!folder) {
    context.value = null
    return
  }
  const result = await window.api.context.preview({
    cwd: folder,
    ...(targetFolder.value ? { folderId: targetFolder.value.id } : {}),
    ...(sdd.value ? { sdd: { ...sdd.value } } : {})
  })
  if (mine === contextTicket) context.value = result.ok && result.data.text ? result.data : null
}
watch(
  () => [cwd.value, targetFolder.value?.id, targetFolder.value?.context, sdd.value] as const,
  () => void loadContext(),
  { immediate: true }
)
// Al volver a la ventana (p. ej. tras editar los archivos), se recalcula.
const onFocus = (): void => void loadContext()
window.addEventListener('focus', onFocus)
onBeforeUnmount(() => window.removeEventListener('focus', onFocus))

/** Ajustes del proyecto de la carpeta: su modo y Claude en Chrome. */
const projectSettings = ref<ProjectSettings | null>(null)
/** Elegidos aquí: mandan sobre los del proyecto hasta cambiar de carpeta. */
const picked = ref<ChatMode | null>(null)
const chromeOverride = ref<boolean | null>(null)
watch(
  () => [projects.active?.id, cwd.value] as const,
  async ([projectId, folder]) => {
    projectSettings.value = null
    picked.value = null
    chromeOverride.value = null
    if (!projectId || !folder || folder !== projects.active?.path) return
    const result = await window.api.projectSettings.read(projectId)
    if (result.ok && projectId === projects.active?.id) projectSettings.value = result.data
  },
  { immediate: true }
)

const SAVED_MODES: string[] = ['default', 'acceptEdits', 'plan']
const projectMode = computed<ChatMode | null>(() => {
  const s = projectSettings.value
  const mode = s ? effective(s, (l) => l.defaultMode) : null
  return mode && SAVED_MODES.includes(mode) ? (mode as ChatMode) : null
})
const mode = computed<ChatMode>({
  get: () => picked.value ?? projectMode.value ?? ui.chat.permissionMode,
  set: (value) => {
    picked.value = value
    if (value !== 'bypassPermissions') void ui.setChat({ permissionMode: value })
  }
})

const chrome = computed<ChromeState>(() => {
  const enabled = chromeOverride.value ?? projectSettings.value?.chrome ?? false
  return enabled ? { enabled, status: 'pending' } : { enabled, status: 'off' }
})

const commands = computed(() => slashEntries(chat.catalog.commands))
const host = ref<InstanceType<typeof SlashCommandHost> | null>(null)

function onPlan(text: string): void {
  mode.value = 'plan'
  if (text) void send(text, false, [])
}

const draft = computed({
  get: () => chat.drafts.get(NEW_DRAFT) ?? '',
  set: (value: string) => void chat.drafts.set(NEW_DRAFT, value)
})
const attachments = computed({
  get: () => chat.draftAttachments.get(NEW_DRAFT) ?? [],
  set: (value: ChatAttachment[]) => void chat.draftAttachments.set(NEW_DRAFT, value)
})

/** Solo para la próxima sesión: al empezarla vuelve a apagarse. En `ui`: cambia el marco. */
const incognito = computed({
  get: () => ui.incognitoNext,
  set: (value: boolean) => (ui.incognitoNext = value)
})

/** Mensaje enviado mientras arranca Claude Code. */
const pending = ref<{
  text: string
  attachments: ChatAttachment[]
  chatId: string | null
} | null>(null)
const error = ref<string | null>(null)

async function pickFolder(): Promise<void> {
  const result = await window.api.system.pickFolder()
  if (result.ok && result.data) cwd.value = result.data
}

async function send(text: string, _now: boolean, files: ChatAttachment[]): Promise<void> {
  if (!cwd.value || pending.value) return
  if (files.length === 0 && host.value?.run(text)) return
  error.value = null
  pending.value = { text, attachments: files, chatId: null }
  const result = await chat.start({
    cwd: cwd.value,
    text,
    ...(files.length > 0 ? { attachments: files } : {}),
    model: model.value,
    mode: mode.value,
    ...(chromeOverride.value !== null ? { chrome: chromeOverride.value } : {}),
    ...(incognito.value ? { incognito: true } : {}),
    ...(targetFolder.value ? { folderId: targetFolder.value.id } : {}),
    // Interruptor del contexto apagado: esta sesión empieza sin él.
    ...(context.value && !contextOn.value ? { context: false } : {}),
    ...(sdd.value ? { sdd: sdd.value } : {})
  })
  if (!result.ok) {
    // El texto y los adjuntos no se pierden.
    pending.value = null
    draft.value = text
    attachments.value = files
    error.value = result.error.message
    return
  }
  pending.value = { text, attachments: files, chatId: result.chatId }
}

/**
 * Encargo al Delineante (`@local`): no arranca Claude. Solo en la carpeta del proyecto y fuera de
 * incógnito; el panel se abre para seguirlo.
 */
const delegation = useDelegate({
  sessionId: () => null,
  off: () => incognito.value || cwd.value !== projects.active?.path
})

async function onDelegate(job: Delegation): Promise<void> {
  error.value = null
  if (await delegation.delegate(job)) return
  const back = delegationDraft(job)
  draft.value = back.text
  attachments.value = back.attachments
}

const started = computed(() =>
  pending.value?.chatId ? (chat.sessions.get(pending.value.chatId) ?? null) : null
)

// Con el id de la sesión, a su vista. Si falla antes, el error se ve aquí.
watch(
  () => [started.value?.sessionId, started.value?.error] as const,
  ([sessionId, startError]) => {
    if (sessionId) {
      draft.value = ''
      folders.nextFolderId = null
      ui.nextSdd = null
      contextOn.value = true
      // Tras llegar a la sesión: así el marco de incógnito no parpadea.
      void router.replace(`/sesion/${sessionId}`).then(() => (incognito.value = false))
    } else if (startError && pending.value) {
      draft.value = pending.value.text
      attachments.value = pending.value.attachments
      error.value = startError.message
      pending.value = null
    }
  }
)
</script>

<template>
  <!-- Bienvenida: saludo, compositor y carpeta de trabajo centrados. -->
  <div class="relative flex h-full flex-col items-center justify-center px-6 pb-16">
    <IconButton
      :icon="Ghost"
      :label="incognito ? t('Desactivar incógnito') : t('Activar incógnito')"
      :aria-pressed="incognito"
      :disabled="pending !== null"
      class="absolute top-3 right-4"
      :class="incognito ? 'bg-surface-hover text-text' : ''"
      @click="incognito = !incognito"
    />
    <div class="flex w-full max-w-chat flex-col items-center gap-8">
      <WelcomeHero v-if="!pending" :incognito="incognito" />
      <div v-else class="flex w-full flex-col gap-3">
        <UserMessage :text="pending.text" :images="imageCount(pending.attachments)" pending />
        <p class="text-sm text-muted" role="status">{{ t('Iniciando Claude Code…') }}</p>
      </div>
      <Composer
        v-model="draft"
        v-model:attachments="attachments"
        v-model:model="model"
        v-model:mode="mode"
        :models="chat.catalog.models"
        :commands="commands"
        :mentions="cwd ? { cwd } : null"
        :disabled="!cwd || pending !== null"
        :incognito="incognito"
        :local="delegation.local.value"
        :placeholder="cwd ? t('¿En qué puedo ayudarte?') : t('Elige antes una carpeta de trabajo')"
        @send="send"
        @delegate="onDelegate"
      >
        <template #tools>
          <SddChip v-if="!incognito" v-model="sdd" :disabled="pending !== null" />
          <ChromeChip v-if="chrome.enabled" :chrome="chrome" @open="host?.openChrome()" />
        </template>
      </Composer>
      <p v-if="error" class="-mt-4 w-full text-sm text-danger" role="alert">{{ error }}</p>
      <WorkdirChip
        v-model="cwd"
        class="-mt-4"
        :project="projects.active"
        :readonly="pending !== null"
        @pick="pickFolder"
      />
      <FolderChip
        v-if="targetFolder"
        class="-mt-6"
        :folder="targetFolder"
        :readonly="pending !== null"
        @clear="folders.nextFolderId = null"
      />
      <ContextChip
        v-if="context"
        v-model="contextOn"
        class="-mt-6"
        :context="context"
        :readonly="pending !== null"
      />
      <p v-if="incognito" class="-mt-2 max-w-sm text-center text-sm text-balance text-muted">
        {{
          t(
            'Las sesiones de incógnito no aparecen en tu historial ni en la búsqueda, y se borran al cerrar su pestaña.'
          )
        }}
      </p>
      <SlashCommandHost
        ref="host"
        :session-id="null"
        :cwd="cwd"
        :commands="commands"
        :chrome="chrome"
        @chrome="chromeOverride = $event"
        @plan="onPlan"
        @insert="draft = $event"
      />
      <OverlapDialog :overlap="delegation.overlap.value" />
    </div>
  </div>
</template>

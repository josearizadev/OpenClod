<script setup lang="ts">
import { t } from '../../i18n'
import {
  Copy,
  KeyRound,
  LoaderCircle,
  Pencil,
  Plus,
  Radar,
  Stethoscope,
  Trash2,
  TriangleAlert
} from 'lucide-vue-next'
import { onMounted, ref, watch } from 'vue'
import {
  AgentProfileSchema,
  isLocalUrl,
  type AgentProfile,
  type ConnectionProfile,
  type DiscoveredServer,
  type ProfileTestResult
} from '../../../../shared/local-ai'
import { useDelineanteStore } from '../../stores/delineante'
import DelineanteAvatar from '../delineante/DelineanteAvatar.vue'
import ConfirmDialog from '../ui/ConfirmDialog.vue'
import ConnectionDialog from './ConnectionDialog.vue'
import DirListInput from './DirListInput.vue'
import ProfileTestResultView from './ProfileTestResult.vue'
import SettingRow from './SettingRow.vue'

/**
 * Ajustes → IA local: el Delineante (nombre, perfil, instrucciones, carpetas y límites) y los
 * perfiles de conexión con los servidores locales. Cada cambio se guarda al momento.
 */
const delineante = useDelineanteStore()

onMounted(() => void delineante.load())

/* ── Delineante ── */

const agentDraft = ref<AgentProfile | null>(null)
const agentError = ref<string | null>(null)
// Solo al llegar el perfil: después, el borrador manda (lo que se escribe mientras se guarda no
// se pierde).
watch(
  () => delineante.agent,
  (agent) => {
    if (agent && agentDraft.value?.id !== agent.id)
      agentDraft.value = { ...agent, allowedDirs: [...agent.allowedDirs] }
  },
  { immediate: true }
)

/** Guardados en orden: el siguiente parte de lo que dejó el anterior. */
let saving: Promise<void> = Promise.resolve()

/** Aplica `patch` y guarda; si no es válido, lo explica y no lo guarda. */
function saveAgent(patch: Partial<AgentProfile> = {}): Promise<void> {
  const current = agentDraft.value
  if (!current) return saving
  Object.assign(current, patch)
  const parsed = AgentProfileSchema.safeParse({ ...current, name: current.name.trim() })
  if (!parsed.success) {
    agentError.value = agentIssue(parsed.error.issues[0]?.path[0])
    return saving
  }
  agentError.value = null
  const next = parsed.data
  saving = saving.then(async () => {
    if (JSON.stringify(next) === JSON.stringify(delineante.agent)) return
    if (!(await delineante.saveAgent(next)) && delineante.agent)
      agentDraft.value = { ...delineante.agent, allowedDirs: [...delineante.agent.allowedDirs] }
  })
  return saving
}

function agentIssue(field: PropertyKey | undefined): string {
  switch (field) {
    case 'name':
      return t('Ponle un nombre de 1 a 40 caracteres.')
    case 'instructions':
      return t('Las instrucciones pasan de 8000 caracteres.')
    case 'maxSteps':
      return t('Los pasos van de 5 a 200.')
    case 'maxFiles':
      return t('Los archivos van de 1 a 200.')
    case 'retries':
      return t('Los reintentos van de 0 a 3.')
    default:
      return t('Revisa los datos del Delineante.')
  }
}

function setDirs(dirs: string[]): void {
  void saveAgent({ allowedDirs: dirs })
}

/* ── Perfiles de conexión ── */

const dialogOpen = ref(false)
const dialogInitial = ref<Partial<ConnectionProfile> | null>(null)

function openNew(initial: Partial<ConnectionProfile> | null = null): void {
  dialogInitial.value = initial
  dialogOpen.value = true
}

function edit(profile: ConnectionProfile): void {
  dialogInitial.value = profile
  dialogOpen.value = true
}

/** El primer perfil que se guarda pasa a ser el del Delineante. */
function onSaved(profile: ConnectionProfile): void {
  const agent = agentDraft.value
  if (agent && !agent.connectionId) void saveAgent({ connectionId: profile.id })
}

async function duplicate(profile: ConnectionProfile): Promise<void> {
  const copy: Omit<ConnectionProfile, 'hasKey'> & { hasKey?: boolean } = { ...profile }
  // La clave no se copia: no vuelve del main.
  delete copy.hasKey
  const result = await delineante.saveConnection({
    ...copy,
    id: crypto.randomUUID(),
    name: t('{name} (copia)', { name: profile.name }).slice(0, 60)
  })
  if (!result.ok) return void (listError.value = result.error.message)
  listError.value = null
}

/** El diálogo se cierra antes de avisar de la confirmación: el elegido se guarda aparte. */
const toDelete = ref<ConnectionProfile | null>(null)
const deleteOpen = ref(false)
function askDelete(item: ConnectionProfile): void {
  toDelete.value = item
  deleteOpen.value = true
}
async function confirmDelete(): Promise<void> {
  const profile = toDelete.value
  toDelete.value = null
  if (!profile || !(await delineante.deleteConnection(profile.id))) return
  // El main deja al Delineante sin perfil si usaba este.
  if (agentDraft.value?.connectionId === profile.id) agentDraft.value.connectionId = null
}

const listError = ref<string | null>(null)

/** «Probar» desde la lista: resultado bajo la fila. */
const testing = ref<string | null>(null)
const tests = ref<Record<string, ProfileTestResult | null>>({})
async function test(profile: ConnectionProfile): Promise<void> {
  testing.value = profile.id
  tests.value = { ...tests.value, [profile.id]: null }
  const result = await delineante.test(profile.id)
  tests.value = { ...tests.value, [profile.id]: result }
  if (testing.value === profile.id) testing.value = null
}

/* ── Buscar servidores ── */

const searching = ref(false)
const found = ref<DiscoveredServer[] | null>(null)
async function searchServers(): Promise<void> {
  searching.value = true
  found.value = await delineante.discover()
  searching.value = false
}

function presetLabel(kind: ConnectionProfile['kind']): string {
  return delineante.config?.presets.find((p) => p.kind === kind)?.label ?? kind
}

function fromServer(server: DiscoveredServer): void {
  openNew({
    kind: server.kind,
    name: presetLabel(server.kind),
    baseUrl: server.baseUrl,
    model: server.models[0] ?? ''
  })
}

const sectionTitle = 'mb-1 font-serif text-lg'
const section =
  'spot spot-dots relative isolate divide-y divide-border rounded-item border border-border bg-surface px-4'
const input =
  'h-8 rounded-item border border-border bg-surface px-2 text-sm outline-none focus-visible:border-accent'
const button =
  'inline-flex h-8 items-center gap-1.5 rounded-item border border-border px-3 text-sm transition-colors duration-150 hover:bg-surface-hover disabled:opacity-50'
const iconButton =
  'inline-flex size-8 items-center justify-center rounded-item text-muted transition-colors duration-150 hover:bg-surface-hover hover:text-text disabled:opacity-50'
</script>

<template>
  <section aria-labelledby="ajustes-ia-local">
    <h2 id="ajustes-ia-local" :class="sectionTitle">{{ t('IA local') }}</h2>
    <p class="mb-2 text-xs text-muted">
      {{
        t(
          'El Delineante hace encargos acotados (tests, CRUD, documentación) con un modelo de tu equipo. Escribe @local en el chat para encargarle algo.'
        )
      }}
    </p>

    <div v-if="agentDraft" :class="section">
      <div class="flex items-center gap-2 py-3">
        <DelineanteAvatar :size="28" />
        <h3 class="text-sm font-medium">{{ t('Delineante') }}</h3>
      </div>
      <SettingRow :label="t('Nombre')" for="delineante-nombre">
        <input
          id="delineante-nombre"
          v-model="agentDraft.name"
          type="text"
          maxlength="40"
          :class="[input, 'w-44']"
          @change="saveAgent()"
        />
      </SettingRow>
      <SettingRow
        :label="t('Perfil de conexión')"
        :description="
          delineante.connection
            ? `${delineante.connection.model} · ${delineante.connection.baseUrl}`
            : t('Sin perfil: el Delineante no puede trabajar.')
        "
        for="delineante-perfil"
      >
        <select
          id="delineante-perfil"
          :value="agentDraft.connectionId ?? ''"
          :class="[input, 'max-w-52']"
          @change="saveAgent({ connectionId: ($event.target as HTMLSelectElement).value || null })"
        >
          <option value="">{{ t('Ninguno') }}</option>
          <option v-for="c in delineante.connections" :key="c.id" :value="c.id">
            {{ c.name }}
          </option>
        </select>
      </SettingRow>
      <div class="flex flex-col gap-1 py-3">
        <label for="delineante-instrucciones" class="text-sm">{{ t('Instrucciones') }}</label>
        <p class="text-xs text-muted">
          {{
            t(
              'Normas para todos los encargos, en Markdown: convenciones, estilo, qué no tocar. Cada proyecto añade las de sus plantillas.'
            )
          }}
        </p>
        <textarea
          id="delineante-instrucciones"
          v-model="agentDraft.instructions"
          rows="5"
          maxlength="8000"
          spellcheck="false"
          :placeholder="
            t('Por ejemplo: usa TypeScript estricto y sigue el estilo de los archivos vecinos.')
          "
          class="w-full resize-y rounded-item border border-border bg-bg px-2 py-1.5 font-mono text-[13px] outline-none placeholder:text-muted focus-visible:border-accent"
          @change="saveAgent()"
        />
      </div>
      <div class="flex flex-col gap-1 py-3">
        <span id="delineante-carpetas" class="text-sm">{{ t('Carpetas permitidas') }}</span>
        <p class="text-xs text-muted">
          {{
            t(
              'Dónde puede escribir en los encargos sin plantilla o con una que no fije las suyas. Puede leer todo el proyecto.'
            )
          }}
        </p>
        <DirListInput
          :model-value="agentDraft.allowedDirs"
          :label="t('Carpetas permitidas')"
          @update:model-value="setDirs"
        />
      </div>
      <SettingRow
        :label="t('Pasos por encargo')"
        :description="t('Cada lectura, búsqueda o edición cuenta como un paso.')"
        for="delineante-pasos"
      >
        <input
          id="delineante-pasos"
          v-model.number="agentDraft.maxSteps"
          type="number"
          min="5"
          max="200"
          :class="[input, 'w-20']"
          @change="saveAgent()"
        />
      </SettingRow>
      <SettingRow :label="t('Archivos por encargo')" for="delineante-archivos">
        <input
          id="delineante-archivos"
          v-model.number="agentDraft.maxFiles"
          type="number"
          min="1"
          max="200"
          :class="[input, 'w-20']"
          @change="saveAgent()"
        />
      </SettingRow>
      <SettingRow
        :label="t('Reintentos')"
        :description="t('Veces que vuelve a intentarlo si fallan las comprobaciones.')"
        for="delineante-reintentos"
      >
        <select
          id="delineante-reintentos"
          :value="agentDraft.retries"
          :class="[input, 'w-20']"
          @change="saveAgent({ retries: Number(($event.target as HTMLSelectElement).value) })"
        >
          <option v-for="n in [0, 1, 2, 3]" :key="n" :value="n">{{ n }}</option>
        </select>
      </SettingRow>
      <p v-if="agentError" class="py-2 text-sm text-danger" role="alert">{{ agentError }}</p>
    </div>
    <div v-else class="h-24 animate-pulse rounded-item bg-surface-hover" aria-busy="true" />

    <div class="mt-4 mb-1 flex flex-wrap items-center gap-2">
      <h3 class="flex-1 text-sm font-medium">{{ t('Perfiles de conexión') }}</h3>
      <button type="button" :class="button" :disabled="searching" @click="searchServers">
        <LoaderCircle
          v-if="searching"
          :size="14"
          :stroke-width="1.75"
          class="motion-safe:animate-spin"
          aria-hidden="true"
        />
        <Radar v-else :size="14" :stroke-width="1.75" aria-hidden="true" />
        {{ t('Buscar servidores') }}
      </button>
      <button
        type="button"
        class="btn-primary inline-flex h-8 items-center gap-1 rounded-item bg-accent px-3 text-sm text-on-accent transition-colors duration-150 hover:bg-accent-hover"
        @click="openNew()"
      >
        <Plus :size="14" :stroke-width="2" aria-hidden="true" /> {{ t('Nuevo') }}
      </button>
    </div>

    <div
      v-if="found"
      class="mb-2 flex flex-col gap-1 rounded-item border border-border px-3 py-2"
      role="status"
    >
      <p v-if="found.length === 0" class="text-sm text-muted">
        {{
          t(
            'No hay ningún servidor en los puertos de LM Studio (1234), Ollama (11434), llama.cpp (8080) ni vLLM (8000). Arráncalo o crea un perfil a mano.'
          )
        }}
      </p>
      <div
        v-for="server in found"
        :key="server.baseUrl"
        class="flex min-w-0 items-center gap-2 text-sm"
      >
        <span class="min-w-0 flex-1 truncate">
          {{ presetLabel(server.kind) }}
          <span class="font-mono text-xs text-muted">{{ server.baseUrl }}</span>
          <span class="text-xs text-muted">
            · {{ t('{n} modelos', { n: server.models.length }) }}</span
          >
        </span>
        <button type="button" :class="button" @click="fromServer(server)">
          {{ t('Crear perfil') }}
        </button>
      </div>
    </div>

    <div :class="section">
      <p v-if="delineante.connections.length === 0" class="py-3 text-sm text-muted">
        {{ t('Sin perfiles todavía. Pulsa Buscar servidores o Nuevo.') }}
      </p>
      <div v-for="c in delineante.connections" :key="c.id" class="flex flex-col gap-2 py-3">
        <div class="flex min-w-0 items-center gap-2">
          <div class="min-w-0 flex-1">
            <p class="flex items-center gap-1.5 text-sm">
              <span class="truncate">{{ c.name }}</span>
              <span
                v-if="c.id === delineante.agent?.connectionId"
                class="shrink-0 rounded-full bg-delineante-soft px-1.5 text-xs text-delineante"
              >
                {{ t('Delineante') }}
              </span>
              <KeyRound
                v-if="c.hasKey"
                :size="12"
                :stroke-width="1.75"
                class="shrink-0 text-muted"
                :aria-label="t('Clave guardada')"
              />
              <TriangleAlert
                v-if="!isLocalUrl(c.baseUrl)"
                :size="12"
                :stroke-width="1.75"
                class="shrink-0 text-warning"
                :aria-label="t('Servidor fuera de este equipo')"
              />
            </p>
            <p class="truncate text-xs text-muted" :title="`${c.model} · ${c.baseUrl}`">
              {{ presetLabel(c.kind) }} · <span class="font-mono">{{ c.model }}</span> ·
              <span class="font-mono">{{ c.baseUrl }}</span>
            </p>
          </div>
          <button
            type="button"
            :class="iconButton"
            :title="t('Probar perfil')"
            :aria-label="t('Probar perfil')"
            :disabled="testing === c.id"
            @click="test(c)"
          >
            <Stethoscope :size="16" :stroke-width="1.75" aria-hidden="true" />
          </button>
          <button
            type="button"
            :class="iconButton"
            :title="t('Editar')"
            :aria-label="t('Editar')"
            @click="edit(c)"
          >
            <Pencil :size="16" :stroke-width="1.75" aria-hidden="true" />
          </button>
          <button
            type="button"
            :class="iconButton"
            :title="t('Duplicar')"
            :aria-label="t('Duplicar')"
            @click="duplicate(c)"
          >
            <Copy :size="16" :stroke-width="1.75" aria-hidden="true" />
          </button>
          <button
            type="button"
            :class="iconButton"
            :title="t('Eliminar')"
            :aria-label="t('Eliminar')"
            @click="askDelete(c)"
          >
            <Trash2 :size="16" :stroke-width="1.75" aria-hidden="true" />
          </button>
        </div>
        <ProfileTestResultView
          v-if="testing === c.id || tests[c.id]"
          :result="tests[c.id] ?? null"
          :running="testing === c.id"
          class="rounded-item border border-border px-3 py-2"
        />
      </div>
    </div>
    <p v-if="listError" class="mt-1 text-sm text-danger" role="alert">{{ listError }}</p>

    <ConnectionDialog v-model:open="dialogOpen" :initial="dialogInitial" @saved="onSaved" />
    <ConfirmDialog
      v-model:open="deleteOpen"
      :title="t('¿Eliminar el perfil «{name}»?', { name: toDelete?.name ?? '' })"
      :description="
        toDelete?.id === delineante.agent?.connectionId
          ? t('Es el que usa el Delineante: se quedará sin perfil hasta que elijas otro.')
          : t('Se borra también su clave guardada.')
      "
      :confirm-label="t('Eliminar')"
      danger
      @confirm="confirmDelete"
    />
  </section>
</template>

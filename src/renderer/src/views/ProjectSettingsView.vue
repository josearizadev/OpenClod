<script setup lang="ts">
import { t } from '../i18n'
import { FolderOpen, Plus, TriangleAlert, X } from 'lucide-vue-next'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { MODE_LABELS, type ChatMode } from '../../../shared/chat'
import {
  RULE_PRESETS,
  effective,
  gitRuleState,
  isValidRule,
  withGitRule,
  type GitAction,
  type GitRuleState,
  type ProjectSettings,
  type ProjectSettingsPatch,
  type RuleKind,
  type RulePreset
} from '../../../shared/project-settings'
import { DEFAULT_SPECS_DIR, isSafeRelativeDir } from '../../../shared/spec'
import ChecksSection from '../components/delineante/ChecksSection.vue'
import TemplatesSection from '../components/delineante/TemplatesSection.vue'
import ProjectPluginsSection from '../components/plugins/ProjectPluginsSection.vue'
import SettingRow from '../components/settings/SettingRow.vue'
import SettingSwitch from '../components/settings/SettingSwitch.vue'
import StatusesSection from '../components/settings/StatusesSection.vue'
import { useDelineanteStore } from '../stores/delineante'
import { usePaulaStore } from '../stores/paula'
import { useProjectsStore } from '../stores/projects'
import { useUiStore } from '../stores/ui'

/**
 * Ajustes del proyecto: permisos y modo por defecto del archivo
 * personal del proyecto (`.claude/settings.local.json`), Git y Claude en Chrome. Cada cambio se
 * guarda al momento; si el archivo cambió en disco (p. ej. por «Permitir siempre»), se recarga y
 * no se pisa.
 */
const route = useRoute()
const ui = useUiStore()
const projects = useProjectsStore()
const delineante = useDelineanteStore()
const paula = usePaulaStore()

const projectId = computed(() => String(route.params['id'] ?? ''))
const project = computed(() => projects.projects.find((p) => p.id === projectId.value) ?? null)

const settings = ref<ProjectSettings | null>(null)
const error = ref<string | null>(null)
const saving = ref(false)

async function load(): Promise<void> {
  error.value = null
  const result = await window.api.projectSettings.read(projectId.value)
  if (!result.ok) {
    error.value = result.error.message
    settings.value = null
    return
  }
  settings.value = result.data
}

watch(projectId, () => void load())

/** Plantillas y comprobaciones del Delineante; no trabaja en «Mi PC». */
const withDelineante = computed(
  () => ui.paulaEnabled && !!project.value && project.value.kind !== 'computer'
)
watch(
  [projectId, withDelineante],
  ([id, on]) => {
    if (on) void delineante.loadProject(id)
  },
  { immediate: true }
)
// Tras cambiar la carpeta, el archivo personal es el de la ruta nueva.
watch(
  () => project.value?.path,
  (path, before) => {
    if (path && before && path !== before) void load()
  }
)

/** Cambiar la carpeta: ruta escrita o elegida en el explorador; el error, junto al campo. */
const folderInput = ref('')
const folderError = ref<string | null>(null)
const checkingFolder = ref(false)

async function relocate(path?: string): Promise<void> {
  const current = project.value
  if (!current || checkingFolder.value) return
  if (path !== undefined && !path.trim()) return
  checkingFolder.value = true
  folderError.value = null
  const outcome = await projects.askRelocate(current, path?.trim())
  checkingFolder.value = false
  if (typeof outcome === 'object') folderError.value = outcome.error
  else if (outcome === 'unchanged') folderError.value = t('El proyecto ya usa esa carpeta.')
  else if (outcome === 'asked') folderInput.value = ''
}
onMounted(() => {
  ui.pageTitle = t('Ajustes del proyecto')
  void load()
  if (ui.paulaEnabled && !paula.config) void paula.load()
})
onBeforeUnmount(() => (ui.pageTitle = null))

const local = computed(() => settings.value?.local ?? null)
const readOnly = computed(() => local.value?.invalid === true)

/** Escribe el archivo personal con las reglas y lo que cambie `extra`. */
async function save(
  rules: Pick<ProjectSettingsPatch, 'allow' | 'ask' | 'deny'>,
  extra: Pick<ProjectSettingsPatch, 'defaultMode' | 'coAuthor'> = {}
): Promise<boolean> {
  const current = local.value
  if (!current || saving.value) return false
  saving.value = true
  const result = await window.api.projectSettings.write({
    projectId: projectId.value,
    expectedHash: current.hash,
    allow: [...rules.allow],
    ask: [...rules.ask],
    deny: [...rules.deny],
    ...extra
  })
  saving.value = false
  if (!result.ok) {
    ui.toast(t('No se pudo guardar: {error}', { error: result.error.message }), { tone: 'danger' })
    return false
  }
  settings.value = result.data.settings
  if (!result.data.ok) {
    ui.toast(
      t(
        'Los ajustes cambiaron en disco (quizá desde una sesión). Se han recargado: repite el cambio.'
      ),
      {
        tone: 'danger'
      }
    )
    return false
  }
  return true
}

function rulesOf(): Pick<ProjectSettingsPatch, 'allow' | 'ask' | 'deny'> {
  const l = local.value
  return { allow: [...(l?.allow ?? [])], ask: [...(l?.ask ?? [])], deny: [...(l?.deny ?? [])] }
}

// --- Modo por defecto -----------------------------------------------------

const MODES: ChatMode[] = ['default', 'acceptEdits', 'plan']
const modeValue = computed(() => local.value?.defaultMode ?? '')
/** Un modo que la app no ofrece (p. ej. puesto a mano): se muestra y se conserva. */
const otherMode = computed(() => {
  const mode = local.value?.defaultMode
  return mode && !(MODES as string[]).includes(mode) ? mode : null
})
const inheritedMode = computed(() => {
  const s = settings.value
  if (!s) return null
  return effective(
    { local: { ...s.local, defaultMode: null }, shared: s.shared, user: s.user },
    (l) => l.defaultMode
  )
})

function setMode(value: string): void {
  if (value === otherMode.value) return
  void save(rulesOf(), {
    defaultMode: value === '' ? null : (value as 'default' | 'acceptEdits' | 'plan')
  })
}

function modeLabel(mode: string): string {
  return mode in MODE_LABELS ? t(MODE_LABELS[mode as ChatMode]) : mode
}

// --- Accesos rápidos y reglas ----------------------------------------------

function presetOn(preset: RulePreset): boolean {
  const allow = local.value?.allow ?? []
  return preset.rules.every((r) => allow.includes(r))
}

function togglePreset(preset: RulePreset, on: boolean): void {
  const rules = rulesOf()
  const own = new Set(preset.rules)
  rules.allow = rules.allow.filter((r) => !own.has(r))
  if (on) rules.allow.push(...preset.rules)
  void save(rules)
}

const KINDS: { kind: RuleKind; label: string; hint: string }[] = [
  { kind: 'allow', label: t('Permitir'), hint: t('Sin preguntar') },
  {
    kind: 'ask',
    label: t('Preguntar'),
    hint: t('Siempre pide permiso, aunque otra regla lo permita')
  },
  { kind: 'deny', label: t('Denegar'), hint: t('Claude no puede usarlo') }
]

const newRule = ref('')
const newKind = ref<RuleKind>('allow')
const ruleError = computed(() =>
  newRule.value.trim() !== '' && !isValidRule(newRule.value)
    ? t('Formato: Herramienta o Herramienta(patrón), p. ej. Bash(npm run test *)')
    : null
)

async function addRule(): Promise<void> {
  const rule = newRule.value.trim()
  if (!rule || ruleError.value) return
  const rules = rulesOf()
  for (const kind of ['allow', 'ask', 'deny'] as const)
    rules[kind] = rules[kind].filter((r) => r !== rule)
  rules[newKind.value].push(rule)
  if (await save(rules)) newRule.value = ''
}

function removeRule(kind: RuleKind, rule: string): void {
  const rules = rulesOf()
  rules[kind] = rules[kind].filter((r) => r !== rule)
  void save(rules)
}

/** Reglas de las otras capas (solo lectura). */
const inherited = computed(() => {
  const s = settings.value
  if (!s) return []
  const out: { source: string; kind: RuleKind; rule: string }[] = []
  for (const [source, layer] of [
    [t('Compartido del proyecto'), s.shared],
    [t('Del usuario'), s.user]
  ] as const) {
    for (const { kind } of KINDS) for (const rule of layer[kind]) out.push({ source, kind, rule })
  }
  return out
})
const kindLabel = (kind: RuleKind): string => KINDS.find((k) => k.kind === kind)?.label ?? kind

// --- Git -------------------------------------------------------------------

const coAuthor = computed({
  get: () => (settings.value ? (effective(settings.value, (l) => l.coAuthor) ?? true) : true),
  set: (value: boolean) => void save(rulesOf(), { coAuthor: value })
})

const GIT_STATES: { value: GitRuleState; label: string }[] = [
  { value: 'inherit', label: t('Según las demás reglas') },
  { value: 'ask', label: t('Preguntar siempre') },
  { value: 'allow', label: t('Permitir sin preguntar') },
  { value: 'deny', label: t('No permitir') }
]

function gitState(action: GitAction): GitRuleState {
  return local.value ? gitRuleState(local.value, action) : 'inherit'
}

function setGit(action: GitAction, state: GitRuleState): void {
  if (!local.value) return
  void save(withGitRule(local.value, action, state))
}

// --- Claude en Chrome -----------------------------------------------------------

const chrome = computed({
  get: () => settings.value?.chrome ?? false,
  set: async (value: boolean) => {
    const result = await window.api.projectSettings.setChrome(projectId.value, value)
    if (!result.ok)
      return ui.toast(t('No se pudo guardar: {error}', { error: result.error.message }), {
        tone: 'danger'
      })
    if (settings.value) settings.value = { ...settings.value, chrome: value }
  }
})

// --- Modo SDD ---------------------------------------------------------------------

/** Carpeta de specs escrita; se guarda al enviar (o al salir del campo). */
const specsInput = ref('')
const specsError = ref<string | null>(null)
watch(
  () => settings.value?.specsDir,
  (dir) => {
    specsInput.value = dir ?? DEFAULT_SPECS_DIR
    specsError.value = null
  },
  { immediate: true }
)

async function saveSpecsDir(): Promise<void> {
  // Se admiten «\» y «/» al final, como se copian del explorador.
  const dir = specsInput.value.trim().replace(/\\/g, '/').replace(/\/+$/, '')
  if (dir === (settings.value?.specsDir ?? DEFAULT_SPECS_DIR)) {
    specsInput.value = dir
    return
  }
  if (!isSafeRelativeDir(dir)) {
    specsError.value = t(
      'Escribe una ruta dentro de la carpeta del proyecto, relativa y sin «..» (p. ej. docs/specs).'
    )
    return
  }
  specsError.value = null
  const result = await window.api.projectSettings.setSpecsDir(
    projectId.value,
    dir === DEFAULT_SPECS_DIR ? null : dir
  )
  if (!result.ok) {
    specsError.value = result.error.message
    return
  }
  if (settings.value) settings.value = { ...settings.value, specsDir: dir }
}

/** Ajuste general de dónde guardar las specs (para la opción «Como en los ajustes generales»). */
const generalSpecs = ref<'app' | 'project' | null>(null)
void window.api.settings.get().then((r) => {
  if (r.ok) generalSpecs.value = r.data.specs.location
})

/** Sitio de las specs nuevas: `''` = como en los ajustes generales. */
async function setSpecsLocation(value: string): Promise<void> {
  const location = value === 'app' || value === 'project' ? value : null
  const result = await window.api.projectSettings.setSpecsLocation(projectId.value, location)
  if (!result.ok)
    return ui.toast(t('No se pudo guardar: {error}', { error: result.error.message }), {
      tone: 'danger'
    })
  // El sitio efectivo y la carpeta del almacén los calcula el main.
  const fresh = await window.api.projectSettings.read(projectId.value)
  if (fresh.ok && settings.value) {
    const { specsLocation, specsEffective, specsStorePath } = fresh.data
    settings.value = { ...settings.value, specsLocation, specsEffective, specsStorePath }
  }
}

async function openSpecsStore(): Promise<void> {
  const result = await window.api.specStore.open(projectId.value)
  if (!result.ok) ui.toast(result.error.message, { tone: 'danger' })
}

function resetSpecsDir(): void {
  specsInput.value = DEFAULT_SPECS_DIR
  void saveSpecsDir()
}

const sectionTitle = 'mb-1 font-serif text-lg'
const section =
  'spot spot-dots relative isolate divide-y divide-border rounded-item border border-border bg-surface px-4'
const select = 'h-8 rounded-item border border-border bg-surface px-2 text-sm disabled:opacity-50'
</script>

<template>
  <div class="mx-auto flex w-full max-w-[40rem] flex-col gap-8 px-6 py-8">
    <header class="flex flex-col gap-0.5">
      <h2 class="font-serif text-2xl">{{ project?.name ?? t('Proyecto') }}</h2>
      <p class="truncate font-mono text-xs text-muted" :title="local?.path">
        {{ local?.path ?? project?.path ?? '' }}
      </p>
    </header>

    <section v-if="project && project.kind !== 'computer'" aria-labelledby="proyecto-carpeta">
      <h2 id="proyecto-carpeta" :class="sectionTitle">{{ t('Carpeta') }}</h2>
      <p class="mb-2 text-xs text-muted">
        {{
          t(
            'Si has movido o renombrado la carpeta, elige su nueva ubicación: se conservan las conversaciones, la memoria de Claude, las carpetas de sesiones y el contexto.'
          )
        }}
      </p>
      <div :class="section" class="flex flex-col gap-3 py-3">
        <div class="flex min-w-0 items-center gap-2">
          <p class="min-w-0 flex-1 truncate font-mono text-xs" :title="project.path">
            {{ project.path }}
          </p>
          <span
            v-if="project.missing"
            class="flex shrink-0 items-center gap-1 text-xs text-warning"
          >
            <TriangleAlert :size="14" :stroke-width="1.75" aria-hidden="true" />
            {{ t('Carpeta no encontrada') }}
          </span>
        </div>
        <form class="flex flex-wrap gap-2" @submit.prevent="relocate(folderInput)">
          <input
            v-model="folderInput"
            type="text"
            spellcheck="false"
            :placeholder="t('Pega o escribe la nueva ruta')"
            :aria-label="t('Nueva ruta de la carpeta')"
            :aria-invalid="folderError ? 'true' : undefined"
            class="h-8 min-w-48 flex-1 rounded-item border border-border bg-surface px-2 font-mono text-xs outline-none focus-visible:border-accent"
            @input="folderError = null"
          />
          <button
            type="submit"
            :disabled="!folderInput.trim() || checkingFolder"
            class="btn-primary h-8 rounded-item bg-accent px-3 text-sm text-on-accent transition-colors duration-150 hover:bg-accent-hover disabled:opacity-60"
          >
            {{ t('Cambiar') }}
          </button>
          <button
            type="button"
            :disabled="checkingFolder"
            class="inline-flex h-8 items-center gap-1.5 rounded-item border border-border px-3 text-sm transition-colors duration-150 hover:bg-surface-hover disabled:opacity-60"
            @click="relocate()"
          >
            <FolderOpen :size="14" :stroke-width="1.75" aria-hidden="true" />
            {{ t('Elegir carpeta…') }}
          </button>
        </form>
        <p v-if="folderError" class="text-sm text-danger" role="alert">{{ folderError }}</p>
      </div>
    </section>

    <p v-if="error" class="text-danger" role="alert">{{ error }}</p>
    <p
      v-else-if="readOnly"
      class="rounded-item border border-warning px-3 py-2 text-sm"
      role="alert"
    >
      <code class="font-mono">settings.local.json</code>
      {{ t('no es JSON válido. Corrígelo a mano para poder cambiar aquí los ajustes.') }}
    </p>

    <template v-if="settings && local">
      <section aria-labelledby="proyecto-permisos">
        <h2 id="proyecto-permisos" :class="sectionTitle">{{ t('Permisos') }}</h2>
        <p class="mb-2 text-xs text-muted">
          {{
            t(
              'Se guardan en el archivo personal del proyecto y valen para todas sus sesiones, en la app y en la terminal. Se aplican a las sesiones que empiecen o se reanuden a partir de ahora.'
            )
          }}
        </p>
        <div :class="section">
          <SettingRow
            :label="t('Modo al empezar')"
            for="proyecto-modo"
            :description="
              inheritedMode && !local.defaultMode
                ? t('Heredado: {mode}', { mode: modeLabel(inheritedMode) })
                : t('Modo de permisos de las sesiones nuevas.')
            "
          >
            <select
              id="proyecto-modo"
              :value="modeValue"
              :disabled="readOnly || saving"
              :class="select"
              @change="setMode(($event.target as HTMLSelectElement).value)"
            >
              <option value="">{{ t('La última que elegí') }}</option>
              <option v-for="mode in MODES" :key="mode" :value="mode">
                {{ t(MODE_LABELS[mode]) }}
              </option>
              <option v-if="otherMode" :value="otherMode">{{ otherMode }}</option>
            </select>
          </SettingRow>
          <SettingRow
            v-for="preset in RULE_PRESETS"
            :key="preset.id"
            :label="t(preset.label)"
            :description="`${t(preset.hint)} · ${preset.rules.join(', ')}`"
            :for="`preset-${preset.id}`"
          >
            <SettingSwitch
              :id="`preset-${preset.id}`"
              :model-value="presetOn(preset)"
              :disabled="readOnly || saving"
              @update:model-value="togglePreset(preset, $event)"
            />
          </SettingRow>
        </div>
      </section>

      <section aria-labelledby="proyecto-reglas">
        <h2 id="proyecto-reglas" :class="sectionTitle">{{ t('Reglas') }}</h2>
        <p class="mb-2 text-xs text-muted">
          {{
            t(
              'Denegar manda sobre preguntar, y preguntar sobre permitir. «Permitir siempre» en una petición de permiso con «en este proyecto» también las añade aquí.'
            )
          }}
        </p>
        <div class="flex flex-col gap-3 rounded-item border border-border bg-surface p-4">
          <div v-for="k in KINDS" :key="k.kind" class="flex flex-col gap-1">
            <p class="text-sm">
              {{ k.label }} <span class="text-xs text-muted">· {{ k.hint }}</span>
            </p>
            <ul v-if="local[k.kind].length > 0" class="flex flex-wrap gap-1.5">
              <li
                v-for="rule in local[k.kind]"
                :key="rule"
                class="inline-flex max-w-full items-center gap-1 rounded-item border border-border py-0.5 pr-0.5 pl-2"
              >
                <code class="min-w-0 truncate font-mono text-[12px]" :title="rule">{{ rule }}</code>
                <button
                  type="button"
                  class="inline-flex size-5 shrink-0 items-center justify-center rounded-[4px] text-muted hover:bg-surface-hover hover:text-text disabled:opacity-50"
                  :aria-label="t('Quitar {name}', { name: rule })"
                  :disabled="readOnly || saving"
                  @click="removeRule(k.kind, rule)"
                >
                  <X :size="12" :stroke-width="2" aria-hidden="true" />
                </button>
              </li>
            </ul>
            <p v-else class="text-xs text-muted">{{ t('Ninguna.') }}</p>
          </div>

          <form class="flex flex-col gap-1 border-t border-border pt-3" @submit.prevent="addRule">
            <div class="flex gap-2">
              <select
                v-model="newKind"
                :aria-label="t('Tipo de regla')"
                :class="select"
                :disabled="readOnly"
              >
                <option v-for="k in KINDS" :key="k.kind" :value="k.kind">{{ k.label }}</option>
              </select>
              <input
                v-model="newRule"
                maxlength="600"
                spellcheck="false"
                :aria-label="t('Regla')"
                placeholder="Bash(npm run test *)"
                :disabled="readOnly"
                class="h-8 min-w-0 flex-1 rounded-item border border-border bg-bg px-2 font-mono text-[13px] outline-none placeholder:text-muted focus-visible:border-accent"
              />
              <button
                type="submit"
                class="btn-primary inline-flex h-8 items-center gap-1 rounded-item bg-accent px-3 text-sm text-on-accent hover:bg-accent-hover disabled:opacity-50"
                :disabled="readOnly || saving || !newRule.trim() || !!ruleError"
              >
                <Plus :size="14" :stroke-width="2" aria-hidden="true" /> {{ t('Añadir') }}
              </button>
            </div>
            <p v-if="ruleError" class="text-xs text-danger">{{ ruleError }}</p>
          </form>

          <details v-if="inherited.length > 0" class="border-t border-border pt-3 text-sm">
            <summary class="cursor-default text-muted">
              {{ t('Reglas de otros archivos ({n}, solo lectura)', { n: inherited.length }) }}
            </summary>
            <ul class="mt-2 flex flex-col gap-1">
              <li
                v-for="r in inherited"
                :key="`${r.source}-${r.kind}-${r.rule}`"
                class="flex min-w-0 items-baseline gap-2 text-xs"
              >
                <span class="shrink-0 text-muted">{{ r.source }} · {{ kindLabel(r.kind) }}</span>
                <code class="min-w-0 truncate font-mono" :title="r.rule">{{ r.rule }}</code>
              </li>
            </ul>
          </details>
        </div>
      </section>

      <section aria-labelledby="proyecto-git">
        <h2 id="proyecto-git" :class="sectionTitle">Git</h2>
        <div :class="section">
          <SettingRow
            :label="t('Coautoría de Claude')"
            for="proyecto-coautor"
            :description="
              t('Añadir «Co-Authored-By: Claude» a los commits y la firma de Claude Code a los PR.')
            "
          >
            <SettingSwitch
              id="proyecto-coautor"
              v-model="coAuthor"
              :disabled="readOnly || saving"
            />
          </SettingRow>
          <SettingRow
            v-for="action in ['commit', 'push'] as const"
            :key="action"
            :label="action === 'commit' ? t('Hacer commit') : t('Hacer push')"
            :for="`proyecto-git-${action}`"
            :description="
              action === 'commit'
                ? t('Si Claude puede ejecutar git commit por su cuenta.')
                : t('Si Claude puede ejecutar git push por su cuenta.')
            "
          >
            <select
              :id="`proyecto-git-${action}`"
              :value="gitState(action)"
              :disabled="readOnly || saving"
              :class="select"
              @change="setGit(action, ($event.target as HTMLSelectElement).value as GitRuleState)"
            >
              <option v-for="s in GIT_STATES" :key="s.value" :value="s.value">{{ s.label }}</option>
            </select>
          </SettingRow>
        </div>
      </section>

      <section aria-labelledby="proyecto-chrome">
        <h2 id="proyecto-chrome" :class="sectionTitle">{{ t('Claude en Chrome') }}</h2>
        <div :class="section">
          <SettingRow
            :label="t('Usar Claude en Chrome')"
            for="proyecto-chrome-switch"
            :description="
              t(
                'Las sesiones del proyecto pueden manejar tu Chrome (necesita la extensión Claude in Chrome). En una sesión, también con /chrome.'
              )
            "
          >
            <SettingSwitch id="proyecto-chrome-switch" v-model="chrome" />
          </SettingRow>
        </div>
      </section>

      <section aria-labelledby="proyecto-sdd">
        <h2 id="proyecto-sdd" :class="sectionTitle">{{ t('Modo SDD') }}</h2>
        <p class="mb-2 text-xs text-muted">
          {{
            t(
              'Dónde están las specs del proyecto: ahí se crean las nuevas al planificar y de ahí salen las carpetas SDD.'
            )
          }}
        </p>
        <div :class="section" class="mb-2">
          <SettingRow
            :label="t('Dónde guardar las specs')"
            :description="
              settings.specsEffective === 'app'
                ? t('En OpenClod, fuera del proyecto: no dependen de la rama ni de git.')
                : t('En la carpeta de specs del proyecto: se versionan con él.')
            "
            for="proyecto-specs-sitio"
          >
            <select
              id="proyecto-specs-sitio"
              :value="settings.specsLocation ?? ''"
              class="h-8 rounded-item border border-border bg-surface px-2 text-sm"
              @change="setSpecsLocation(($event.target as HTMLSelectElement).value)"
            >
              <option value="">
                {{
                  t('Como en los ajustes generales ({place})', {
                    place:
                      (generalSpecs ??
                        (settings.specsLocation === null ? settings.specsEffective : null)) ===
                      'project'
                        ? t('En el proyecto')
                        : t('En OpenClod')
                  })
                }}
              </option>
              <option value="app">{{ t('En OpenClod') }}</option>
              <option value="project">{{ t('En el proyecto') }}</option>
            </select>
          </SettingRow>
          <SettingRow
            v-if="settings.specsEffective === 'app'"
            :label="t('Carpeta en OpenClod')"
            :description="
              settings.specsStorePath
                ? ''
                : t('Se crea la primera vez que planificas con SDD en este proyecto.')
            "
          >
            <template v-if="settings.specsStorePath" #extra>
              <p class="mt-1 truncate font-mono text-xs" :title="settings.specsStorePath">
                {{ settings.specsStorePath }}
              </p>
            </template>
            <button
              v-if="settings.specsStorePath"
              type="button"
              class="inline-flex h-8 items-center gap-1.5 rounded-item border border-border px-3 text-sm hover:bg-surface-hover"
              @click="openSpecsStore"
            >
              {{ t('Abrir carpeta') }}
            </button>
          </SettingRow>
        </div>
        <form
          v-if="settings.specsEffective === 'project'"
          :class="section"
          class="flex flex-col gap-2 py-3"
          @submit.prevent="saveSpecsDir"
        >
          <label for="proyecto-specs" class="text-sm">{{ t('Carpeta de specs') }}</label>
          <div class="flex gap-2">
            <input
              id="proyecto-specs"
              v-model="specsInput"
              type="text"
              spellcheck="false"
              maxlength="512"
              :placeholder="DEFAULT_SPECS_DIR"
              :aria-invalid="specsError ? 'true' : undefined"
              class="h-8 min-w-0 flex-1 rounded-item border border-border bg-surface px-2 font-mono text-xs outline-none focus-visible:border-accent"
              @input="specsError = null"
              @blur="saveSpecsDir"
            />
            <button
              v-if="(settings.specsDir ?? DEFAULT_SPECS_DIR) !== DEFAULT_SPECS_DIR"
              type="button"
              class="h-8 shrink-0 rounded-item border border-border px-3 text-sm transition-colors duration-150 hover:bg-surface-hover"
              @click="resetSpecsDir"
            >
              {{ t('Restablecer') }}
            </button>
          </div>
          <p class="text-xs text-muted">
            {{
              t('Relativa a la carpeta del proyecto. Por defecto, {dir}.', {
                dir: DEFAULT_SPECS_DIR
              })
            }}
          </p>
          <p v-if="specsError" class="text-sm text-danger" role="alert">{{ specsError }}</p>
        </form>
      </section>
    </template>

    <StatusesSection v-if="project" :project-id="projectId" />

    <ProjectPluginsSection
      v-if="project && project.kind !== 'computer'"
      :project-id="projectId"
      :missing="project.missing"
    />

    <template v-if="withDelineante">
      <TemplatesSection :project-id="projectId" />
      <ChecksSection :project-id="projectId" />
    </template>
  </div>
</template>

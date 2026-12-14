import type { ServerKind, ServerPreset } from '../../../shared/local-ai'
import { t } from '../../i18n'

/** Servidores locales conocidos: puerto por defecto y particularidades. */

interface PresetDef {
  kind: ServerKind
  label: string
  port: number | null
  /** `owned_by` con el que se identifica en `/v1/models`. */
  ownedBy: readonly string[]
  /** Carga los modelos descargados al usarlos aunque no estén en la lista. */
  loadsOnDemand: boolean
}

const PRESETS: readonly PresetDef[] = [
  {
    kind: 'lmstudio',
    label: 'LM Studio',
    port: 1234,
    ownedBy: ['organization_owner'],
    loadsOnDemand: true
  },
  { kind: 'ollama', label: 'Ollama', port: 11434, ownedBy: ['library'], loadsOnDemand: false },
  { kind: 'llamacpp', label: 'llama.cpp', port: 8080, ownedBy: ['llamacpp'], loadsOnDemand: false },
  { kind: 'vllm', label: 'vLLM', port: 8000, ownedBy: ['vllm'], loadsOnDemand: false },
  { kind: 'custom', label: '', port: null, ownedBy: [], loadsOnDemand: false }
]

function note(kind: ServerKind): string | null {
  switch (kind) {
    case 'ollama':
      return t(
        'Ollama no acepta el tamaño de contexto por esta API: fíjalo en el modelo (num_ctx) o con OLLAMA_CONTEXT_LENGTH.'
      )
    case 'llamacpp':
      return t('Arranca llama-server con --jinja para que el modelo pueda usar herramientas.')
    default:
      return null
  }
}

export function serverPresets(): ServerPreset[] {
  return PRESETS.map((p) => ({
    kind: p.kind,
    label: p.kind === 'custom' ? t('Personalizado') : p.label,
    baseUrl: p.port === null ? null : `http://localhost:${p.port}`,
    note: note(p.kind)
  }))
}

/** Puertos que se prueban en «Buscar servidores». */
export function presetPorts(): { kind: ServerKind; port: number }[] {
  return PRESETS.flatMap((p) => (p.port === null ? [] : [{ kind: p.kind, port: p.port }]))
}

export function loadsOnDemand(kind: ServerKind): boolean {
  return PRESETS.some((p) => p.kind === kind && p.loadsOnDemand)
}

/** Servidor por el `owned_by` de sus modelos; `null` si no lo delata. */
export function kindFromOwner(owners: readonly (string | null)[]): ServerKind | null {
  for (const owner of owners) {
    if (!owner) continue
    const preset = PRESETS.find((p) => p.ownedBy.includes(owner))
    if (preset) return preset.kind
  }
  return null
}

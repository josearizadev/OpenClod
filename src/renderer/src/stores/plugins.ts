import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import type { InstalledPlugin, PluginOpResult } from '../../../shared/plugins'
import { t } from '../i18n'
import { router } from '../router'
import { useTerminalStore } from './terminal'
import { useUiStore } from './ui'

export type InstalledFilter = 'all' | 'enabled' | 'disabled'

/** Clave de `busy` para «Actualizar todos». */
export const UPDATE_ALL = '*'

/**
 * Plugins de Claude Code. Todo lo hace el main con `claude plugin …`; aquí, la lista, el plugin
 * de la ficha y las operaciones en curso. Se refresca al abrir la vista, con `plugins:changed` y
 * al volver a la ventana mientras la vista está abierta.
 */
export const usePluginsStore = defineStore('plugins', () => {
  const ui = useUiStore()
  const terminal = useTerminalStore()

  const installed = ref<InstalledPlugin[]>([])
  const loaded = ref(false)
  const loading = ref(false)
  const error = ref<string | null>(null)
  /** Opciones sin configurar de cada plugin que declara opciones. */
  const missingOptions = ref<Record<string, number>>({})
  /** Ids con una operación en curso (o `UPDATE_ALL`). */
  const busy = ref(new Set<string>())
  const selectedId = ref<string | null>(null)
  /** Sube al cerrarse la terminal de «Configurar»: la ficha vuelve a pedir las opciones. */
  const optionsStamp = ref(0)

  const query = ref('')
  const filter = ref<InstalledFilter>('all')

  const selected = computed(() => installed.value.find((p) => p.id === selectedId.value) ?? null)

  const filtered = computed(() => {
    const text = query.value.trim().toLocaleLowerCase()
    return installed.value.filter((p) => {
      if (filter.value === 'enabled' && !p.enabled) return false
      if (filter.value === 'disabled' && p.enabled) return false
      if (!text) return true
      return (
        p.name.toLocaleLowerCase().includes(text) ||
        (p.description?.toLocaleLowerCase().includes(text) ?? false)
      )
    })
  })

  let inFlight: Promise<void> | null = null
  /** Llegó otro aviso mientras se leía: hay que volver a leer al terminar. */
  let again = false

  async function load(): Promise<void> {
    loading.value = true
    const result = await window.api.plugins.installed()
    loading.value = false
    loaded.value = true
    if (!result.ok) {
      error.value = result.error.message
      return
    }
    error.value = null
    installed.value = result.data
    void loadMissingOptions(result.data)
  }

  /** Una lectura cada vez; las peticiones que llegan mientras tanto se juntan en una más. */
  async function refresh(): Promise<void> {
    if (inFlight) {
      again = true
      return inFlight
    }
    inFlight = (async () => {
      do {
        again = false
        await load()
      } while (again)
    })().finally(() => (inFlight = null))
    return inFlight
  }

  /** Solo los que declaran opciones; los valores nunca llegan al renderer. */
  async function loadMissingOptions(list: InstalledPlugin[]): Promise<void> {
    const withOptions = list.filter((p) => p.hasOptions)
    const counts = await Promise.all(
      withOptions.map(async (p) => {
        const result = await window.api.plugins.options(p.id)
        return [p.id, result.ok ? result.data.filter((o) => !o.isSet).length : 0] as const
      })
    )
    missingOptions.value = Object.fromEntries(counts.filter(([, n]) => n > 0))
  }

  // --- Refresco automático -------------------------------------------------------------

  let viewers = 0
  let subscribed = false

  function onFocus(): void {
    if (viewers > 0) void refresh()
  }

  function subscribe(): void {
    if (subscribed) return
    subscribed = true
    window.api.plugins.onChanged(() => void refresh())
    window.addEventListener('focus', onFocus)
  }

  /** La vista se monta: refresca y devuelve la función para cuando se desmonte. */
  function watchView(): () => void {
    subscribe()
    viewers++
    void refresh()
    return () => {
      viewers = Math.max(0, viewers - 1)
    }
  }

  // --- Operaciones ----------------------------------------------------------------------

  function setBusy(key: string, on: boolean): void {
    const next = new Set(busy.value)
    if (on) next.add(key)
    else next.delete(key)
    busy.value = next
  }

  function isBusy(id: string): boolean {
    return busy.value.has(id) || busy.value.has(UPDATE_ALL)
  }

  /** Ejecuta una operación sobre `key`; devuelve el resultado o `null` si no llegó a hacerse. */
  async function run(
    key: string,
    op: () => Promise<
      { ok: true; data: PluginOpResult } | { ok: false; error: { message: string } }
    >
  ): Promise<PluginOpResult | null> {
    if (busy.value.has(key)) return null
    setBusy(key, true)
    try {
      const result = await op()
      if (!result.ok) {
        ui.toast(result.error.message, { tone: 'danger' })
        return null
      }
      if (result.data.kind === 'error') ui.toast(result.data.message, { tone: 'danger' })
      return result.data
    } finally {
      setBusy(key, false)
    }
  }

  /** Optimista: el interruptor cambia ya y vuelve atrás si falla. */
  async function setEnabled(id: string, enabled: boolean): Promise<void> {
    const plugin = installed.value.find((p) => p.id === id)
    if (!plugin || isBusy(id)) return
    const before = plugin.enabled
    plugin.enabled = enabled
    const result = await run(id, () => window.api.plugins.setEnabled({ id, enabled }))
    if (result?.kind !== 'ok') {
      const current = installed.value.find((p) => p.id === id)
      if (current) current.enabled = before
    }
  }

  async function update(id?: string): Promise<void> {
    const result = await run(id ?? UPDATE_ALL, () => window.api.plugins.update(id ? { id } : {}))
    if (result?.kind === 'ok') ui.toast(result.message || t('Plugins al día'))
    else if (result?.kind === 'needs-command')
      ui.toast(
        t('Esta actualización pide aceptar un comando del marketplace: hazla en la terminal'),
        {
          tone: 'danger'
        }
      )
  }

  async function uninstall(id: string, keepData: boolean): Promise<void> {
    const result = await run(id, () => window.api.plugins.uninstall({ id, keepData }))
    if (result?.kind !== 'ok') return
    if (selectedId.value === id) selectedId.value = null
    ui.toast(t('Plugin desinstalado'))
  }

  /** «Configurar»: `claude plugin configure <id>` en la terminal integrada. */
  async function configure(id: string): Promise<void> {
    const opened = await terminal.open('plugin-configure', undefined, id)
    if (opened) await router.push('/terminal')
  }

  watch(
    () =>
      terminal.terminals
        .filter((term) => term.kind === 'plugin-configure' && term.status === 'exited')
        .map((term) => term.id)
        .join(),
    (exited, before) => {
      if (exited === before) return
      optionsStamp.value++
      void refresh()
    }
  )

  return {
    installed,
    loaded,
    loading,
    error,
    missingOptions,
    busy,
    selectedId,
    selected,
    optionsStamp,
    query,
    filter,
    filtered,
    refresh,
    watchView,
    isBusy,
    setEnabled,
    update,
    uninstall,
    configure
  }
})

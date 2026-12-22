import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import type {
  AvailablePlugin,
  InstalledPlugin,
  Marketplace,
  PluginOpResult
} from '../../../shared/plugins'
import { t } from '../i18n'
import {
  ALL_MARKETPLACES,
  filterAvailable,
  installWithConfirmation,
  type AvailableSort
} from '../lib/plugins'
import { router } from '../router'
import { useTerminalStore } from './terminal'
import { useUiStore } from './ui'

export type InstalledFilter = 'all' | 'enabled' | 'disabled'

/** Clave de `busy` para «Actualizar todos». */
export const UPDATE_ALL = '*'
/** Clave de `marketplaceBusy` mientras se añade uno. */
export const ADD_MARKETPLACE = '+'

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
  const installedIds = computed(() => new Set(installed.value.map((p) => p.id)))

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

  // --- Explorar: se carga al abrir la pestaña; el main lo guarda en memoria -------------

  const available = ref<AvailablePlugin[]>([])
  const availableLoaded = ref(false)
  const availableLoading = ref(false)
  const availableError = ref<string | null>(null)
  const marketplaces = ref<Marketplace[]>([])
  const exploreMarketplace = ref(ALL_MARKETPLACES)
  const exploreSort = ref<AvailableSort>('installs')

  const filteredAvailable = computed(() =>
    filterAvailable(available.value, {
      query: query.value,
      marketplace: exploreMarketplace.value,
      sort: exploreSort.value
    })
  )

  /** Con la lista de instalados ya leída manda ella: la marca del catálogo puede ser vieja. */
  function isInstalled(plugin: AvailablePlugin): boolean {
    return loaded.value ? installedIds.value.has(plugin.id) : plugin.installed
  }

  let availableInFlight: Promise<void> | null = null
  /** Solo cuenta la última lectura: un «Actualizar» deja sin efecto la que estaba en curso. */
  let availableTicket = 0

  async function loadAvailable(refresh = false): Promise<void> {
    if (availableInFlight && !refresh) return availableInFlight
    const mine = ++availableTicket
    availableLoading.value = true
    const run = (async () => {
      const [result, markets] = await Promise.all([
        window.api.plugins.available(refresh),
        window.api.plugins.marketplaces()
      ])
      if (mine !== availableTicket) return
      availableLoading.value = false
      availableLoaded.value = true
      if (markets.ok) marketplaces.value = markets.data
      if (!result.ok) {
        availableError.value = result.error.message
        return
      }
      availableError.value = null
      available.value = result.data
      if (
        exploreMarketplace.value !== ALL_MARKETPLACES &&
        !result.data.some((p) => p.marketplace === exploreMarketplace.value)
      )
        exploreMarketplace.value = ALL_MARKETPLACES
    })().finally(() => {
      if (mine === availableTicket) availableInFlight = null
    })
    availableInFlight = run
    return run
  }

  // --- Marketplaces ---------------------------------------------------------------------

  const marketplacesLoaded = ref(false)
  const marketplacesLoading = ref(false)
  const marketplacesError = ref<string | null>(null)
  /**
   * Nombre del marketplace con una operación en curso, `UPDATE_ALL` o `ADD_MARKETPLACE`. El main
   * hace una cada vez, así que mientras tanto no se ofrece ninguna otra.
   */
  const marketplaceBusy = ref<string | null>(null)

  async function loadMarketplaces(): Promise<void> {
    marketplacesLoading.value = true
    const result = await window.api.plugins.marketplaces()
    marketplacesLoading.value = false
    marketplacesLoaded.value = true
    if (!result.ok) {
      marketplacesError.value = result.error.message
      return
    }
    marketplacesError.value = null
    marketplaces.value = result.data
  }

  /** Tras un cambio, el catálogo de Explorar se vuelve a leer sin la caché (R42.31). */
  function marketplacesChanged(): void {
    void loadMarketplaces()
    if (availableLoaded.value || availableLoading.value) void loadAvailable(true)
  }

  async function marketplaceOp(
    key: string,
    op: () => Promise<
      { ok: true; data: PluginOpResult } | { ok: false; error: { message: string } }
    >
  ): Promise<{ ok: true; data: PluginOpResult } | { ok: false; message: string } | null> {
    if (marketplaceBusy.value) return null
    marketplaceBusy.value = key
    try {
      const result = await op()
      if (!result.ok) return { ok: false, message: result.error.message }
      if (result.data.kind === 'error') {
        // «Actualizar todos» puede haber actualizado algunos antes de fallar en otro.
        if (key === UPDATE_ALL) marketplacesChanged()
        return { ok: false, message: result.data.message }
      }
      marketplacesChanged()
      return { ok: true, data: result.data }
    } finally {
      marketplaceBusy.value = null
    }
  }

  /** Sin nombre, todos. */
  async function updateMarketplace(name?: string): Promise<void> {
    const result = await marketplaceOp(name ?? UPDATE_ALL, () =>
      window.api.plugins.updateMarketplace(name)
    )
    if (!result) return
    if (!result.ok) ui.toast(result.message, { tone: 'danger' })
    else
      ui.toast(
        name ? t('Marketplace «{name}» actualizado', { name }) : t('Marketplaces actualizados')
      )
  }

  /** Claude Code desinstala además los plugins que venían de él. */
  async function removeMarketplace(name: string): Promise<void> {
    const result = await marketplaceOp(name, () => window.api.plugins.removeMarketplace(name))
    if (!result) return
    if (!result.ok) ui.toast(result.message, { tone: 'danger' })
    else {
      ui.toast(t('Marketplace «{name}» quitado', { name }))
      void refresh()
    }
  }

  /** Devuelve el error para enseñarlo junto al campo, o `null` si se añadió. */
  async function addMarketplace(source: string): Promise<string | null> {
    const result = await marketplaceOp(ADD_MARKETPLACE, () =>
      window.api.plugins.addMarketplace(source.trim())
    )
    if (!result) return t('Espera a que termine la operación en curso')
    if (!result.ok) return result.message
    ui.toast(t('Marketplace añadido'))
    return null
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

  /** Comando del marketplace que espera la confirmación del usuario (R42.13). */
  const commandPrompt = ref<{ id: string; command: string } | null>(null)
  let answerPrompt: ((accepted: boolean) => void) | null = null

  function askCommand(id: string, command: string): Promise<boolean> {
    answerPrompt?.(false)
    commandPrompt.value = { id, command }
    return new Promise((resolve) => (answerPrompt = resolve))
  }

  function answerCommand(accepted: boolean): void {
    const resolve = answerPrompt
    answerPrompt = null
    commandPrompt.value = null
    resolve?.(accepted)
  }

  /**
   * Instala en el ámbito de usuario. Si Claude Code pide aceptar un comando, lo enseña aparte y
   * solo acepta ese. Al terminar, abre su ficha y, si le faltan opciones, ofrece «Configurar».
   */
  async function install(plugin: AvailablePlugin): Promise<void> {
    const { id } = plugin
    if (isBusy(id)) return
    setBusy(id, true)
    let result: Awaited<ReturnType<typeof installWithConfirmation>>
    try {
      result = await installWithConfirmation(
        async (acceptSha) => {
          const response = await window.api.plugins.install(acceptSha ? { id, acceptSha } : { id })
          if (response.ok) return response.data
          ui.toast(response.error.message, { tone: 'danger' })
          return null
        },
        (command) => askCommand(id, command)
      )
    } finally {
      setBusy(id, false)
    }
    if (result?.kind === 'error') ui.toast(result.message, { tone: 'danger' })
    if (result?.kind !== 'ok') return

    await refresh()
    if (installedIds.value.has(id)) selectedId.value = id
    const missing = result.missingOptions ?? 0
    if (missing > 0)
      ui.toast(t('«{name}» instalado; tiene opciones sin configurar', { name: plugin.name }), {
        action: { label: t('Configurar'), run: () => void configure(id) }
      })
    else ui.toast(t('«{name}» instalado', { name: plugin.name }))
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
    installedIds,
    available,
    availableLoaded,
    availableLoading,
    availableError,
    marketplaces,
    exploreMarketplace,
    exploreSort,
    filteredAvailable,
    isInstalled,
    loadAvailable,
    marketplacesLoaded,
    marketplacesLoading,
    marketplacesError,
    marketplaceBusy,
    loadMarketplaces,
    updateMarketplace,
    removeMarketplace,
    addMarketplace,
    commandPrompt,
    answerCommand,
    install,
    refresh,
    watchView,
    isBusy,
    setEnabled,
    update,
    uninstall,
    configure
  }
})

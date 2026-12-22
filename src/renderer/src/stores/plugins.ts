import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import {
  AVAILABLE_PAGE_MAX,
  AVAILABLE_QUERY_MAX,
  type AvailablePage,
  type AvailablePageInput,
  type AvailablePlugin,
  type AvailableSort,
  type FacetCount,
  type InstalledPlugin,
  type Marketplace,
  type PluginOpResult
} from '../../../shared/plugins'
import { t } from '../i18n'
import { ALL_CATEGORIES, ALL_MARKETPLACES, installWithConfirmation } from '../lib/plugins'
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

  // --- Explorar: el main filtra, ordena y da páginas; aquí, las que ya se han pintado -----

  /** Lo que llega en cada página. */
  const EXPLORE_PAGE = 40

  const exploreItems = ref<AvailablePlugin[]>([])
  const exploreTotal = ref(0)
  const catalogSize = ref(0)
  const exploreFacets = ref<{
    marketplaces: FacetCount[]
    categories: FacetCount[]
    dated: number
    counted: number
  }>({ marketplaces: [], categories: [], dated: 0, counted: 0 })
  const catalogFetchedAt = ref<number | null>(null)
  const catalogStale = ref(false)
  const exploreLoaded = ref(false)
  /** Primera página (o la lista entera de nuevo). */
  const exploreLoading = ref(false)
  /** Páginas siguientes. */
  const exploreLoadingMore = ref(false)
  const exploreError = ref<string | null>(null)
  const marketplaces = ref<Marketplace[]>([])
  const exploreMarketplace = ref(ALL_MARKETPLACES)
  const exploreCategory = ref(ALL_CATEGORIES)
  const exploreReviewed = ref(false)
  const exploreSort = ref<AvailableSort>('installs')
  /** Plugin de Explorar con la ficha abierta. */
  const exploreSelected = ref<AvailablePlugin | null>(null)

  const exploreHasMore = computed(() => exploreItems.value.length < exploreTotal.value)

  /** Con la lista de instalados ya leída manda ella: la marca del catálogo puede ser vieja. */
  function isInstalled(plugin: AvailablePlugin): boolean {
    return loaded.value ? installedIds.value.has(plugin.id) : plugin.installed
  }

  /** Solo cuenta la última petición: cambiar el filtro deja sin efecto la que estaba en curso. */
  let exploreTicket = 0

  function pageInput(offset: number, limit: number, refresh: boolean): AvailablePageInput {
    return {
      query: query.value.trim().slice(0, AVAILABLE_QUERY_MAX),
      marketplace: exploreMarketplace.value,
      category: exploreCategory.value,
      reviewedOnly: exploreReviewed.value,
      sort: exploreSort.value,
      offset,
      limit,
      ...(refresh ? { refresh: true } : {})
    }
  }

  function applyPage(page: AvailablePage): void {
    exploreTotal.value = page.total
    catalogSize.value = page.catalogSize
    exploreFacets.value = {
      marketplaces: page.marketplaces,
      categories: page.categories,
      dated: page.dated,
      counted: page.counted
    }
    catalogFetchedAt.value = page.fetchedAt ?? null
    catalogStale.value = page.stale
  }

  /**
   * Vuelve a pedir desde el principio. `keep`: tantas como había pintadas (el catálogo se renovó
   * y no se pierde el sitio). `refresh`: sin la caché del main.
   */
  async function loadExplore(options: { refresh?: boolean; keep?: boolean } = {}): Promise<void> {
    const mine = ++exploreTicket
    const limit = options.keep
      ? Math.min(Math.max(exploreItems.value.length, EXPLORE_PAGE), AVAILABLE_PAGE_MAX)
      : EXPLORE_PAGE
    exploreLoading.value = true
    exploreLoadingMore.value = false
    // Los marketplaces (para el origen en la confirmación) van aparte: son otra llamada al CLI y
    // la lista no tiene por qué esperarla.
    if (marketplaces.value.length === 0 || options.refresh)
      void window.api.plugins.marketplaces().then((markets) => {
        if (markets.ok) marketplaces.value = markets.data
      })
    const result = await window.api.plugins.availablePage(
      pageInput(0, limit, options.refresh === true)
    )
    if (mine !== exploreTicket) return
    exploreLoading.value = false
    exploreLoaded.value = true
    if (!result.ok) {
      exploreError.value = result.error.message
      return
    }
    exploreError.value = null
    applyPage(result.data)
    exploreItems.value = result.data.items
    // El filtro o el orden elegido ya no tiene datos (se quitó el marketplace, el catálogo no
    // trae fechas…): se vuelve al de por defecto y los `watch` piden la lista otra vez.
    const { marketplaces: ms, categories, counted } = result.data
    if (exploreMarketplace.value && !ms.some((m) => m.name === exploreMarketplace.value))
      exploreMarketplace.value = ALL_MARKETPLACES
    if (exploreCategory.value && !categories.some((c) => c.name === exploreCategory.value))
      exploreCategory.value = ALL_CATEGORIES
    if (!sortAvailable(exploreSort.value)) exploreSort.value = counted > 0 ? 'installs' : 'name'
  }

  /** Ordenar por instalaciones o por fecha solo si algún plugin trae ese dato. */
  function sortAvailable(sort: AvailableSort): boolean {
    if (sort === 'recent') return exploreFacets.value.dated > 0
    if (sort === 'installs') return exploreFacets.value.counted > 0
    return true
  }

  async function loadMoreExplore(): Promise<void> {
    if (exploreLoading.value || exploreLoadingMore.value || !exploreHasMore.value) return
    const mine = exploreTicket
    exploreLoadingMore.value = true
    const result = await window.api.plugins.availablePage(
      pageInput(exploreItems.value.length, EXPLORE_PAGE, false)
    )
    if (mine !== exploreTicket) return
    exploreLoadingMore.value = false
    if (!result.ok) {
      ui.toast(result.error.message, { tone: 'danger' })
      return
    }
    applyPage(result.data)
    const seen = new Set(exploreItems.value.map((p) => p.id))
    exploreItems.value = [
      ...exploreItems.value,
      ...result.data.items.filter((p) => !seen.has(p.id))
    ]
  }

  /** La primera vez que se necesita (Explorar o los contadores de Marketplaces). */
  function ensureExplore(): void {
    if (!exploreLoaded.value && !exploreLoading.value) void loadExplore()
  }

  // El buscador espera a que se deje de escribir; los demás filtros van al momento.
  let queryTimer: ReturnType<typeof setTimeout> | null = null
  watch(query, () => {
    if (!exploreLoaded.value) return
    if (queryTimer) clearTimeout(queryTimer)
    queryTimer = setTimeout(() => {
      queryTimer = null
      void loadExplore()
    }, 250)
  })
  watch([exploreMarketplace, exploreCategory, exploreReviewed, exploreSort], () => {
    if (exploreLoaded.value) void loadExplore()
  })

  let catalogSubscribed = false
  function subscribeCatalog(): void {
    if (catalogSubscribed) return
    catalogSubscribed = true
    window.api.plugins.onCatalogChanged(() => {
      if (exploreLoaded.value) void loadExplore({ keep: true })
    })
  }
  subscribeCatalog()

  // Una ficha cada vez: la de un instalado o la de uno de Explorar.
  watch(selectedId, (id) => {
    if (id) exploreSelected.value = null
  })
  watch(exploreSelected, (plugin) => {
    if (plugin) selectedId.value = null
  })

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
    // El main ya tiró su caché: la siguiente página se lee de nuevo de Claude Code.
    if (exploreLoaded.value || exploreLoading.value) void loadExplore()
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
    exploreItems,
    exploreTotal,
    catalogSize,
    exploreFacets,
    catalogFetchedAt,
    catalogStale,
    exploreLoaded,
    exploreLoading,
    exploreLoadingMore,
    exploreError,
    exploreHasMore,
    marketplaces,
    exploreMarketplace,
    exploreCategory,
    exploreReviewed,
    exploreSort,
    exploreSelected,
    isInstalled,
    loadExplore,
    loadMoreExplore,
    sortAvailable,
    ensureExplore,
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

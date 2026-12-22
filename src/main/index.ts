import type Database from 'better-sqlite3'
import { query as sdkQuery } from '@anthropic-ai/claude-agent-sdk'
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeTheme,
  Notification,
  safeStorage,
  screen,
  shell
} from 'electron'
import trayIcon from '../../resources/tray.png?asset'
import type { AppCommand, SessionFolder } from '../shared/types'
import type { ComposedContext } from '../shared/context'
import { buildMenuTemplate } from './menu'
import { restoreBounds } from './services/window-state'
import { createTray, type AppTray } from './tray'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { Worker } from 'node:worker_threads'
import { electronApp, is, optimizer } from '@electron-toolkit/utils'
import { emitChatEvent, registerChatIpc } from './ipc/chat'
import { registerClaudeIpc } from './ipc/claude'
import { registerIndexIpc } from './ipc/index'
import { registerProjectsIpc } from './ipc/projects'
import { registerSearchIpc } from './ipc/search'
import { registerUsageIpc } from './ipc/usage'
import { registerFilesIpc } from './ipc/files'
import { registerProjectSettingsIpc } from './ipc/project-settings'
import { registerContextIpc } from './ipc/context'
import { emitSpecEvent, registerSpecIpc } from './ipc/spec'
import { createProjectContext } from './services/project-context'
import { createSpecService } from './services/spec-service'
import { nextNumber, planGuidelines, taskGuidelines } from './services/spec-guidelines'
import { createSpecStore } from './services/spec-store'
import { DEFAULT_SPECS_DIR, type SddRole } from '../shared/spec'
import { pathKey } from './services/paths'
import { registerTerminalIpc } from './ipc/terminal'
import { setupTerminal } from './terminal-setup'
import { stripParentClaudeEnv } from './services/env'
import { createFileMentions, listProjectFiles } from './services/file-mentions'
import { emitDelineanteEvent, registerDelineanteIpc } from './ipc/delineante'
import { emitPaulaEvent, registerPaulaIpc } from './ipc/paula'
import { paulaActive, type ServerId, type ServerInfo } from '../shared/local-ai'
import { createBrainRuntime } from './services/local-ai/brain-runtime'
import { createDelineanteService } from './services/local-ai/delineante-service'
import { createJobStore } from './services/local-ai/job-store'
import { machineMemory } from './services/local-ai/machine'
import { brainLabel } from './services/local-ai/paula-config'
import { createSecrets } from './services/local-ai/secrets'
import { createLmStudioAdapter } from './services/local-ai/servers/lmstudio'
import { createOllamaAdapter } from './services/local-ai/servers/ollama'
import { createOtherAdapter } from './services/local-ai/servers/other'
import type { ServerAdapter } from './services/local-ai/servers/types'
import { resolveRoot } from './services/file-access'
import { createGitService } from './services/git'
import { createNotifier, type AppNotification } from './services/notifier'
import { LimitsService } from './services/limits'
import { runUsageProbe, type ProbeFactory } from './services/usage-probe'
import { indexLimits } from './services/usage-report'
import { registerSettingsIpc } from './ipc/settings'
import { registerSystemIpc } from './ipc/system'
import { createAppStore } from './services/app-store'
import { ChatService } from './services/chat/chat-service'
import type { QueryFactory } from './services/chat/chat-session'
import { baseOptions, resolveClaudeExecutable } from './services/chat/claude-runtime'
import { resolveClaudeDir } from './services/claude-paths'
import { createClaudeWatcher, projectsDirOf } from './services/claude-watcher'
import { indexStatus } from './services/index-queries'
import { openIndex, openIndexReader, SCHEMA_VERSION } from './services/index-schema'
import { createIndexService, type IndexService, type WorkerData } from './services/index-service'
import workerPath from './services/index-worker?modulePath'
import { ProjectError, createProjectsService } from './services/projects'
import { trashSessions } from './services/session-trash'
import { moveSessions } from './services/session-move'
import { checkRelocate, relocateProject, type RelocateDeps } from './services/project-relocate'
import { initLogger, logger } from './services/logger'
import { createTranscriptService } from './services/transcript'
import { createTranscriptFollower } from './services/transcript-follower'
import type { IndexStatus } from '../shared/projects'
import { effectiveThemeSource } from './theme-source'
import { createMainWindow, hardenSession, setWindowSkin } from './window'
import { autoUpdater } from 'electron-updater'
import { registerUpdateIpc } from './ipc/update'
import { registerStatusesIpc } from './ipc/statuses'
import { createStatusesService } from './services/statuses'
import { createAppUpdater } from './services/updater'
import { mainLocale, setMainLocale, t } from './i18n'
import { registerAuthIpc } from './ipc/auth'
import { registerPluginsIpc } from './ipc/plugins'
import { createPluginRunner, PluginCli } from './services/plugins/plugin-cli'
import { PluginService } from './services/plugins/plugin-service'
import { readAuthStatus } from './services/auth'
import { isAppUrl } from './window'
import { createShellMenu, folderFromArgv, runReg } from './services/shell-menu'

// En desarrollo, `userData` propia: la versión instalada y la de desarrollo no comparten
// `state.json`, índice ni logs. Tiene que ir antes de cualquier uso de `userData`.
// La instalada sigue en `bitacora` tras el cambio de nombre a OpenClod: Electron
// la deriva de `name` y, si no, se perderían ajustes, índice y logs.
// En desarrollo, `OPENCLOD_USER_DATA` permite arrancar con otro perfil (p. ej. datos de maqueta).
const devUserData = app.isPackaged ? undefined : process.env['OPENCLOD_USER_DATA']?.trim()
app.setPath(
  'userData',
  devUserData || join(app.getPath('appData'), app.isPackaged ? 'bitacora' : 'bitacora-dev')
)

initLogger(join(app.getPath('userData'), 'logs'), { echo: is.dev })

// Arrancada desde una sesión de Claude Code, la app no debe pasar sus marcadores a los procesos
// de Claude Code que lanza (chat, sonda, terminal): no guardarían la transcripción.
const strippedMarkers = stripParentClaudeEnv(process.env)
if (strippedMarkers > 0) {
  logger.info('main', `Quitadas ${strippedMarkers} variables heredadas de Claude Code`)
}

process.on('uncaughtException', (error) => logger.error('main', error))
process.on('unhandledRejection', (reason) => logger.error('main', reason))

// Una sola instancia: la segunda trae al frente la ventana de la primera.
// El bloqueo va por `userData`, así que la versión instalada y la de desarrollo conviven.
const singleInstance = app.requestSingleInstanceLock()
let showMainWindow: (() => void) | null = null
/** «Abrir en OpenClod» desde el Explorador: la carpeta llega como argumento. */
let openFolder: ((path: string) => void) | null = null
if (!singleInstance) app.quit()
else
  app.on('second-instance', (_event, argv) => {
    showMainWindow?.()
    const folder = folderFromArgv(argv, app.isPackaged)
    if (folder) openFolder?.(folder)
  })

app.whenReady().then(() => {
  if (!singleInstance) return
  logger.info('main', `Arranque · app ${app.getVersion()} · Electron ${process.versions.electron}`)
  electronApp.setAppUserModelId('dev.local.bitacora')

  // F12 abre DevTools en desarrollo; en producción se ignora Ctrl+R.
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  // El tema se aplica antes de crear la ventana: así su color de fondo y el de la barra de
  // título ya son los correctos y no hay destello al arrancar.
  const store = createAppStore(join(app.getPath('userData'), 'state.json'))
  nativeTheme.themeSource = effectiveThemeSource(store.get())
  setWindowSkin(store.get().skin)
  const applyLocale = (): void =>
    void setMainLocale(store.get().language, app.getPreferredSystemLanguages())
  applyLocale()
  // El preload lo pide de forma síncrona al cargar cada página.
  ipcMain.on('i18n:locale', (event) => {
    const url = event.senderFrame?.url
    event.returnValue = typeof url === 'string' && isAppUrl(url) ? mainLocale() : 'es'
  })

  // El índice se comprueba antes de crear la ventana: si está corrupto o es de otra versión se
  // recrea. Si ni así se puede abrir, se registra y la app sigue sin índice.
  const dbFile = join(app.getPath('userData'), 'bitacora.db')
  const opened = openIndexReaderChecked(dbFile)
  const reader = opened.reader
  const resolvedClaudeDir = (): ReturnType<typeof resolveClaudeDir> =>
    resolveClaudeDir({
      configured: store.get().claudeDir,
      env: process.env,
      home: app.getPath('home')
    })
  const claudeDir = (): string => resolvedClaudeDir().dir

  // Vigilancia de la carpeta de Claude Code. Arranca tras la primera
  // pasada; cada lote lanza una pasada incremental.
  // El transcript no espera a la pasada: lee lo nuevo de la sesión abierta en paralelo.
  const onBatch = (paths: string[]): void => {
    indexService?.refresh().catch((error) => logger.error('index', error))
    follower.onPaths(paths).catch((error) => logger.error('follower', error))
  }
  const watcher = createClaudeWatcher({ projectsDir: () => projectsDirOf(claudeDir()), onBatch })

  const statusOf = (running: boolean): IndexStatus => {
    if (!reader) return errorStatus(dbFile, opened.error ?? t('No se pudo abrir el índice'))
    try {
      return { ...indexStatus(reader, { path: dbFile, running }), watch: watcher.status() }
    } catch (error) {
      logger.error('index', error)
      return errorStatus(dbFile, error instanceof Error ? error.message : String(error))
    }
  }

  // El worker es el único que escribe; se crea con la primera pasada, tras mostrar la ventana.
  const indexService: IndexService | null = reader
    ? createIndexService({
        createWorker: () => new Worker(workerPath, { workerData: { dbFile } satisfies WorkerData }),
        claudeDir,
        moves: () => store.get().sessionMoves,
        status: statusOf,
        notify: (payload) => {
          for (const win of BrowserWindow.getAllWindows()) {
            if (!win.webContents.isDestroyed()) win.webContents.send('index:updated', payload)
          }
          limits.fromIndex()
        }
      })
    : null
  app.on('will-quit', () => {
    watcher.dispose()
    void indexService?.dispose()
    reader?.close()
  })

  const follower = createTranscriptFollower({
    emit: (target, event) => {
      for (const w of BrowserWindow.getAllWindows()) {
        if (w.webContents.id === target && !w.webContents.isDestroyed()) {
          w.webContents.send('sessions:appended', event)
        }
      }
    },
    // La continuación se abre por su entrada de la lista: la última sesión de la conversación.
    resolveEntry: (sessionId) => transcripts.resumeTarget(sessionId)?.sessionId ?? sessionId
  })
  const transcripts = createTranscriptService({ reader, claudeDir, follower })
  const projectsService = createProjectsService({ store, reader, claudeDir, home: homedir })
  // Contexto de OpenClod: `.md` de cada proyecto y contexto de las carpetas de sesiones.
  const projectContext = createProjectContext({
    root: join(app.getPath('userData'), 'contexto'),
    store,
    trash: (path) => shell.trashItem(path)
  })
  // Almacén de specs de OpenClod: specs fuera de los repositorios, independientes de la rama.
  const specStore = createSpecStore({
    store,
    defaultRoot: join(app.getPath('userData'), 'specs'),
    claudeDir,
    trash: (path) => shell.trashItem(path)
  })
  // Modo SDD: specs de las carpetas SDD y specs nuevas de las sesiones de planificación.
  const specService = createSpecService({
    store,
    projects: projectsService,
    specStore,
    emit: emitSpecEvent
  })
  const refreshSpecs = (): void => void specService.refresh()
  app.on('will-quit', () => specService.dispose())
  /** Pautas SDD para una sesión nueva; vacías si el papel no cuadra con la carpeta. */
  const sddGuidelines = async (
    projectId: string | null,
    folder: SessionFolder | null,
    sdd: SddRole
  ): Promise<string> => {
    const locale = mainLocale()
    if (sdd.role === 'plan') {
      const { next, specsDir, place } = projectId
        ? await specService.nextNumber(projectId, true)
        : { next: nextNumber([]), specsDir: DEFAULT_SPECS_DIR, place: 'project' }
      return planGuidelines({ specsDir, next, locale, outside: place === 'app' })
    }
    if (!folder?.spec) {
      logger.warn('spec', 'Tarea SDD fuera de una carpeta SDD: sin pautas')
      return ''
    }
    if (folder.spec.store === 'app') {
      const root = await specService.fileRoot(folder.id)
      const dir = (root ? join(root, folder.spec.dir) : folder.spec.dir).replace(/\\/g, '/')
      return taskGuidelines({ dir, n: sdd.n, title: sdd.title, locale, outside: true })
    }
    return taskGuidelines({ dir: folder.spec.dir, n: sdd.n, title: sdd.title, locale })
  }
  /**
   * Contexto de una sesión nueva en `cwd`: el del proyecto de esa carpeta y el de la carpeta, más
   * las pautas SDD si las hay. `base: false`: solo las pautas.
   */
  const composeContext = async (
    cwd: string,
    folderId: string | undefined,
    options: { sdd?: SddRole; base?: boolean } = {}
  ): Promise<ComposedContext> => {
    const state = store.get()
    const project = state.projects.find((p) => pathKey(p.path) === pathKey(cwd))
    const found = folderId ? (state.sessionFolders.find((f) => f.id === folderId) ?? null) : null
    // La carpeta solo cuenta en la carpeta de trabajo de su proyecto.
    const folder = found && found.projectId === project?.id ? found : null
    const base = options.base !== false
    const guidelines = options.sdd
      ? await sddGuidelines(project?.id ?? null, folder, options.sdd).catch((error: unknown) => {
          logger.error('spec', error)
          return ''
        })
      : ''
    return projectContext.compose({
      projectId: base ? (project?.id ?? null) : null,
      folder: base ? folder : null,
      ...(guidelines ? { guidelines } : {})
    })
  }
  /**
   * Carpetas fuera del proyecto que necesita una sesión: la subcarpeta del almacén de specs si
   * planifica con las specs en OpenClod o si su carpeta SDD sigue una spec del almacén.
   */
  const specStoreDirs = async (
    cwd: string,
    info: { folderId?: string; sdd?: SddRole; sessionId?: string }
  ): Promise<string[]> => {
    const state = store.get()
    const conversationId = info.sessionId
      ? (projectsService.conversationsOf([info.sessionId])[0] ?? info.sessionId)
      : null
    const meta = conversationId ? state.sessionMeta[conversationId] : undefined
    const sdd = info.sdd ?? meta?.sdd
    const folderId = info.folderId ?? meta?.folderId
    const project = state.projects.find((p) => pathKey(p.path) === pathKey(cwd))
    if (!project) return []
    const folder = state.sessionFolders.find((f) => f.id === folderId && f.projectId === project.id)
    const wanted =
      folder?.spec?.store === 'app' ||
      (sdd?.role === 'plan' && specService.location(project.id) === 'app')
    if (!wanted) return []
    const dir = await specService.specsRoot(project, 'app', sdd?.role === 'plan')
    return dir ? [dir] : []
  }
  /** Proyecto de una conversación: el de su carpeta de sesiones o el de su carpeta de trabajo. */
  const projectOfSession = (conversationId: string, cwd: string | null): string | null => {
    const state = store.get()
    const folderId = state.sessionMeta[conversationId]?.folderId
    const folder = state.sessionFolders.find((f) => f.id === folderId)
    if (folder) return folder.projectId
    return cwd ? (state.projects.find((p) => pathKey(p.path) === pathKey(cwd))?.id ?? null) : null
  }
  // Git de solo lectura.
  const git = createGitService({ projects: () => store.get().projects, log: logger })

  // Cada sesión de chat activa es un proceso de Claude Code.
  const claudePath = resolveClaudeExecutable()
  const runtimeOptions = (): ReturnType<typeof baseOptions> => {
    const resolved = resolvedClaudeDir()
    return baseOptions({
      ...(claudePath ? { claudePath } : {}),
      claudeDir: resolved.dir,
      customClaudeDir: resolved.source === 'settings'
    })
  }

  // Límites de uso: chats abiertos, sonda, avisos del índice y estimación.
  const limits = new LimitsService({
    emit: (snapshot) => {
      for (const w of BrowserWindow.getAllWindows())
        if (!w.webContents.isDestroyed()) w.webContents.send('usage:limits', snapshot)
    },
    readIndex: () => {
      if (!reader) return null
      try {
        return indexLimits(reader)
      } catch (error) {
        logger.error('usage', error)
        return null
      }
    },
    chatUsage: () => chat.readUsage(),
    probe: () =>
      runUsageProbe(sdkQuery as unknown as ProbeFactory, {
        ...runtimeOptions(),
        cwd: app.getPath('userData')
      }),
    probeEnabled: () => store.get().usage.probe,
    save: (snapshot) => {
      try {
        store.set({ limitsCache: { ...snapshot, probe: { state: 'idle' } } })
      } catch (error) {
        logger.error('usage', error)
      }
    },
    cache: store.get().limitsCache,
    log: logger
  })
  app.on('will-quit', () => limits.dispose())

  // Notificaciones del sistema: observan los eventos del chat.
  let mainWindow: BrowserWindow | null = null
  const showWindow = (): void => {
    const w = mainWindow
    if (!w || w.isDestroyed()) return
    if (w.isMinimized()) w.restore()
    w.show()
    w.focus()
  }
  showMainWindow = showWindow
  const sendCommand = (command: AppCommand): void => {
    showWindow()
    if (mainWindow && !mainWindow.webContents.isDestroyed()) {
      mainWindow.webContents.send('app:command', { command })
    }
  }
  /** Se guardan hasta que se cierran: si no, el recolector se lleva el `click`. */
  const shown = new Set<Notification>()
  const notifier = createNotifier({
    settings: () => store.get().notifications,
    focused: () => {
      const w = mainWindow
      return !!w && !w.isDestroyed() && w.isVisible() && !w.isMinimized() && w.isFocused()
    },
    titleOf: (sessionId) => {
      try {
        return projectsService.session(sessionId)?.title ?? null
      } catch {
        return null
      }
    },
    show: (n: AppNotification) => {
      if (!Notification.isSupported()) return
      // Solo el tipo: ni título ni texto en el log.
      logger.info('notify', `Notificación mostrada (${n.kind})`)
      const notification = new Notification({ title: n.title, body: n.body })
      shown.add(notification)
      const forget = (): void => void shown.delete(notification)
      notification.on('close', forget)
      notification.on('click', () => {
        forget()
        showWindow()
        if (n.sessionId && mainWindow && !mainWindow.webContents.isDestroyed()) {
          mainWindow.webContents.send('app:navigate', { path: `/sesion/${n.sessionId}` })
        }
      })
      notification.show()
    }
  })

  const chat = new ChatService({
    query: sdkQuery as unknown as QueryFactory,
    base: runtimeOptions,
    claudeDir,
    resumeTarget: (sessionId) => transcripts.resumeTarget(sessionId),
    // Claude en Chrome del proyecto de esa carpeta.
    chromeDefault: (cwd) => {
      const state = store.get()
      const project = state.projects.find((p) => pathKey(p.path) === pathKey(cwd))
      return project ? (state.projectPrefs[project.id]?.chrome ?? false) : false
    },
    emit: (event) => {
      emitChatEvent(event)
      notifier.onChatEvent(event)
      if (event.kind === 'status') scheduleTrayUpdate()
    },
    // La sesión aparece en la lista sin pulsar «Actualizar».
    onTurnEnd: () => {
      indexService?.refresh().catch((error) => logger.error('index', error))
      void limits.requestUsage({ allowProbe: false })
    },
    onRateLimit: (window) => limits.fromChatEvent(window),
    // La sesión nueva es su propia conversación: su id es el `conversationId`.
    onNewSession: (sessionId, { cwd, folderId, context, sdd }) => {
      if (folderId) projectsService.assignFolder(sessionId, folderId)
      if (sdd) projectsService.setSdd(sessionId, sdd)
      if (context) {
        projectContext
          .saveApplied(sessionId, context)
          .catch((error) => logger.error('context', error))
      }
      // Mientras planifica, una spec nueva en la carpeta de specs crea su carpeta SDD.
      const projectId = sdd?.role === 'plan' ? projectOfSession(sessionId, cwd) : null
      if (projectId) void specService.planStarted(projectId, sessionId)
    },
    // Una sesión de planificación reanudada vuelve a vigilar la carpeta de specs.
    onSessionOpened: (sessionId, cwd) => {
      const conversationId = projectsService.conversationsOf([sessionId])[0] ?? sessionId
      if (store.get().sessionMeta[conversationId]?.sdd?.role !== 'plan') return
      const projectId = projectOfSession(conversationId, cwd)
      if (projectId) void specService.planStarted(projectId, conversationId)
    },
    onSessionEnded: (sessionIds) => {
      const conversations = new Set([...sessionIds, ...projectsService.conversationsOf(sessionIds)])
      for (const id of conversations) void specService.planEnded(id)
    },
    contextFor: async (cwd, folderId, options) => {
      const composed = await composeContext(cwd, folderId, options)
      if (composed.text) {
        logger.info(
          'context',
          `Contexto de OpenClod: ${composed.parts.length} partes, ${composed.chars} caracteres`
        )
      }
      return composed.text
    },
    extraDirs: specStoreDirs,
    appliedContext: (sessionId) =>
      projectContext.readApplied(projectsService.conversationsOf([sessionId])[0] ?? sessionId),
    onCatalog: (catalog) => {
      try {
        store.set({ chatCache: { ...catalog, updatedAt: new Date().toISOString() } })
      } catch (error) {
        logger.error('chat', error)
      }
    },
    knownModels: () =>
      store
        .get()
        .chatCache.models.flatMap((m) =>
          m.resolvedModel ? [m.value, m.resolvedModel] : [m.value]
        ),
    // `plugins` se crea más abajo; solo se llama desde el `init` de una sesión.
    onPluginErrors: (errors) => plugins.setLoadErrors(errors)
  })

  // Paula: encargos a una IA local con sus cerebros, claves cifradas por servidor y un gestor que
  // enciende el servidor y carga el cerebro. Los nombres internos siguen como `delineante`.
  const delineanteDir = join(app.getPath('userData'), 'delineante')
  const secrets = createSecrets({ dir: delineanteDir, safeStorage, log: logger })
  const migration = store.localAiMigration()
  if (migration) {
    // Las claves pasan del perfil al servidor antes de guardar el estado convertido.
    for (const [from, to] of migration.keyMoves) secrets.rename(from, to)
    for (const warning of migration.warnings) logger.warn('local-ai', warning)
    store.set({ localAi: store.get().localAi })
    if (migration.converted) {
      logger.info('local-ai', `IA local convertida: ${store.get().localAi.brains.length} cerebros`)
    }
  }
  const windowFocused = (): boolean => {
    const w = mainWindow
    return !!w && !w.isDestroyed() && w.isVisible() && w.isFocused()
  }
  const managed = {
    lmstudio: createLmStudioAdapter({
      baseUrl: () => store.get().localAi.servers.lmstudio.baseUrl,
      apiKey: () => secrets.get('lmstudio'),
      cacheFile: join(delineanteDir, 'estimates.json'),
      log: logger
    }),
    ollama: createOllamaAdapter({
      baseUrl: () => store.get().localAi.servers.ollama.baseUrl,
      apiKey: () => secrets.get('ollama'),
      ownedFile: join(delineanteDir, 'owned.json'),
      log: logger
    })
  }
  const otherAdapters = new Map<string, ServerAdapter>()
  const serverAdapters = (): ServerAdapter[] => {
    const others = store.get().localAi.servers.others
    for (const id of otherAdapters.keys()) {
      if (!others.some((other) => other.id === id)) otherAdapters.delete(id)
    }
    return [
      managed.lmstudio,
      managed.ollama,
      ...others.map((other) => {
        let adapter = otherAdapters.get(other.id)
        if (!adapter) {
          adapter = createOtherAdapter(other.id, {
            config: () => store.get().localAi.servers.others.find((o) => o.id === other.id),
            apiKey: () => secrets.get(other.id)
          })
          otherAdapters.set(other.id, adapter)
        }
        return adapter
      })
    ]
  }
  const serverLabel = (server: ServerId): string => {
    if (server === 'lmstudio') return 'LM Studio'
    if (server === 'ollama') return 'Ollama'
    return store.get().localAi.servers.others.find((o) => o.id === server)?.name ?? server
  }
  /** Último estado de los servidores, para la píldora. */
  let knownServers: ServerInfo[] | null = null
  const runtime = createBrainRuntime({
    adapters: serverAdapters,
    machine: machineMemory,
    idleMinutes: () => store.get().localAi.idleUnloadMin,
    brains: () => store.get().localAi.brains,
    label: serverLabel,
    log: logger,
    enabled: () => paulaActive(store.get()),
    onServers: (servers) => {
      knownServers = servers
      emitPaulaEvent('paula:servers', servers)
      delineante.refreshStatus()
    },
    focused: windowFocused
  })
  const delineante = createDelineanteService({
    store,
    jobs: createJobStore({
      dir: delineanteDir,
      log: logger,
      brainLabel: (id) => {
        const brain = store.get().localAi.brains.find((b) => b.id === id)
        return brain ? brainLabel(brain) : null
      }
    }),
    runtime,
    servers: () => knownServers,
    claudeDir,
    projectContext: async (projectId) =>
      (await projectContext.compose({ projectId, folder: null })).text,
    listFiles: (root) => listProjectFiles(root, claudeDir()),
    locale: mainLocale,
    emit: emitDelineanteEvent,
    notify: (job, agentName) => notifier.onJobDone(job, agentName),
    onServerError: () => void runtime.servers(true),
    isIncognito: (sessionId) => chat.snapshot(sessionId)?.incognito ?? false,
    enabled: () => paulaActive(store.get()),
    log: logger
  })
  void delineante.init().catch((error) => logger.error('delineante', error))
  app.on('will-quit', () => {
    delineante.dispose()
    runtime.dispose()
  })

  // Cerrar con sesiones trabajando pide confirmación; al confirmar se detiene todo.
  // `quitting` = la app se va (no se oculta en la bandeja); `closingChats` = ya se están cerrando.
  let quitting = false
  let closingChats = false
  /** Con `restart`, en lugar de salir instala la actualización descargada y vuelve a abrir. */
  const quit = (restart = false): void => {
    if (closingChats) return
    closingChats = true
    quitting = true
    terminal.service?.disposeAll()
    delineante.dispose()
    void chat.closeAll().finally(() => {
      if (!restart || !updater.install()) app.quit()
    })
  }
  app.on('before-quit', (event) => {
    quitting = true
    if (chat.size === 0 || closingChats) return
    event.preventDefault()
    quit()
  })
  app.on('will-quit', () => {
    terminal.service?.disposeAll()
    tray?.dispose()
  })

  /** Trabajo vivo que se perdería al salir. */
  const busyNow = (): {
    working: number
    waiting: number
    terminals: number
    delineante: number
  } => ({
    ...chat.busy(),
    terminals: terminal.service?.running() ?? 0,
    delineante: delineante.running() ? 1 : 0
  })
  const isBusy = (busy: ReturnType<typeof busyNow>): boolean =>
    busy.working + busy.waiting + busy.terminals + busy.delineante > 0
  /** «Salir» del menú o de la bandeja: con trabajo vivo, la ventana pide confirmación. */
  const requestQuit = (): void => {
    const busy = busyNow()
    if (!isBusy(busy)) return app.quit()
    showWindow()
    if (mainWindow && !mainWindow.webContents.isDestroyed()) {
      mainWindow.webContents.send('app:closeRequest', busy)
    }
  }

  // Actualizaciones: solo la versión instalada; en desarrollo no hay `app-update.yml`.
  const updater = createAppUpdater({
    updater: app.isPackaged ? autoUpdater : null,
    emit: (status) => {
      for (const w of BrowserWindow.getAllWindows())
        if (!w.webContents.isDestroyed()) w.webContents.send('update:status', status)
    },
    skipped: () => store.get().update.skippedVersion,
    saveSkipped: (version) => store.set({ update: { skippedVersion: version } }),
    log: logger
  })
  app.on('will-quit', () => updater.dispose())
  /** «Reiniciar para actualizar»: con trabajo vivo, primero lo confirma la ventana. */
  const requestRestart = (): void => {
    const busy = busyNow()
    if (!isBusy(busy)) return quit(true)
    showWindow()
    if (mainWindow && !mainWindow.webContents.isDestroyed()) {
      mainWindow.webContents.send('app:closeRequest', { ...busy, restart: true })
    }
  }

  // Bandeja: solo con «Mantener en la bandeja al cerrar».
  let tray: AppTray | null = null
  let trayTimer: ReturnType<typeof setTimeout> | null = null
  const trayStatus = (): string | null => {
    const { working, waiting } = chat.busy()
    const parts: string[] = []
    if (working)
      parts.push(
        working === 1 ? t('1 sesión trabajando') : t('{n} sesiones trabajando', { n: working })
      )
    if (waiting)
      parts.push(
        waiting === 1 ? t('1 esperando permiso') : t('{n} esperando permiso', { n: waiting })
      )
    return parts.length ? parts.join(' · ') : null
  }
  const scheduleTrayUpdate = (): void => {
    if (!tray || trayTimer) return
    trayTimer = setTimeout(() => {
      trayTimer = null
      tray?.update()
    }, 1000)
  }
  const syncTray = (closeToTray: boolean): void => {
    if (closeToTray && !tray) {
      try {
        tray = createTray({
          icon: trayIcon,
          onShow: showWindow,
          onNewSession: () => sendCommand('new-session'),
          onQuit: requestQuit,
          status: trayStatus
        })
      } catch (error) {
        logger.error('tray', error)
      }
    } else if (!closeToTray && tray) {
      tray.dispose()
      tray = null
    }
  }

  // Raíz permitida de cada destino y terminal de respaldo.
  const rootDeps = {
    claudeDir,
    projectPath: (id: string) => store.get().projects.find((p) => p.id === id)?.path ?? null,
    specFolderRoot: (folderId: string) => specService.fileRoot(folderId),
    sessionCwd: (id: string) =>
      projectsService.session(id)?.cwd ??
      transcripts.resumeTarget(id)?.cwd ??
      chat.snapshot(id)?.cwd ??
      null
  }
  const terminal = setupTerminal({
    ...rootDeps,
    settings: () => store.get().terminal,
    customClaudeDir: () => {
      const resolved = resolvedClaudeDir()
      return resolved.source === 'settings' ? resolved.dir : null
    },
    bundledClaude: claudePath ?? null,
    resumeTarget: (id) => transcripts.resumeTarget(id),
    sessionTitle: (id) => projectsService.session(id)?.title ?? null
  })

  // Menú nativo: en Windows y Linux no se ve; da los atajos. Se rehace al cambiar de idioma.
  const buildMenu = (): void =>
    Menu.setApplicationMenu(
      Menu.buildFromTemplate(
        buildMenuTemplate({
          platform: process.platform,
          dev: is.dev,
          appName: 'OpenClod',
          send: sendCommand,
          quit: requestQuit,
          openLogs: () => void shell.openPath(join(app.getPath('userData'), 'logs'))
        })
      )
    )

  hardenSession()
  /** Paula se activa o desactiva sin reiniciar: con trabajo pendiente, se para y se libera. */
  let paulaOn = paulaActive(store.get())
  const onPaulaToggled = (enabled: boolean): void => {
    if (enabled === paulaOn) return
    paulaOn = enabled
    if (enabled) {
      void runtime.servers(true).finally(() => delineante.refreshStatus())
      return
    }
    void delineante
      .stopAll()
      .then(() => runtime.unloadOwned())
      .catch((error: unknown) => logger.error('delineante', error))
      .finally(() => delineante.refreshStatus())
  }
  registerSettingsIpc(
    store,
    () => {
      watcher.restart()
      indexService?.rebuild().catch((error) => logger.error('index', error))
    },
    (settings) => {
      const before = mainLocale()
      applyLocale()
      if (mainLocale() !== before) {
        buildMenu()
        syncShellMenu()
        // La bandeja se vuelve a crear con los textos nuevos.
        tray?.dispose()
        tray = null
      }
      syncTray(settings.window.closeToTray)
      onPaulaToggled(paulaActive(settings))
    }
  )
  registerAuthIpc(() =>
    readAuthStatus({
      claudePath: claudePath ?? null,
      customClaudeDir: () => {
        const resolved = resolvedClaudeDir()
        return resolved.source === 'settings' ? resolved.dir : null
      }
    })
  )
  // «Abrir en OpenClod» en el Explorador: si está activado, se mantiene al día con el
  // ejecutable (otra carpeta de instalación) y el idioma.
  const shellMenu = createShellMenu({
    platform: process.platform,
    packaged: app.isPackaged,
    exePath: process.execPath,
    reg: runReg
  })
  const syncShellMenu = (): void =>
    void shellMenu.sync(t('Abrir en OpenClod')).catch((error) => logger.error('system', error))
  syncShellMenu()
  registerSystemIpc({ gitVersion: () => git.version(), shellMenu })
  registerUpdateIpc(updater, { restart: requestRestart })
  // Eliminar conversaciones: a la papelera, y el índice las quita en la pasada.
  const trash = reader
    ? async (sessionIds: string[]) => {
        const outcome = await trashSessions(sessionIds, {
          reader,
          projectsDir: projectsDirOf(claudeDir()),
          chatState: (id) => chat.chatState(id),
          closeChat: (id) => chat.close(id),
          trash: (path) => shell.trashItem(path)
        })
        if (outcome.conversations.length > 0) {
          projectsService.forget(outcome.conversations)
          void projectContext
            .forgetApplied(outcome.conversations)
            .catch((error) => logger.error('context', error))
          logger.info('sessions', `${outcome.conversations.length} conversaciones a la papelera`)
          await indexService?.refresh().catch((error) => logger.error('index', error))
        }
        return { trashed: outcome.trashed, skipped: outcome.skipped }
      }
    : undefined
  // En Windows, una carpeta `<id>/` vigilada no se puede renombrar: la vigilancia se pausa.
  const withWatcherPaused = async <T>(fn: () => Promise<T>): Promise<T> => {
    const watching = watcher.status().state === 'watching'
    if (watching) await watcher.pause()
    try {
      return await fn()
    } finally {
      if (watching) watcher.start()
    }
  }
  // Mover conversaciones: sus archivos a la carpeta del destino y la reasignación a `state.json`.
  const move = reader
    ? async (sessionIds: string[], projectId: string) => {
        const project = store.get().projects.find((p) => p.id === projectId)
        if (!project) throw new ProjectError('NOT_FOUND', t('El proyecto no existe.'))
        // Las carpetas son del proyecto: al cambiar de proyecto, la sesión sale de la suya.
        const conversations = projectsService.conversationsOf(sessionIds)
        const outcome = await withWatcherPaused(() =>
          moveSessions(sessionIds, project.path, {
            reader,
            projectsDir: projectsDirOf(claudeDir()),
            chatState: (id) => chat.chatState(id),
            closeChat: (id) => chat.close(id),
            log: logger
          })
        )
        if (outcome.sessions.length > 0) {
          const movedConversations = new Set(projectsService.conversationsOf(outcome.sessions))
          projectsService.clearFolders(conversations.filter((c) => movedConversations.has(c)))
          const moves = { ...store.get().sessionMoves }
          for (const id of outcome.sessions) moves[id] = project.path
          store.set({ sessionMoves: moves })
          logger.info(
            'sessions',
            `${outcome.moved.length} conversaciones movidas a ${project.name}`
          )
          await indexService?.refresh().catch((error) => logger.error('index', error))
        }
        return { moved: outcome.moved, skipped: outcome.skipped }
      }
    : undefined
  // Cambiar la carpeta de un proyecto: conversaciones y memoria a la carpeta de la ruta nueva.
  const relocateDeps = (): RelocateDeps | null =>
    reader
      ? {
          reader,
          projectsDir: projectsDirOf(claudeDir()),
          project: (id) => projectsService.get(id),
          view: (id) => projectsService.view(id),
          checkTarget: (id, path) => projectsService.checkTarget(id, path),
          repoint: (id, path, ids) => projectsService.repoint(id, path, ids),
          busyIn: (cwd) => chat.busyIn(cwd),
          chatState: (id) => chat.chatState(id),
          closeChat: (id) => chat.close(id),
          paused: withWatcherPaused,
          refresh: async () => {
            await indexService?.refresh()
          },
          log: logger
        }
      : null
  const relocate = reader
    ? {
        check: (id: string, path: string) => checkRelocate(id, path, relocateDeps()!),
        run: async (id: string, path: string) => {
          const result = await relocateProject(id, path, relocateDeps()!)
          logger.info(
            'projects',
            `Carpeta cambiada: ${result.moved.length} conversaciones movidas, ${result.skipped.length} pendientes, memoria ${result.memory}`
          )
          return result
        }
      }
    : undefined
  registerProjectsIpc(projectsService, transcripts, follower, trash, move, relocate, refreshSpecs)
  registerStatusesIpc(createStatusesService({ store, projects: projectsService }))
  registerSpecIpc(specService, specStore, {
    project: (projectId) => projectsService.get(projectId),
    onRootChanged: refreshSpecs
  })
  registerFilesIpc({
    ...rootDeps,
    git,
    mentions: createFileMentions({ claudeDir }),
    projects: projectsService,
    transcripts
  })
  registerProjectSettingsIpc({
    ...rootDeps,
    store,
    onSpecsDirChanged: refreshSpecs,
    specsLocation: (projectId) => specService.location(projectId),
    specsStorePath: async (projectId) => {
      const project = store.get().projects.find((p) => p.id === projectId)
      return project ? specService.specsRoot(project, 'app') : null
    }
  })
  registerContextIpc({
    service: projectContext,
    projectExists: (id) => store.get().projects.some((p) => p.id === id),
    openPath: (path) => shell.openPath(path),
    preview: (cwd, folderId, sdd) => composeContext(cwd, folderId, sdd ? { sdd } : {})
  })
  registerDelineanteIpc({
    store,
    service: delineante,
    locale: mainLocale,
    claudeDir,
    projectRoot: (projectId) => resolveRoot({ projectId }, rootDeps)
  })
  registerPaulaIpc({
    store,
    secrets,
    runtime,
    machine: machineMemory,
    toolsHint: async (server, model) => {
      const adapter = serverAdapters().find((a) => a.id === server)
      const models = adapter ? await adapter.listModels() : []
      return models.find((m) => m.key === model)?.toolsHint ?? null
    },
    onChanged: () => delineante.refreshStatus()
  })
  registerTerminalIpc(terminal.service, terminal.shells)
  // Plugins: `claude plugin …` con el mismo binario y la misma carpeta que las sesiones.
  const plugins = new PluginService({
    cli: new PluginCli(
      createPluginRunner({
        claudePath: claudePath ?? null,
        customClaudeDir: () => {
          const resolved = resolvedClaudeDir()
          return resolved.source === 'settings' ? resolved.dir : null
        }
      }),
      logger
    ),
    homeDir: homedir(),
    logger,
    pluginsDir: () => join(claudeDir(), 'plugins'),
    catalogFile: join(app.getPath('userData'), 'plugin-catalog.json')
  })
  plugins.onCatalogChanged(() => {
    for (const w of BrowserWindow.getAllWindows())
      if (!w.webContents.isDestroyed()) w.webContents.send('plugins:catalog-changed')
  })
  plugins.onChanged((change) => {
    for (const w of BrowserWindow.getAllWindows())
      if (!w.webContents.isDestroyed()) w.webContents.send('plugins:changed')
    chat.reloadPluginsAll(change.scope === 'local' ? change.projectCwd : undefined)
  })
  registerPluginsIpc(plugins, rootDeps)
  // «Actualizar» reintenta la vigilancia si estaba apagada o en sondeo.
  registerIndexIpc(
    indexService,
    () => indexService?.status() ?? statusOf(false),
    () => {
      if (watcher.status().state !== 'watching') watcher.restart()
    }
  )
  registerSearchIpc(reader, store, () => indexService?.progress ?? null)
  registerUsageIpc(reader, store, limits)
  registerClaudeIpc(store)
  registerChatIpc(chat, {
    catalog: () => {
      const { models, commands } = store.get().chatCache
      return { models, commands }
    },
    onQuit: quit
  })
  buildMenu()

  // Ventana con el tamaño y la posición de la última vez.
  const restored = restoreBounds(
    store.get().windowState,
    screen.getAllDisplays().map((d) => d.workArea),
    screen.getPrimaryDisplay().workArea
  )
  const win = createMainWindow({ bounds: restored.bounds })
  if (restored.maximized) win.maximize()
  mainWindow = win
  const winId = win.webContents.id
  let saveTimer: ReturnType<typeof setTimeout> | null = null
  const saveWindowState = (): void => {
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = null
    if (win.isDestroyed() || win.isMinimized() || win.isFullScreen()) return
    try {
      store.set({ windowState: { ...win.getNormalBounds(), maximized: win.isMaximized() } })
    } catch (error) {
      logger.error('window', error)
    }
  }
  const saveSoon = (): void => {
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(saveWindowState, 500)
  }
  win.on('resize', saveSoon)
  win.on('move', saveSoon)
  win.on('maximize', saveSoon)
  win.on('unmaximize', saveSoon)

  win.on('closed', () => {
    follower.untrack(winId)
    terminal.service?.closeOwner(winId)
  })
  win.on('close', (event) => {
    saveWindowState()
    if (quitting) return
    // Con la bandeja activada, cerrar solo oculta: chats y terminales siguen.
    if (tray) {
      event.preventDefault()
      win.hide()
      return
    }
    const busy = busyNow()
    if (!isBusy(busy)) return
    event.preventDefault()
    if (!win.webContents.isDestroyed()) win.webContents.send('app:closeRequest', busy)
  })
  syncTray(store.get().window.closeToTray)

  // Carpeta abierta desde el Explorador: se importa (o se reutiliza), se activa y la ventana
  // abre una «Nueva sesión» en ella.
  const pageLoaded = new Promise<void>((resolve) =>
    win.webContents.once('did-finish-load', () => resolve())
  )
  openFolder = (path) => {
    projectsService.import(path).then(
      async (project) => {
        logger.info('main', 'Carpeta abierta desde el Explorador')
        await pageLoaded
        showWindow()
        if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
          win.webContents.send('app:openedProject', { projectId: project.id })
        }
      },
      (error: unknown) => {
        logger.error('main', error)
        const detail = error instanceof ProjectError ? error.message : String(error)
        void dialog.showMessageBox(win, {
          type: 'warning',
          title: 'OpenClod',
          message: t('No se pudo abrir la carpeta en OpenClod.'),
          detail: `${path}\n\n${detail}`
        })
      }
    )
  }
  const startFolder = folderFromArgv(process.argv, app.isPackaged)
  if (startFolder) openFolder(startFolder)

  win.once('ready-to-show', () => {
    logger.info('main', 'Ventana mostrada')
    indexService
      ?.refresh()
      .catch((error) => logger.error('index', error))
      .finally(() => watcher.start())
    if (!indexService) watcher.start()
    updater.start()
    runtime.start()
    // Specs de las carpetas SDD del proyecto activo.
    refreshSpecs()
  })

  // Sin vigilancia: comprobación cada 30 s, solo con la ventana enfocada.
  let poll: ReturnType<typeof setInterval> | null = null
  const stopPoll = (): void => {
    if (poll) clearInterval(poll)
    poll = null
  }
  win.on('focus', () => {
    void runtime.servers(true)
    stopPoll()
    poll = setInterval(() => {
      if (watcher.status().state === 'polling') onBatch([])
    }, 30_000)
  })
  win.on('blur', stopPoll)
  win.on('closed', stopPoll)

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow()
  })
})

/**
 * Comprueba el esquema con `openIndex` y deja abierto solo el lector del main; la conexión con
 * escritura es del worker.
 */
function openIndexReaderChecked(file: string): {
  reader: Database.Database | null
  error?: string
} {
  const opened = openIndex(file)
  if (!opened.ok) return { reader: null, error: opened.error }
  try {
    return { reader: openIndexReader(file) }
  } catch (error) {
    logger.error('index', error)
    return { reader: null, error: error instanceof Error ? error.message : String(error) }
  } finally {
    opened.db.close()
  }
}

function errorStatus(path: string, error: string): IndexStatus {
  return {
    path,
    ok: false,
    error,
    schemaVersion: SCHEMA_VERSION,
    files: 0,
    sessions: 0,
    usageEvents: 0,
    usage: { input: 0, output: 0, cacheCreation: 0, cacheRead: 0 },
    hiddenSessions: 0,
    running: false
  }
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { Api } from '../shared/ipc-contract'
import type { Locale } from '../shared/i18n'
import { invoke, subscribe } from './ipc'

// Solo funciones concretas del contrato: nunca se expone `ipcRenderer`.
// El idioma se pide de forma síncrona: la interfaz lo necesita antes de pintar nada.
function readLocale(): Locale {
  try {
    return ipcRenderer.sendSync('i18n:locale') === 'en' ? 'en' : 'es'
  } catch {
    return 'es'
  }
}

const api: Api = {
  locale: readLocale(),
  auth: {
    status: () => invoke('auth:status', undefined)
  },
  settings: {
    get: () => invoke('settings:get', undefined),
    set: (patch) => invoke('settings:set', patch)
  },
  system: {
    ping: (msg) => invoke('system:ping', { msg }),
    info: () => invoke('system:info', undefined),
    pickFolder: (purpose) => invoke('system:pickFolder', purpose ? { purpose } : undefined),
    pickFiles: () => invoke('system:pickFiles', undefined),
    shellMenu: () => invoke('system:shellMenu', undefined),
    setShellMenu: (enabled) => invoke('system:setShellMenu', { enabled }),
    setIncognitoFrame: (on) => invoke('system:setIncognitoFrame', { on }),
    edit: (action) => invoke('system:edit', { action }),
    clipboardHasData: () => invoke('system:clipboardHasData', undefined)
  },
  git: {
    info: (args) => invoke('git:info', args)
  },
  files: {
    read: (args) => invoke('files:read', args),
    diff: (args) => invoke('files:diff', args),
    open: (args) => invoke('files:open', args),
    mentions: (args) => invoke('files:mentions', args),
    revealExport: (path) => invoke('files:revealExport', { path }),
    pathFor: (file) => {
      try {
        return webUtils.getPathForFile(file)
      } catch {
        return ''
      }
    }
  },
  terminal: {
    shells: () => invoke('terminal:shells', undefined),
    open: (args) => invoke('terminal:open', args),
    list: () => invoke('terminal:list', undefined),
    attach: (id) => invoke('terminal:attach', { id }),
    write: (id, data) => invoke('terminal:write', { id, data }),
    resize: (id, cols, rows) => invoke('terminal:resize', { id, cols, rows }),
    restart: (id) => invoke('terminal:restart', { id }),
    close: (id) => invoke('terminal:close', { id }),
    onData: (callback) => subscribe('terminal:data', callback),
    onExit: (callback) => subscribe('terminal:exit', callback)
  },
  plugins: {
    installed: () => invoke('plugins:installed', undefined),
    availablePage: (args) => invoke('plugins:available-page', args),
    inventory: (id) => invoke('plugins:inventory', { id }),
    options: (id) => invoke('plugins:options', { id }),
    install: (args) => invoke('plugins:install', args),
    update: (args) => invoke('plugins:update', args),
    uninstall: (args) => invoke('plugins:uninstall', args),
    setEnabled: (args) => invoke('plugins:set-enabled', args),
    forProject: (projectId) => invoke('plugins:project', { projectId }),
    marketplaces: () => invoke('plugins:marketplaces', undefined),
    addMarketplace: (source) => invoke('plugins:marketplace-add', { source }),
    removeMarketplace: (name) => invoke('plugins:marketplace-remove', { name }),
    updateMarketplace: (name) =>
      invoke('plugins:marketplace-update', name === undefined ? {} : { name }),
    onChanged: (callback) => subscribe('plugins:changed', () => callback()),
    onCatalogChanged: (callback) => subscribe('plugins:catalog-changed', () => callback())
  },
  claudeMd: {
    read: (projectId) => invoke('claudeMd:read', { projectId }),
    write: (args) => invoke('claudeMd:write', args)
  },
  projectSettings: {
    read: (projectId) => invoke('projectSettings:read', { projectId }),
    write: (args) => invoke('projectSettings:write', args),
    setChrome: (projectId, enabled) => invoke('projectSettings:setChrome', { projectId, enabled }),
    setSpecsDir: (projectId, specsDir) =>
      invoke('projectSettings:setSpecsDir', { projectId, specsDir }),
    setSpecsLocation: (projectId, location) =>
      invoke('projectSettings:setSpecsLocation', { projectId, location })
  },
  spec: {
    read: (folderId) => invoke('spec:read', { folderId }),
    candidates: (projectId) => invoke('spec:candidates', { projectId }),
    createFolder: (projectId, dir, store) =>
      invoke('spec:createFolder', { projectId, dir, ...(store ? { store } : {}) }),
    relink: (folderId, dir, store) =>
      invoke('spec:relink', { folderId, dir, ...(store ? { store } : {}) }),
    nextNumber: (projectId) => invoke('spec:nextNumber', { projectId }),
    copyToStore: (folderId) => invoke('spec:copyToStore', { folderId }),
    onChanged: (callback) => subscribe('spec:changed', callback),
    onCreated: (callback) => subscribe('spec:created', callback)
  },
  specStore: {
    info: () => invoke('specStore:info', undefined),
    hasSpecs: () => invoke('specStore:hasSpecs', undefined),
    orphans: () => invoke('specStore:orphans', undefined),
    setRoot: (root, move) => invoke('specStore:setRoot', { root, move }),
    trash: (names) => invoke('specStore:trash', { names }),
    open: (projectId) => invoke('specStore:open', projectId ? { projectId } : {})
  },
  projects: {
    list: () => invoke('projects:list', undefined),
    import: (path) => invoke('projects:import', { path }),
    importMany: (paths) => invoke('projects:importMany', { paths }),
    remove: (id) => invoke('projects:remove', { id }),
    customize: (input) => invoke('projects:customize', input),
    relocateCheck: (id, path) => invoke('projects:relocateCheck', { id, path }),
    relocate: (id, path) => invoke('projects:relocate', { id, path }),
    select: (id) => invoke('projects:select', { id }),
    active: () => invoke('projects:active', undefined),
    discover: () => invoke('projects:discover', undefined)
  },
  context: {
    list: (projectId) => invoke('context:list', { projectId }),
    read: (projectId, name) => invoke('context:read', { projectId, name }),
    write: (args) => invoke('context:write', args),
    rename: (projectId, from, to) => invoke('context:rename', { projectId, from, to }),
    remove: (projectId, name) => invoke('context:remove', { projectId, name }),
    setEnabled: (projectId, name, enabled) =>
      invoke('context:setEnabled', { projectId, name, enabled }),
    openFolder: (projectId) => invoke('context:openFolder', { projectId }),
    preview: (args) => invoke('context:preview', args)
  },
  folders: {
    list: (projectId) => invoke('folders:list', { projectId }),
    create: (input) => invoke('folders:create', input),
    update: (input) => invoke('folders:update', input),
    remove: (id) => invoke('folders:remove', { id })
  },
  statuses: {
    get: (projectId) => invoke('statuses:get', { projectId }),
    set: (projectId, statuses) => invoke('statuses:set', { projectId, statuses }),
    assign: (input) => invoke('statuses:assign', input)
  },
  sessions: {
    list: (projectId) => invoke('sessions:list', { projectId }),
    get: (sessionId) => invoke('sessions:get', { sessionId }),
    update: (patch) => invoke('sessions:update', patch),
    trash: (sessionIds) => invoke('sessions:trash', { sessionIds }),
    move: (sessionIds, projectId) => invoke('sessions:move', { sessionIds, projectId }),
    metaStats: () => invoke('sessions:metaStats', undefined),
    transcript: (sessionId) => invoke('sessions:transcript', { sessionId }),
    subagent: (sessionId, agentId) => invoke('sessions:subagent', { sessionId, agentId }),
    follow: (sessionId) => invoke('sessions:follow', { sessionId }),
    export: (args) => invoke('sessions:export', args),
    onAppended: (callback) => subscribe('sessions:appended', callback)
  },
  index: {
    status: () => invoke('index:status', undefined),
    refresh: () => invoke('index:refresh', undefined),
    rebuild: () => invoke('index:rebuild', undefined),
    onUpdated: (callback) => subscribe('index:updated', callback)
  },
  usage: {
    report: (query) => invoke('usage:report', query),
    limits: () => invoke('usage:limits', undefined),
    probe: (force) => invoke('usage:probe', { force }),
    sessionCost: (sessionId) => invoke('usage:sessionCost', sessionId),
    onLimits: (callback) => subscribe('usage:limits', callback)
  },
  search: {
    query: (args) => invoke('search:query', args)
  },
  claude: {
    scan: () => invoke('claude:scan', undefined),
    dir: () => invoke('claude:dir', undefined)
  },
  chat: {
    start: (args) => invoke('chat:start', args),
    send: (args) => invoke('chat:send', args),
    queueEdit: (args) => invoke('chat:queueEdit', args),
    queueRemove: (args) => invoke('chat:queueRemove', args),
    queueSendNow: (args) => invoke('chat:queueSendNow', args),
    interrupt: (sessionId) => invoke('chat:interrupt', { sessionId }),
    permission: (args) => invoke('chat:permission', args),
    setModel: (sessionId, model) => invoke('chat:setModel', { sessionId, model }),
    setMode: (sessionId, mode) => invoke('chat:setMode', { sessionId, mode }),
    setChrome: (sessionId, enabled) => invoke('chat:setChrome', { sessionId, enabled }),
    stopTask: (sessionId, taskId) => invoke('chat:stopTask', { sessionId, taskId }),
    reloadPlugins: (sessionId) => invoke('chat:reloadPlugins', { sessionId }),
    close: (sessionId) => invoke('chat:close', { sessionId }),
    reconciled: (sessionId, uuids) => invoke('chat:reconciled', { sessionId, uuids }),
    snapshot: (sessionId) => invoke('chat:snapshot', { sessionId }),
    active: () => invoke('chat:active', undefined),
    catalog: () => invoke('chat:catalog', undefined),
    onEvent: (callback) => subscribe('chat:event', callback)
  },
  app: {
    quit: (restart) => invoke('app:quit', restart ? { restart } : undefined),
    onCloseRequest: (callback) => subscribe('app:closeRequest', callback),
    onNavigate: (callback) => subscribe('app:navigate', callback),
    onCommand: (callback) => subscribe('app:command', callback),
    onOpenedProject: (callback) => subscribe('app:openedProject', callback)
  },
  paula: {
    get: () => invoke('paula:get', undefined),
    servers: (refresh) => invoke('paula:servers', refresh === undefined ? {} : { refresh }),
    models: (server) => invoke('paula:models', { server }),
    saveBrain: (brain) => invoke('paula:saveBrain', brain),
    deleteBrain: (id) => invoke('paula:deleteBrain', { id }),
    testBrain: (args) => invoke('paula:testBrain', args),
    savePaula: (paula) => invoke('paula:savePaula', paula),
    setIdle: (minutes) => invoke('paula:setIdle', { minutes }),
    unloadNow: () => invoke('paula:unloadNow', undefined),
    saveServer: (server) => invoke('paula:saveServer', server),
    deleteServer: (id) => invoke('paula:deleteServer', { id }),
    setKey: (server, key) => invoke('paula:setKey', { server, key }),
    onProgress: (callback) => subscribe('paula:progress', callback),
    onFit: (callback) => subscribe('paula:fit', callback),
    onBrainTested: (callback) => subscribe('paula:brainTested', callback),
    onServers: (callback) => subscribe('paula:servers', callback)
  },
  delineante: {
    projectConfig: (projectId) => invoke('delineante:projectConfig', { projectId }),
    saveTemplates: (args) => invoke('delineante:saveTemplates', args),
    restoreTemplate: (args) => invoke('delineante:restoreTemplate', args),
    saveChecks: (args) => invoke('delineante:saveChecks', args),
    create: (args) => invoke('delineante:create', args),
    list: (args) => invoke('delineante:list', args),
    get: (projectId, jobId) => invoke('delineante:get', { projectId, jobId }),
    diff: (args) => invoke('delineante:diff', args),
    stop: (jobId) => invoke('delineante:stop', { jobId }),
    dequeue: (jobId) => invoke('delineante:dequeue', { jobId }),
    reorder: (projectId, jobIds) => invoke('delineante:reorder', { projectId, jobIds }),
    accept: (args) => invoke('delineante:accept', args),
    reject: (args) => invoke('delineante:reject', args),
    correct: (args) => invoke('delineante:correct', args),
    freeMemory: (jobId, free) => invoke('delineante:freeMemory', { jobId, free }),
    status: () => invoke('delineante:status', undefined),
    onChanged: (callback) => subscribe('delineante:changed', callback),
    onStep: (callback) => subscribe('delineante:step', callback),
    onStatus: (callback) => subscribe('delineante:status', callback)
  },
  update: {
    status: () => invoke('update:status', undefined),
    check: () => invoke('update:check', undefined),
    skip: (version) => invoke('update:skip', { version }),
    install: () => invoke('update:install', undefined),
    onStatus: (callback) => subscribe('update:status', callback)
  }
}

contextBridge.exposeInMainWorld('api', api)

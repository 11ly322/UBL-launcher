import { app, BrowserWindow, clipboard, dialog, ipcMain, shell } from 'electron'
import type { OpenDialogOptions } from 'electron'
import { randomUUID } from 'node:crypto'
import { basename, join } from 'node:path'
import { copyFileSync, existsSync, writeFileSync } from 'node:fs'
import { migrateDataLocation } from './dataLocation'
import type {
  CreateInstanceInput,
  Result,
  Settings,
  StartGuestInput,
  StartHostInput,
  CoreModListExport,
  CoreUpdateAsset,
  Instance,
  ModpackArchiveInfo,
  ModpackImportRequest,
  UpdateInstanceInput
} from '../shared/types'
import type { ModSearchOptions } from '../shared/modSearch'
import { translateSearchQuery } from '../shared/modI18n'
import {
  cachedJavaStatus,
  errorMessage,
  normalizeJavaPath,
  refreshJavaInBackground,
  scanJavaRuntimes
} from './java'
import {
  cachedLatestVersions,
  isGameRunning,
  launchInstance,
  listVersions,
  runningInstanceIds,
  startInstanceInstall,
  stopGame
} from './minecraft'
import { deleteInstanceData, listInstanceMods, removeMod, setModEnabled } from './mods'
import {
  archiveSnapshots,
  createSnapshot,
  deleteSnapshot,
  listSnapshots,
  previewSnapshot,
  restoreSnapshot
} from './snapshots'
import {
  getModProject,
  searchMods,
  startModInstall
} from './modrinth'
import {
  getCurseForgeProject,
  searchCurseForge,
  startCurseForgeInstall
} from './curseforge'
import { normalizeTheme, type LauncherStore } from './store'
import { getLoaderAvailability } from './loaders'
import { setInstanceLoader } from './instanceLoader'
import { RustCoreClient, toRustInstance } from './rustCore'
import { assertOnline, isOffline, setOffline } from './networkPolicy'
import { configureNetwork } from './downloadAgent'
import { configureNetworkConcurrency } from './networkQueue'
import { configureModrinthBase } from './modrinth'
import { configureCurseForgeBase } from './curseforge'
import { applyUpdate, checkForUpdates, downloadUpdate } from './updateManager'
import { installAsset } from './assets'
import { downloadStandaloneMod, installStandaloneLoader } from './standalone'
import { importModpackArchive, inspectModpackArchive } from './modpackImport'
import { installOptiFine } from './optifine'
import { listPlugins, openPluginsFolder } from './plugins'
import {
  checkModUpdates,
  listModBackups,
  rollbackModUpdate,
  setModUpdatePreference,
  updateInstalledMod
} from './modUpdates'
import type { TaskManager } from './tasks'
import { COMMUNITY_RELAYS, measureAddressLatency, measureRelayLatency, multiplayerManager } from './multiplayer'

interface IpcContext {
  store: LauncherStore
  tasks: TaskManager
  rustCore: RustCoreClient
  getMainWindow: () => BrowserWindow | null
}

function broadcast(channel: string, payload: unknown): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send(channel, payload)
  }
}

const NETWORK_CHANNELS = new Set([
  'versions:list',
  'instances:create',
  'instances:import-modpack',
  'modpacks:import-picked',
  'mods:search',
  'mods:project',
  'mods:install',
  'mods:update',
  'mods:download-file',
  'loaders:install-standalone',
  'assets:install',
  'auth:microsoft-login',
  'update:check',
  'update:download',
  'multiplayer:host',
  'multiplayer:guest',
  'crash:preview',
  'crash:apply'
])

function handle<T>(
  channel: string,
  callback: (...args: any[]) => Promise<T> | T,
  passEvent = false
): void {
  ipcMain.handle(channel, async (event, ...args): Promise<Result<T>> => {
    try {
      if (isOffline() && NETWORK_CHANNELS.has(channel)) {
        throw new Error('离线模式已开启，已阻止网络请求')
      }
      return { ok: true, value: await callback(...(passEvent ? [event, ...args] : args)) }
    } catch (error) {
      return { ok: false, error: errorMessage(error) }
    }
  })
}

export function registerIpcHandlers(context: IpcContext): void {
  const { store, tasks, rustCore, getMainWindow } = context
  const pendingModpacks = new Map<
    string,
    { path: string; expiresAt: number; info: ModpackArchiveInfo; createdInstanceId?: string }
  >()

  const notifyChange = (reason: string): void => {
    broadcast('data:changed', reason)
  }

  tasks.on('update', (list) => {
    broadcast('tasks:update', list)
  })

  handle('auth:microsoft-login', async () => {
    const { loginMicrosoftAccount } = await import('./microsoft')
    const account = await loginMicrosoftAccount(store, getMainWindow())
    notifyChange('account')
    return account
  })

  handle('auth:set-active', async (uuid: string) => {
    if (typeof uuid !== 'string' || !uuid.trim()) throw new Error('请选择要切换的账号')
    const account = store.setActiveAccount(uuid.trim())
    notifyChange('account')
    return account
  })

  handle('auth:logout', async () => {
    store.clearMicrosoftAuth()
    notifyChange('account')
    return store.getPublicAccount()
  })

  handle('skin:choose', async (model: 'classic' | 'slim') => {
    const window = getMainWindow()
    const options: OpenDialogOptions = {
      title: '选择 Minecraft 皮肤',
      buttonLabel: '使用这个皮肤',
      properties: ['openFile'],
      filters: [{ name: 'Minecraft 皮肤 (PNG)', extensions: ['png'] }]
    }
    const result = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options)
    if (result.canceled || !result.filePaths[0]) return null
    const { nativeImage } = await import('electron')
    const image = nativeImage.createFromPath(result.filePaths[0])
    if (image.isEmpty()) throw new Error('无法读取这个 PNG 文件')
    const size = image.getSize()
    if (size.width !== 64 || (size.height !== 64 && size.height !== 32)) {
      throw new Error(`皮肤尺寸需要是 64×64（或旧版 64×32），当前是 ${size.width}×${size.height}`)
    }
    const fileName = `${store.config.account.uuid}.png`
    const { writeFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    writeFileSync(join(store.skinsPath, fileName), image.toPNG())
    store.setSkin({ fileName, model: model === 'slim' ? 'slim' : 'classic' })
    notifyChange('account')
    return store.getPublicAccount()
  })

  handle('skin:apply', async (instanceId: string) => {
    const { applySkinToInstance } = await import('./skin')
    const result = await applySkinToInstance(store, instanceId)
    notifyChange('skin-applied')
    return result
  })

  const snapshot = () => ({
    appVersion: app.getVersion(),
    configPath: store.configPath,
    dataPath: store.dataPath,
    dataPathWarning: store.dataPathWarning,
    settings: store.settings,
    account: store.getPublicAccount(),
    accounts: store.getPublicAccounts(),
    activeAccountId: store.getPublicAccount().uuid,
    instances: store.instances.map((instance) => {
      const { mods: _mods, ...summary } = instance
      return { ...summary, modCount: listInstanceMods(store, instance).length }
    }),
    tasks: tasks.list(),
    runningInstanceIds: runningInstanceIds(),
    latest: cachedLatestVersions()
  })

  handle('app:bootstrap', async () => {
    const java = cachedJavaStatus(store)
    refreshJavaInBackground(store, (status) => {
      getMainWindow()?.webContents.send('java:updated', status)
    })
    return { ...snapshot(), java }
  })

  handle('app:snapshot', async () => snapshot())

  handle('app:copy-text', async (text: string) => {
    clipboard.writeText(text)
  })

  handle('multiplayer:state', async () => multiplayerManager.getState())
  handle('multiplayer:latency', async () => {
    const state = multiplayerManager.getState()
    return {
      relay: await measureRelayLatency(),
      address: state.address ? await measureAddressLatency(state.address) : null
    }
  })
  handle('multiplayer:diagnostics', async () => ({
    generatedAt: new Date().toISOString(),
    appVersion: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    relays: [...COMMUNITY_RELAYS],
    relayLatency: await measureRelayLatency(),
    addressLatency: multiplayerManager.getState().address
      ? await measureAddressLatency(multiplayerManager.getState().address as string)
      : null,
    state: multiplayerManager.getState()
  }))
  handle('multiplayer:host', async (input: StartHostInput) => multiplayerManager.startHost(input))
  handle('multiplayer:guest', async (input: StartGuestInput) =>
    multiplayerManager.startGuest(input)
  )
  handle('multiplayer:stop', async () => multiplayerManager.stop())

  handle('app:window', async (action: 'minimize' | 'maximize' | 'close') => {
    const window = getMainWindow()
    if (!window) return
    if (action === 'minimize') window.minimize()
    else if (action === 'maximize') {
      if (window.isMaximized()) window.unmaximize()
      else window.maximize()
    } else if (action === 'close') window.close()
  })

  handle('versions:list', async (includeSnapshots: boolean) => {
    return listVersions(Boolean(includeSnapshots))
  })

  handle('java:refresh', async () => {
    return scanJavaRuntimes(store, { force: true })
  })

  handle('java:choose', async () => {
    const window = getMainWindow()
    const options: OpenDialogOptions = {
      title: '选择 Java 可执行文件',
      buttonLabel: '使用此 Java',
      properties: ['openFile'],
      filters:
        process.platform === 'win32'
          ? [{ name: 'Java 可执行文件', extensions: ['exe'] }]
          : [{ name: 'Java 可执行文件', extensions: ['*'] }]
    }
    const result = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options)
    if (result.canceled || !result.filePaths[0]) return null
    return normalizeJavaPath(result.filePaths[0])
  })

  handle('settings:update', async (patch: Partial<Settings>) => {
    const safePatch: Partial<Settings> = {}
    if (typeof patch.memoryMb === 'number') safePatch.memoryMb = patch.memoryMb
    if (typeof patch.javaPath === 'string') safePatch.javaPath = patch.javaPath
    if (typeof patch.showSnapshots === 'boolean') safePatch.showSnapshots = patch.showSnapshots
    if (typeof patch.minimizeOnLaunch === 'boolean') safePatch.minimizeOnLaunch = patch.minimizeOnLaunch
    if (typeof patch.autoSnapshotBeforeLaunch === 'boolean') {
      safePatch.autoSnapshotBeforeLaunch = patch.autoSnapshotBeforeLaunch
    }
    if (typeof patch.downloadConcurrency === 'number') safePatch.downloadConcurrency = patch.downloadConcurrency
    if (typeof patch.offline === 'boolean') safePatch.offline = patch.offline
    if (typeof patch.proxyUrl === 'string') safePatch.proxyUrl = patch.proxyUrl.trim()
    if (typeof patch.modrinthBase === 'string') safePatch.modrinthBase = patch.modrinthBase.trim()
    if (typeof patch.curseforgeBase === 'string') safePatch.curseforgeBase = patch.curseforgeBase.trim()
    if (patch.theme !== undefined) safePatch.theme = normalizeTheme(patch.theme)
    if (patch.colorMode === 'light' || patch.colorMode === 'dark') safePatch.colorMode = patch.colorMode
    configureNetwork(safePatch.proxyUrl ?? store.settings.proxyUrl)
    configureModrinthBase(safePatch.modrinthBase ?? store.settings.modrinthBase)
    configureCurseForgeBase(safePatch.curseforgeBase ?? store.settings.curseforgeBase)
    const settings = store.setSettings(safePatch)
    configureNetworkConcurrency(settings.downloadConcurrency)
    setOffline(settings.offline)
    notifyChange('settings')
    return settings
  })

  handle('account:update', async (name: string) => {
    if (typeof name !== 'string') throw new Error('请输入玩家名')
    const account = store.setAccountName(name)
    notifyChange('account')
    return account
  })

  handle('instances:create', async (input: CreateInstanceInput) => {
    const result = await startInstanceInstall({
      store,
      tasks,
      input,
      onChange: notifyChange
    })
    notifyChange('task')
    return result
  })

  handle('instances:update', async (id: string, patch: UpdateInstanceInput) => {
    if (typeof id !== 'string') throw new Error('无效的实例')
    const instance = store.updateInstance(id, (current) => {
      const name =
        typeof patch.name === 'string' && patch.name.trim()
          ? patch.name.trim().replace(/\s+/g, ' ').slice(0, 32)
          : current.name
      const memory =
        typeof patch.memoryMb === 'number'
          ? Math.min(32768, Math.max(1024, Math.round(patch.memoryMb / 256) * 256))
          : current.memoryMb
      const cleanArgs = (value: unknown): string[] | undefined =>
        Array.isArray(value)
          ? value
              .filter((arg): arg is string => typeof arg === 'string' && arg.trim().length > 0)
              .map((arg) => arg.trim())
              .slice(0, 64)
          : undefined
      const preset = ['balanced', 'g1gc', 'lowlatency', 'zgc'].includes(String(patch.memoryPreset))
        ? patch.memoryPreset
        : current.memoryPreset
      return {
        ...current,
        name,
        memoryMb: memory,
        icon: typeof patch.icon === 'string' ? patch.icon : current.icon,
        accent: typeof patch.accent === 'string' ? patch.accent : current.accent,
        jvmArgs: cleanArgs(patch.jvmArgs) ?? current.jvmArgs,
        gameArgs: cleanArgs(patch.gameArgs) ?? current.gameArgs,
        preLaunchCommand:
          typeof patch.preLaunchCommand === 'string'
            ? patch.preLaunchCommand.trim().slice(0, 2000)
            : current.preLaunchCommand,
        javaPath: typeof patch.javaPath === 'string' ? patch.javaPath.trim() : current.javaPath,
        memoryPreset: preset,
        versionIsolation:
          typeof patch.versionIsolation === 'boolean' ? patch.versionIsolation : current.versionIsolation !== false,
        disableJavaLaunchWrapper:
          typeof patch.disableJavaLaunchWrapper === 'boolean'
            ? patch.disableJavaLaunchWrapper
            : current.disableJavaLaunchWrapper === true,
        disableLwjglUnsafeAgent:
          typeof patch.disableLwjglUnsafeAgent === 'boolean'
            ? patch.disableLwjglUnsafeAgent
            : current.disableLwjglUnsafeAgent === true,
        highPerformanceGpu:
          typeof patch.highPerformanceGpu === 'boolean'
            ? patch.highPerformanceGpu
            : current.highPerformanceGpu === true,
        width: typeof patch.width === 'number' ? Math.min(7680, Math.max(320, Math.round(patch.width))) : current.width,
        height: typeof patch.height === 'number' ? Math.min(4320, Math.max(240, Math.round(patch.height))) : current.height
      }
    })
    notifyChange('instance-updated')
    return instance
  })

  handle('instances:detail', async (id: string) => {
    const instance = store.getInstance(id)
    if (!instance) throw new Error('找不到这个实例')
    return { ...instance, mods: listInstanceMods(store, instance) }
  })

  handle('loaders:availability', async (mcVersion: string) => {
    if (typeof mcVersion !== 'string' || !mcVersion.trim()) throw new Error('请先选择游戏版本')
    return getLoaderAvailability(mcVersion)
  })

  handle('instances:set-loader', async (id: string, loader: import('../shared/types').LoaderType) => {
    if (typeof id !== 'string') throw new Error('无效的实例')
    const instance = await setInstanceLoader(store, id, loader)
    notifyChange('instance-loader')
    return instance
  })

  handle('mods:download-file', async (request: import('../shared/types').StandaloneModDownloadRequest) => {
    if (!request || typeof request.projectId !== 'string' || !request.projectId.trim()) {
      throw new Error('缺少项目 ID')
    }
    return downloadStandaloneMod(store, tasks, request)
  })

  handle('loaders:install-standalone', async (request: import('../shared/types').StandaloneLoaderInstallRequest) => {
    if (!request || typeof request.mcVersion !== 'string' || !request.mcVersion.trim()) {
      throw new Error('请选择 Minecraft 版本')
    }
    return installStandaloneLoader(store, tasks, request)
  })

  handle('instances:delete', async (id: string, keepSnapshots = false) => {
    const instance = store.getInstance(id)
    if (!instance) throw new Error('找不到这个实例')
    if (isGameRunning(id)) throw new Error('请先结束正在运行的游戏')
    if (keepSnapshots) {
      try {
        await archiveSnapshots(store, instance, join(store.dataPath, 'snapshots-archive'))
      } catch (error) {
        throw new Error(`保留快照失败，实例未删除：${errorMessage(error)}`)
      }
    }
    deleteInstanceData(store, instance)
    store.removeInstance(id)
    notifyChange('instance-deleted')
  })

  handle('instances:launch', async (id: string) => {
    const instance = store.getInstance(id)
    if (!instance) throw new Error('找不到这个实例')
    if (isGameRunning(id)) throw new Error('这个实例已经在运行了')
    if (store.settings.autoSnapshotBeforeLaunch) {
      try {
        await createSnapshot(store, id, '启动前自动快照', 'auto')
      } catch (error) {
        throw new Error(`启动前自动快照失败，已取消启动：${errorMessage(error)}`)
      }
    }

    try {
      const state = await launchInstance({
        store,
        instance,
        callbacks: {
          onState: (launchState) => {
            broadcast('launch:state', launchState)
            if (launchState.status === 'exited' || launchState.status === 'error') {
              notifyChange('game-exited')
            }
          },
          onLog: (line) => broadcast('launch:log', line)
        }
      })
      if (store.settings.minimizeOnLaunch) {
        getMainWindow()?.minimize()
      }
      notifyChange('game-started')
      return state
    } catch (error) {
      broadcast('launch:state', {
        instanceId: id,
        status: 'error',
        message: errorMessage(error)
      })
      throw error
    }
  })

  handle('instances:stop', async (id: string) => {
    stopGame(id)
    notifyChange('game-stopped')
  })

  handle('instances:open-folder', async (id: string) => {
    const instance = store.getInstance(id)
    if (!instance) throw new Error('找不到这个实例')
    const gamePath = store.ensureInstanceFolders(instance)
    const error = await shell.openPath(gamePath)
    if (error) throw new Error(error)
  })

  handle('instances:open-logs', async (id: string) => {
    const instance = store.getInstance(id)
    if (!instance) throw new Error('找不到这个实例')
    const logsPath = join(store.ensureInstanceFolders(instance), 'logs')
    const error = await shell.openPath(logsPath)
    if (error) throw new Error(error)
  })

  handle('core:status', async () => rustCore.status())

  handle('plugins:list', async () => listPlugins(store, rustCore))
  handle('plugins:open-folder', async () => openPluginsFolder(store))

  handle('update:check', async () => checkForUpdates(rustCore))

  handle('app:open-external', async (url: string) => {
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      throw new Error('无效的下载链接')
    }
    const allowed =
      parsed.protocol === 'https:' &&
      (parsed.hostname === 'github.com' || parsed.hostname === 'api.github.com') &&
      (parsed.pathname.startsWith('/11ly322/UBL-launcher') ||
        parsed.pathname.startsWith('/11ly322/fangjie-launcher'))
    if (!allowed) throw new Error('只允许打开本项目的 GitHub 发布页面')
    await shell.openExternal(parsed.toString())
  })

  handle(
    'update:download',
    async (event, asset: CoreUpdateAsset) =>
      downloadUpdate(rustCore, asset, (progress) => {
        if (!event.sender.isDestroyed()) {
          event.sender.send('update:download-progress', progress)
        }
      }),
    true
  )

  handle('update:apply', async (installerPath: string) => applyUpdate(installerPath))

  handle('instances:export-mod-list', async (instanceId: string) => {
    const instance = store.getInstance(instanceId)
    if (!instance) throw new Error('找不到这个实例')
    const data = await rustCore.request<CoreModListExport>('export_mod_list', {
      instance: toRustInstance(store, instance)
    })
    const window = getMainWindow()
    const options = {
      title: '导出模组列表',
      defaultPath: instance.name + '-mods.json',
      filters: [{ name: 'JSON', extensions: ['json'] }]
    }
    const result = window
      ? await dialog.showSaveDialog(window, options)
      : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return null
    writeFileSync(result.filePath, JSON.stringify(data, null, 2), 'utf8')
    return result.filePath
  })

  handle('flight:export', async (instanceId: string) => {
    const instance = store.getInstance(instanceId)
    if (!instance) throw new Error('找不到这个实例')
    const source = join(store.ensureInstanceFolders(instance), 'logs', 'flight-recorder.csv')
    if (!existsSync(source)) throw new Error('还没有 flight-recorder.csv 可以导出')
    const window = getMainWindow()
    const options = {
      title: '导出 Flight Recorder CSV',
      defaultPath: 'flight-recorder.csv',
      filters: [{ name: 'CSV', extensions: ['csv'] }]
    }
    const result = window
      ? await dialog.showSaveDialog(window, options)
      : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return null
    copyFileSync(source, result.filePath)
    return result.filePath
  })

  handle('crash:diagnose', async (instanceId: string) => {
    const instance = store.getInstance(instanceId)
    if (!instance) throw new Error('找不到这个实例')
    return rustCore.request('diagnose', { instance: toRustInstance(store, instance) })
  })

  handle('crash:preview', async (instanceId: string) => {
    const instance = store.getInstance(instanceId)
    if (!instance) throw new Error('找不到这个实例')
    return rustCore.request('preview_repair', {
      instance: toRustInstance(store, instance),
      options: { disable_conflicts: true, source_id: 'modrinth' }
    })
  })

  handle('crash:apply', async (planId: string) => {
    if (typeof planId !== 'string' || !planId) throw new Error('无效的修复计划')
    const receipt = await rustCore.request('apply_repair', { plan_id: planId, confirmed: true })
    notifyChange('crash-repair')
    return receipt
  })

  handle('crash:rollback', async (repairId: string) => {
    if (typeof repairId !== 'string' || !repairId) throw new Error('无效的修复记录')
    const receipt = await rustCore.request('rollback_repair', { repair_id: repairId })
    notifyChange('crash-rollback')
    return receipt
  })

  handle('mods:set-enabled-batch', async (instanceId: string, fileNames: string[], enabled: boolean) => {
    const instance = store.getInstance(instanceId)
    if (!instance) throw new Error('找不到这个实例')
    const files = Array.isArray(fileNames) ? fileNames.filter((file): file is string => typeof file === 'string') : []
    if (!files.length) return listInstanceMods(store, instance)
    await rustCore.request('set_mods_enabled', {
      instance: toRustInstance(store, instance),
      changes: files.map((file_name) => ({ file_name, enabled: Boolean(enabled) }))
    })
    notifyChange('mods')
    return listInstanceMods(store, instance)
  })

  handle('instances:copy', async (instanceId: string, name: string) => {
    const source = store.getInstance(instanceId)
    if (!source) throw new Error('找不到这个实例')
    if (runningInstanceIds().includes(instanceId)) throw new Error('请先结束正在运行的游戏')
    if (tasks.list().some((task) => task.status === 'queued' || task.status === 'running')) {
      throw new Error('请等待安装或下载任务完成，再复制实例')
    }
    const newName = typeof name === 'string' && name.trim() ? name.trim().slice(0, 32) : source.name + ' 副本'
    const newId = store.createInstanceId()
    const copied = await rustCore.request<{ name: string }>('copy_instance', {
      source: toRustInstance(store, source),
      instances_root: store.instancesPath,
      new_id: newId,
      new_name: newName
    })
    const record = {
      ...source,
      id: newId,
      name: copied.name || newName,
      createdAt: Date.now(),
      lastPlayedAt: undefined,
      totalPlayTimeMs: 0,
      mods: []
    }
    store.addInstance(record)
    store.ensureInstanceFolders(record)
    const installed = listInstanceMods(store, record)
    if (installed.length) store.updateInstance(newId, (current) => ({ ...current, mods: installed }))
    notifyChange('instance-copied')
    return { ...record, mods: installed }
  })

  handle('instances:install-optifine', async (instanceId: string) => {
    const instance = store.getInstance(instanceId)
    if (!instance) throw new Error('找不到这个实例')
    if (runningInstanceIds().includes(instanceId)) throw new Error('请先结束正在运行的游戏')
    const window = getMainWindow()
    const options = {
      title: '选择官方 OptiFine 安装器',
      filters: [{ name: 'OptiFine 安装器', extensions: ['jar'] }],
      properties: ['openFile' as const]
    }
    const picked = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options)
    if (picked.canceled || !picked.filePaths[0]) return null
    const result = await installOptiFine({
      store,
      instance,
      installerPath: picked.filePaths[0]
    })
    notifyChange('instance-updated')
    return result
  })

  handle('modpacks:pick', async () => {
    const window = getMainWindow()
    const options: OpenDialogOptions = {
      title: '选择整合包',
      filters: [{ name: 'Minecraft 整合包', extensions: ['mrpack', 'zip'] }],
      properties: ['openFile']
    }
    const picked = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options)
    if (picked.canceled || !picked.filePaths[0]) return null
    const archivePath = picked.filePaths[0]
    const info = await inspectModpackArchive(archivePath)
    const importId = randomUUID()
    const now = Date.now()
    for (const [id, pending] of pendingModpacks) {
      if (pending.expiresAt <= now) pendingModpacks.delete(id)
    }
    pendingModpacks.set(importId, {
      path: archivePath,
      expiresAt: now + 30 * 60 * 1000,
      info
    })
    return { importId, archiveName: basename(archivePath), info }
  })

  handle('modpacks:import-picked', async (request: ModpackImportRequest) => {
    if (!request || typeof request.importId !== 'string' || !request.importId) {
      throw new Error('缺少整合包导入会话')
    }
    const pending = pendingModpacks.get(request.importId)
    if (!pending || pending.expiresAt <= Date.now()) {
      if (pending) pendingModpacks.delete(request.importId)
      throw new Error('整合包导入会话已过期，请重新选择文件')
    }
    if (!existsSync(pending.path)) {
      throw new Error('整合包文件已不存在，请重新选择')
    }
    const info = await inspectModpackArchive(pending.path)
    pending.info = info
    if (
      info.format === 'zip' &&
      !(typeof request.instanceId === 'string' && request.instanceId)
    ) {
      throw new Error('普通 ZIP 没有版本清单，请选择已有实例导入')
    }
    if (info.format !== 'zip' && !info.mcVersion) {
      throw new Error('整合包缺少 Minecraft 版本信息，无法导入')
    }
    let target: Instance | undefined
    let createdInstance = false

    if (typeof request.instanceId === 'string' && request.instanceId) {
      target = store.getInstance(request.instanceId)
      if (!target) throw new Error('找不到目标实例')
      if (isGameRunning(target.id)) {
        throw new Error('请先结束正在运行的游戏，再导入整合包')
      }
      if (
        tasks
          .list()
          .some(
            (task) =>
              task.instanceId === target?.id &&
              (task.status === 'running' || task.status === 'queued')
          )
      ) {
        throw new Error('这个实例还有安装任务在进行，请等待完成后再导入')
      }
    } else {
      if (pending.createdInstanceId) {
        target = store.getInstance(pending.createdInstanceId)
        createdInstance = Boolean(target)
      }
      if (!target) {
        if (tasks.isRunning('instance')) {
          throw new Error('已有实例正在安装，请等待完成后再导入')
        }
        const requestedName =
          typeof request.newInstanceName === 'string' ? request.newInstanceName : ''
        const name =
          (requestedName.trim() || info.name).replace(/\s+/g, ' ').slice(0, 32) ||
          '整合包实例'
        const started = await startInstanceInstall({
          store,
          tasks,
          input: {
            name,
            mcVersion: info.mcVersion,
            loader: info.loader,
            memoryMb: store.settings.memoryMb
          },
          onChange: notifyChange
        })
        await tasks.waitFor(started.taskId)
        target = store.getInstance(started.instance.id)
        if (!target) throw new Error('实例安装完成，但没有找到对应的实例记录')
        pending.createdInstanceId = target.id
        createdInstance = true
      }
    }

    const report = await importModpackArchive({
      store,
      instance: target,
      archivePath: pending.path
    })
    pendingModpacks.delete(request.importId)
    notifyChange('modpack-imported')
    return {
      instanceId: target.id,
      instanceName: target.name,
      createdInstance,
      report
    }
  })

  handle('instances:import-modpack', async (instanceId: string) => {
    const instance = store.getInstance(instanceId)
    if (!instance) throw new Error('找不到这个实例')
    if (isGameRunning(instanceId)) {
      throw new Error('请先结束正在运行的游戏，再导入整合包')
    }
    if (
      tasks
        .list()
        .some(
          (task) =>
            task.instanceId === instanceId &&
            (task.status === 'running' || task.status === 'queued')
        )
    ) {
      throw new Error('这个实例还有安装任务在进行，请等待完成后再导入')
    }
    const window = getMainWindow()
    const options = {
      title: '选择整合包',
      filters: [{ name: 'Minecraft 整合包', extensions: ['mrpack', 'zip'] }],
      properties: ['openFile' as const]
    }
    const picked = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options)
    if (picked.canceled || !picked.filePaths[0]) return null
    const archivePath = picked.filePaths[0]
    const report = await importModpackArchive({ store, instance, archivePath })
    notifyChange('modpack-imported')
    return { path: archivePath, report }
  })

  handle('instances:save-template', async (instanceId: string) => {
    const instance = store.getInstance(instanceId)
    if (!instance) throw new Error('找不到这个实例')
    const templateId = 'tpl-' + Date.now().toString(36)
    const template = await rustCore.request('save_template', {
      instance: toRustInstance(store, instance),
      templates_root: join(store.dataPath, 'templates'),
      template_id: templateId
    })
    notifyChange('template-saved')
    return template
  })

  handle('flight:series', async (instanceId: string) => {
    const instance = store.getInstance(instanceId)
    if (!instance) throw new Error('找不到这个实例')
    const logs = join(store.ensureInstanceFolders(instance), 'logs')
    return rustCore.request('flight_series', {
      csv_path: join(logs, 'flight-recorder.csv')
    })
  })

  handle('app:open-data', async () => {
    const error = await shell.openPath(store.dataPath)
    if (error) throw new Error(error)
  })

  handle('app:choose-data-folder', async () => {
    const window = getMainWindow()
    const options: OpenDialogOptions = {
      title: '选择新的游戏数据目录',
      buttonLabel: '使用这个文件夹',
      properties: ['openDirectory', 'createDirectory']
    }
    const result = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options)
    if (result.canceled || !result.filePaths[0]) return null
    return result.filePaths[0]
  })

  handle('app:change-data-location', async (targetPath: string) => {
    if (runningInstanceIds().length > 0) {
      throw new Error('请先结束正在运行的游戏，再更改数据目录')
    }
    if (tasks.list().some((task) => task.status === 'queued' || task.status === 'running')) {
      throw new Error('请等待安装或下载任务完成，再更改数据目录')
    }
    const result = await migrateDataLocation(store, targetPath)
    return result
  })

  handle('app:relaunch', async () => {
    setTimeout(() => {
      app.relaunch()
      app.exit(0)
    }, 300)
  })

  handle('mods:list', async (instanceId: string) => {
    const instance = store.getInstance(instanceId)
    if (!instance) throw new Error('找不到这个实例')
    return listInstanceMods(store, instance)
  })

  handle('mods:set-enabled', async (instanceId: string, fileName: string, enabled: boolean) => {
    const instance = store.getInstance(instanceId)
    if (!instance) throw new Error('找不到这个实例')
    const result = setModEnabled(store, instance, fileName, Boolean(enabled))
    notifyChange('mods')
    return result
  })

  handle('mods:remove', async (instanceId: string, fileName: string) => {
    const instance = store.getInstance(instanceId)
    if (!instance) throw new Error('找不到这个实例')
    const result = removeMod(store, instance, fileName)
    notifyChange('mods')
    return result
  })

  handle('mods:check-updates', async (instanceId: string) => {
    return checkModUpdates(store, instanceId)
  })

  handle('mods:update', async (instanceId: string, projectId: string) => {
    const result = await updateInstalledMod(store, tasks, instanceId, projectId, notifyChange)
    notifyChange('task')
    return result
  })

  handle(
    'mods:update-preference',
    async (
      instanceId: string,
      projectId: string,
      action: 'skip' | 'pin' | 'unpin' | 'unskip',
      versionId?: string
    ) => {
      const result = await setModUpdatePreference(
        store,
        instanceId,
        projectId,
        action,
        versionId
      )
      notifyChange('mods')
      return result
    }
  )

  handle('mods:backups', async (instanceId: string) => {
    return listModBackups(store, instanceId)
  })

  handle('mods:rollback', async (instanceId: string, backupId: string) => {
    const result = await rollbackModUpdate(store, instanceId, backupId)
    notifyChange('mods')
    notifyChange('task')
    return result
  })

  handle('snapshots:list', async (instanceId: string) => {
    return listSnapshots(store, instanceId)
  })

  handle('snapshots:create', async (instanceId: string, note?: string) => {
    const snapshot = await createSnapshot(store, instanceId, typeof note === 'string' ? note : '')
    notifyChange('snapshots')
    return snapshot
  })

  handle('snapshots:preview', async (instanceId: string, snapshotId: string) => {
    return previewSnapshot(store, instanceId, snapshotId)
  })

  handle('snapshots:restore', async (instanceId: string, snapshotId: string) => {
    const result = await restoreSnapshot(store, instanceId, snapshotId)
    notifyChange('snapshots')
    notifyChange('instance-updated')
    return result
  })

  handle('snapshots:delete', async (instanceId: string, snapshotId: string) => {
    await deleteSnapshot(store, instanceId, snapshotId)
    notifyChange('snapshots')
  })

  handle(
    'mods:search',
    async (query: string, options: ModSearchOptions = {}) => {
      const instance = options.instanceId ? store.getInstance(options.instanceId) : undefined
      const normalizedQuery = translateSearchQuery(typeof query === 'string' ? query : '')
      if (options.source === 'curseforge') {
        return searchCurseForge({
          query: normalizedQuery,
          instance,
          category: options.category,
          offset: options.offset,
          limit: options.limit,
          sort: options.sort,
          projectType: options.projectType,
          filters: options.filters
        })
      }
      return searchMods({
        query: normalizedQuery,
        instance,
        category: options.category,
        offset: options.offset,
        limit: options.limit,
        sort: options.sort,
        projectType: options.projectType,
        filters: options.filters
      })
    }
  )

  handle('mods:project', async (idOrSlug: string, instanceId?: string, projectType?: 'mod' | 'resourcepack' | 'shader') => {
    const instance = instanceId ? store.getInstance(instanceId) : undefined
    const effective =
      projectType && projectType !== 'mod' && instance
        ? { ...instance, loader: 'vanilla' as const }
        : instance
    if (idOrSlug.startsWith('cf-')) return getCurseForgeProject(idOrSlug, effective)
    return getModProject(idOrSlug, effective, projectType)
  })

  handle('mods:install', async (instanceId: string, projectId: string, versionId?: string, source?: 'modrinth' | 'curseforge', force?: boolean) => {
    const useCurseForge = source === 'curseforge' || projectId.startsWith('cf-')
    const result = useCurseForge
      ? await startCurseForgeInstall({
          store,
          tasks,
          instanceId,
          projectId,
          versionId,
          force,
          onChange: notifyChange
        })
      : await startModInstall({
          store,
          tasks,
          instanceId,
          projectId,
          versionId,
          force,
          onChange: notifyChange
        })
    notifyChange('task')
    return result
  })

  handle(
    'assets:install',
    async (
      instanceId: string,
      projectId: string,
      projectType: 'mod' | 'resourcepack' | 'shader',
      source: 'modrinth' | 'curseforge',
      versionId?: string
    ) => {
      const result = await installAsset({
        store,
        instanceId,
        projectId,
        projectType,
        source,
        versionId
      })
      notifyChange('assets')
      return result
    }
  )

  handle('tasks:cancel', async (taskId: string) => {
    tasks.cancel(taskId)
  })

  handle('tasks:clear', async () => {
    tasks.clearFinished()
  })

  handle('window:state', async () => {
    return getMainWindow()?.isMaximized() || false
  })
}

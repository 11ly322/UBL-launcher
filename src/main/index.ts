import { app, BrowserWindow, dialog, Menu, shell } from 'electron'
import { appendFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { LauncherStore } from './store'
import { TaskManager } from './tasks'
import { registerIpcHandlers } from './ipc'
import { RustCoreClient } from './rustCore'
import { installFetchGuard, setOffline } from './networkPolicy'
import { configureNetwork } from './downloadAgent'
import { configureNetworkConcurrency } from './networkQueue'
import { configureModrinthBase } from './modrinth'
import { configureCurseForgeBase } from './curseforge'
import { configureMetadataCache } from './metadataCache'
import { multiplayerManager } from './multiplayer'
import { configureAppHome } from './home'
import { installDownloadConcurrencyLimit } from './xmclPatch'

let mainWindow: BrowserWindow | null = null
let store: LauncherStore
let tasks: TaskManager
let rustCore: RustCoreClient

let logPath: string | null = null
let appHomePath = ''
let quitStarted = false

function getLogPath(): string {
  if (!logPath) {
    const home =
      appHomePath ||
      (process.env.FJ_HOME
        ? process.env.FJ_HOME
        : (() => {
            try {
              return app.getPath('userData')
            } catch {
              return process.cwd()
            }
          })())
    logPath = join(home, 'logs', 'launcher-main.log')
  }
  return logPath
}

function log(message: string, error?: unknown): void {
  try {
    const target = getLogPath()
    mkdirSync(dirname(target), { recursive: true })
    const suffix = error
      ? `\n${error instanceof Error ? error.stack || error.message : String(error)}`
      : ''
    appendFileSync(target, `[${new Date().toISOString()}] ${message}${suffix}\n`, 'utf8')
  } catch {
    /* logging must never crash the launcher */
  }
}

app.setName('unflod bindery launcher')
// Installed builds keep config, logs, Chromium cache, temp files and (by
// default) game data under <install-dir>/data. Existing installs migrate their
// launcher home without touching game files.
const home = configureAppHome()
appHomePath = home.homePath

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  log('single instance lock not acquired; quitting')
  app.quit()
}

function createWindow(): void {
  log('creating main window')
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    show: false,
    frame: false,
    backgroundColor: '#0b0e0b',
    title: 'unflod bindery launcher',
    icon: join(__dirname, '../../resources/icon.png'),
    titleBarStyle: 'hidden',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  })

  mainWindow.on('ready-to-show', () => {
    log('main window ready-to-show')
    mainWindow?.show()
  })

  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('window:state', true)
  })
  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('window:state', false)
  })
  mainWindow.on('closed', () => {
    log('main window closed event')
    mainWindow = null
  })
  mainWindow.on('unresponsive', () => {
    log('main window unresponsive')
  })
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    log('renderer process gone', details)
  })
  mainWindow.webContents.on('unresponsive', () => {
    log('renderer unresponsive')
  })
  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    log(`did-fail-load ${errorCode} ${errorDescription} ${validatedURL}`)
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      void shell.openExternal(url)
    }
    return { action: 'deny' }
  })
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const devUrl = process.env.ELECTRON_RENDERER_URL
    if (devUrl && url.startsWith(devUrl)) return
    event.preventDefault()
    if (url.startsWith('https://') || url.startsWith('http://')) {
      void shell.openExternal(url)
    }
  })

  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (devUrl) {
    void mainWindow.loadURL(devUrl)
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

function getMainWindow(): BrowserWindow | null {
  return mainWindow
}

app.whenReady().then(() => {
  log('app ready')
  try {
    // 保留旧 AppUserModelID：任务栏固定项与通知身份依赖它，不能随显示名修改。
    app.setAppUserModelId('com.fangjie.launcher')
    Menu.setApplicationMenu(null)
    installDownloadConcurrencyLimit(48)

    store = new LauncherStore()
    multiplayerManager.configure(store.homePath)
    configureNetworkConcurrency(store.settings.downloadConcurrency)
    installFetchGuard()
    setOffline(store.settings.offline)
    try {
      configureNetwork(store.settings.proxyUrl)
    } catch {
      configureNetwork('')
    }
    configureModrinthBase(store.settings.modrinthBase)
    configureCurseForgeBase(store.settings.curseforgeBase)
    configureMetadataCache(store.dataPath)
    tasks = new TaskManager()
    rustCore = new RustCoreClient()
    registerIpcHandlers({ store, tasks, rustCore, getMainWindow })
    createWindow()

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  } catch (error) {
    log('startup failed', error)
    dialog.showErrorBox(
      'UBL 无法启动',
      `启动器初始化失败。请查看日志：\n${getLogPath()}\n\n${error instanceof Error ? error.message : String(error)}`
    )
    app.quit()
  }
})

app.on('second-instance', () => {
  log('second instance requested focus')
  if (!mainWindow) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.focus()
})

app.on('window-all-closed', () => {
  log('window-all-closed event')
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', (event) => {
  log('before-quit event')
  if (!quitStarted && multiplayerManager.getState().active) {
    event.preventDefault()
    quitStarted = true
    void multiplayerManager
      .stop()
      .catch(() => undefined)
      .finally(() => {
        rustCore?.stop()
        store?.save()
        app.quit()
      })
    return
  }
  multiplayerManager.dispose()
  rustCore?.stop()
  store?.save()
})

app.on('child-process-gone', (_event, details) => {
  log(`child process gone ${details.type} ${details.reason} exitCode=${details.exitCode}`)
})

process.on('uncaughtException', (error) => {
  log('uncaught exception', error)
  console.error('[UBL] uncaught exception', error)
})

process.on('unhandledRejection', (error) => {
  log('unhandled rejection', error)
  console.error('[UBL] unhandled rejection', error)
})

process.on('exit', (code) => {
  log(`process exit code=${code}`)
})

import { app } from 'electron'
import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

export interface AppHome {
  homePath: string
  portable: boolean
  legacyHomePath: string | null
}

function setElectronPath(name: Parameters<typeof app.setPath>[0], value: string): void {
  try {
    mkdirSync(value, { recursive: true })
    app.setPath(name, value)
  } catch {
    /* an optional Electron path is not critical for launcher startup */
  }
}

function copyLegacyItem(source: string, target: string): void {
  if (!existsSync(source)) return
  mkdirSync(dirname(target), { recursive: true })
  cpSync(source, target, { recursive: true, force: true })
}

/**
 * Copy the small launcher-home items that are not Chromium cache data. Game
 * files stay at their configured data path; a custom data-location.json is
 * copied verbatim so existing instances and worlds never disappear.
 */
function migrateLegacyHome(legacyHomePath: string, homePath: string): void {
  const legacyConfig = join(legacyHomePath, 'config.json')
  if (!existsSync(legacyConfig) || existsSync(join(homePath, 'config.json'))) return

  copyLegacyItem(legacyConfig, join(homePath, 'config.json'))
  const legacyPointer = join(legacyHomePath, 'data-location.json')
  if (existsSync(legacyPointer)) {
    copyLegacyItem(legacyPointer, join(homePath, 'data-location.json'))
  } else if (existsSync(join(legacyHomePath, 'game'))) {
    // Preserve legacy game data instead of silently switching to a new empty
    // game directory. The user can move it into the launcher folder later.
    writeFileSync(
      join(homePath, 'data-location.json'),
      JSON.stringify({ schemaVersion: 1, dataPath: join(legacyHomePath, 'game') }, null, 2),
      'utf8'
    )
  }

  copyLegacyItem(join(legacyHomePath, 'skins'), join(homePath, 'skins'))
  const legacyLog = join(legacyHomePath, 'launcher-main.log')
  if (existsSync(legacyLog)) {
    copyLegacyItem(legacyLog, join(homePath, 'logs', 'legacy-launcher-main.log'))
  }
}

/**
 * Installed builds keep every mutable launcher file in <install-dir>/data
 * instead of mixing config/logs/cache into AppData. Existing installs are
 * migrated without touching their game-data directory. Development runs can
 * opt in with FJ_PORTABLE=1; dev mode otherwise keeps using AppData.
 */
export function configureAppHome(): AppHome {
  const explicitUserData = process.argv.some(
    (argument) => argument === '--user-data-dir' || argument.startsWith('--user-data-dir=')
  )
  if (explicitUserData || process.env.FJ_HOME) {
    return {
      homePath: process.env.FJ_HOME ? resolve(process.env.FJ_HOME) : app.getPath('userData'),
      portable: false,
      legacyHomePath: null
    }
  }

  const legacyHomePath = join(app.getPath('appData'), 'fangjie-launcher')
  const portable = process.env.FJ_PORTABLE === '1' || (app.isPackaged && process.env.FJ_PORTABLE !== '0')
  if (!portable) {
    // Preserve the historical user-data location for dev builds.
    try {
      app.setPath('userData', legacyHomePath)
      mkdirSync(legacyHomePath, { recursive: true })
    } catch {
      /* fall back to Electron's default user-data directory */
    }
    return { homePath: legacyHomePath, portable: false, legacyHomePath: null }
  }

  const portableRoot = process.env.FJ_PORTABLE_ROOT
    ? resolve(process.env.FJ_PORTABLE_ROOT)
    : dirname(process.execPath)
  const homePath = join(portableRoot, 'data')
  try {
    mkdirSync(homePath, { recursive: true })
    migrateLegacyHome(legacyHomePath, homePath)

    setElectronPath('userData', homePath)
    setElectronPath('logs', join(homePath, 'logs'))
    setElectronPath('crashDumps', join(homePath, 'crash-dumps'))

    const tempPath = join(homePath, 'temp')
    mkdirSync(tempPath, { recursive: true })
    setElectronPath('temp', tempPath)
    process.env.TEMP = tempPath
    process.env.TMP = tempPath
    process.env.TMPDIR = tempPath
    return { homePath, portable: true, legacyHomePath }
  } catch {
    // A read-only installation should still start using the normal Electron
    // user-data path rather than failing before the window is created.
    try {
      app.setPath('userData', legacyHomePath)
    } catch {
      /* keep Electron's default */
    }
    return { homePath: app.getPath('userData'), portable: false, legacyHomePath }
  }
}

import { afterEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const electronState = vi.hoisted(() => ({
  appData: '',
  paths: new Map<string, string>()
}))

vi.mock('electron', () => ({
  app: {
    isPackaged: true,
    getPath: (name: string) => {
      if (name === 'appData') return electronState.appData
      return electronState.paths.get(name) || join(tmpdir(), 'ubl-home-test-default')
    },
    setPath: (name: string, value: string) => {
      electronState.paths.set(name, value)
    }
  }
}))

import { configureAppHome } from './home'

const roots: string[] = []
const previous = {
  home: process.env.FJ_HOME,
  portable: process.env.FJ_PORTABLE,
  portableRoot: process.env.FJ_PORTABLE_ROOT,
  temp: process.env.TEMP,
  tmp: process.env.TMP,
  tmpdir: process.env.TMPDIR
}

afterEach(() => {
  delete process.env.FJ_PORTABLE
  delete process.env.FJ_PORTABLE_ROOT
  if (previous.home === undefined) delete process.env.FJ_HOME
  else process.env.FJ_HOME = previous.home
  if (previous.portable === undefined) delete process.env.FJ_PORTABLE
  else process.env.FJ_PORTABLE = previous.portable
  if (previous.portableRoot === undefined) delete process.env.FJ_PORTABLE_ROOT
  else process.env.FJ_PORTABLE_ROOT = previous.portableRoot
  process.env.TEMP = previous.temp
  process.env.TMP = previous.tmp
  process.env.TMPDIR = previous.tmpdir
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('portable app home', () => {
  it('keeps config, logs and temp under <install>/data and migrates legacy home', () => {
    const root = mkdtempSync(join(tmpdir(), 'ubl-home-test-'))
    roots.push(root)
    const appData = join(root, 'appdata')
    const legacy = join(appData, 'fangjie-launcher')
    const installRoot = join(root, 'install')
    mkdirSync(legacy, { recursive: true })
    mkdirSync(installRoot, { recursive: true })
    mkdirSync(join(legacy, 'skins'), { recursive: true })
    writeFileSync(join(legacy, 'config.json'), '{"legacy":true}', 'utf8')
    writeFileSync(
      join(legacy, 'data-location.json'),
      JSON.stringify({ schemaVersion: 1, dataPath: join(root, 'old-game') }),
      'utf8'
    )
    writeFileSync(join(legacy, 'skins', 'skin.png'), 'png', 'utf8')

    electronState.appData = appData
    electronState.paths.clear()
    delete process.env.FJ_HOME
    process.env.FJ_PORTABLE = '1'
    process.env.FJ_PORTABLE_ROOT = installRoot

    const home = configureAppHome()
    expect(home.portable).toBe(true)
    expect(home.homePath).toBe(join(installRoot, 'data'))
    expect(readFileSync(join(home.homePath, 'config.json'), 'utf8')).toBe('{"legacy":true}')
    expect(
      (JSON.parse(readFileSync(join(home.homePath, 'data-location.json'), 'utf8')) as {
        dataPath: string
      }).dataPath
    ).toBe(join(root, 'old-game'))
    expect(existsSync(join(home.homePath, 'skins', 'skin.png'))).toBe(true)

    expect(electronState.paths.get('userData')).toBe(home.homePath)
    expect(electronState.paths.get('logs')).toBe(join(home.homePath, 'logs'))
    expect(electronState.paths.get('temp')).toBe(join(home.homePath, 'temp'))
    expect(process.env.TEMP).toBe(join(home.homePath, 'temp'))
  })
})

import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { get as httpGet, type IncomingMessage } from 'node:http'
import { join } from 'node:path'
import * as tar from 'tar'
import { downloadToFile } from './downloadSource'
import { USER_AGENT } from './version'

export const TERRACOTTA_VERSION = '0.4.2'

const PACKAGE_FILE = `terracotta-${TERRACOTTA_VERSION}-windows-x86_64-pkg.tar.gz`
const EXECUTABLE_FILE = `terracotta-${TERRACOTTA_VERSION}-windows-x86_64.exe`
const PACKAGE_SHA256 = '07ebe139e3ca5f74576e58b1a96efe59abdfbe148d3f1a49bfdca8b6f70745f0'
const PACKAGE_BYTES = 8_135_914
const SOURCES = [
  `https://gitee.com/burningtnt/Terracotta/releases/download/v${TERRACOTTA_VERSION}/${PACKAGE_FILE}`,
  `https://alist.8mi.tech/d/mirror/HMCL-Terracotta/Auto/v${TERRACOTTA_VERSION}/${PACKAGE_FILE}`,
  `https://github.com/burningtnt/Terracotta/releases/download/v${TERRACOTTA_VERSION}/${PACKAGE_FILE}`,
  `https://ghfast.top/https://github.com/burningtnt/Terracotta/releases/download/v${TERRACOTTA_VERSION}/${PACKAGE_FILE}`,
  `https://cdn.crashmc.com/https://github.com/burningtnt/Terracotta/releases/download/v${TERRACOTTA_VERSION}/${PACKAGE_FILE}`
]

export interface TerracottaInstall {
  executable: string
  directory: string
  version: string
}

export interface TerracottaWireState {
  state: string
  index: number
  room?: string
  url?: string
  difficulty?: string
  type?: number
  profiles?: Array<{
    machine_id?: string
    name?: string
    vendor?: string
    kind?: string
  }>
}

export interface TerracottaMeta {
  version: string
  easytier_version?: string
}

const installs = new Map<string, Promise<TerracottaInstall>>()

function terracottaDirectory(homePath: string): string {
  return join(homePath, 'tools', 'terracotta', TERRACOTTA_VERSION)
}

export function terracottaExecutable(homePath: string): string {
  return join(terracottaDirectory(homePath), EXECUTABLE_FILE)
}

async function installTerracotta(
  homePath: string,
  onProgress?: (progress: number) => void,
  signal?: AbortSignal
): Promise<TerracottaInstall> {
  const directory = terracottaDirectory(homePath)
  const executable = join(directory, EXECUTABLE_FILE)
  const runtimeDll = join(directory, 'VCRUNTIME140.DLL')
  if (existsSync(executable) && existsSync(runtimeDll)) {
    return { executable, directory, version: TERRACOTTA_VERSION }
  }

  mkdirSync(directory, { recursive: true })
  const downloadDirectory = join(homePath, 'tools', 'terracotta', 'downloads')
  mkdirSync(downloadDirectory, { recursive: true })
  const archive = join(downloadDirectory, PACKAGE_FILE)
  rmSync(archive, { force: true })

  let lastError: unknown
  for (const source of SOURCES) {
    try {
      await downloadToFile({
        url: source,
        destination: archive,
        expectedSha256: PACKAGE_SHA256,
        expectedSize: PACKAGE_BYTES,
        signal,
        headers: { 'User-Agent': USER_AGENT },
        onProgress: (received, total) => {
          if (total > 0) onProgress?.(Math.min(100, (received / total) * 100))
        }
      })
      lastError = undefined
      break
    } catch (error) {
      lastError = error
      if (signal?.aborted) throw error
    }
  }
  if (lastError) throw lastError

  try {
    await tar.x({
      file: archive,
      cwd: directory,
      strict: true,
      preservePaths: false
    })
    if (!existsSync(executable) || !existsSync(runtimeDll)) {
      throw new Error('陶瓦组件解压后缺少可执行文件')
    }
    onProgress?.(100)
    return { executable, directory, version: TERRACOTTA_VERSION }
  } finally {
    rmSync(archive, { force: true })
  }
}

export function ensureTerracotta(
  homePath: string,
  options: { onProgress?: (progress: number) => void; signal?: AbortSignal } = {}
): Promise<TerracottaInstall> {
  const existing = installs.get(homePath)
  if (existing) return existing
  const promise = installTerracotta(homePath, options.onProgress, options.signal).catch((error) => {
    installs.delete(homePath)
    throw error
  })
  installs.set(homePath, promise)
  return promise
}

function collectResponse(response: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    response.setEncoding('utf8')
    let body = ''
    response.on('data', (chunk) => {
      body += String(chunk)
    })
    response.on('end', () => resolve(body))
    response.on('error', reject)
  })
}

async function terracottaRequest(
  port: number,
  path: string,
  timeoutMs = 2500
): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const request = httpGet(
      { host: '127.0.0.1', port, path, headers: { Accept: 'application/json' }, timeout: timeoutMs },
      (response) => {
        void collectResponse(response)
          .then((text) => resolve({ status: response.statusCode || 0, text }))
          .catch(reject)
      }
    )
    request.on('timeout', () => request.destroy(new Error('陶瓦组件响应超时')))
    request.on('error', reject)
  })
}

async function terracottaJson<T>(port: number, path: string, timeoutMs = 2500): Promise<T> {
  const response = await terracottaRequest(port, path, timeoutMs)
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`陶瓦组件返回 HTTP ${response.status}`)
  }
  return JSON.parse(response.text) as T
}

export async function terracottaMeta(port: number): Promise<TerracottaMeta> {
  return terracottaJson<TerracottaMeta>(port, '/meta')
}

export async function terracottaState(port: number): Promise<TerracottaWireState> {
  return terracottaJson<TerracottaWireState>(port, '/state')
}

function playerQuery(playerName: string, extra: Record<string, string> = {}): string {
  const search = new URLSearchParams()
  search.set('player', playerName)
  for (const [key, value] of Object.entries(extra)) search.set(key, value)
  return search.toString()
}

export async function terracottaHost(port: number, playerName: string): Promise<void> {
  const response = await terracottaRequest(port, `/state/scanning?${playerQuery(playerName)}`)
  if (response.status !== 200) throw new Error('陶瓦组件拒绝了开房请求')
}

export async function terracottaGuest(
  port: number,
  roomCode: string,
  playerName: string
): Promise<void> {
  const response = await terracottaRequest(
    port,
    `/state/guesting?${playerQuery(playerName, { room: roomCode })}`
  )
  if (response.status !== 200) throw new Error('房间码无效或陶瓦组件当前不在待机状态')
}

export async function terracottaReset(port: number): Promise<void> {
  const response = await terracottaRequest(port, '/state/ide')
  if (response.status !== 200) throw new Error('无法重置陶瓦组件状态')
}

export async function terracottaShutdown(port: number): Promise<void> {
  try {
    await terracottaRequest(port, '/panic?peaceful=true', 1500)
  } catch {
    /* the process may exit before it can finish the response */
  }
}

export async function terracottaLog(port: number): Promise<string> {
  const response = await terracottaRequest(port, '/log?fetch=true')
  return response.status >= 200 && response.status < 300 ? response.text : ''
}

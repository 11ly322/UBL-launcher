import { app, BrowserWindow } from 'electron'
import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type {
  MultiplayerDiagnostics,
  MultiplayerState,
  StartGuestInput,
  StartHostInput
} from '../shared/types'
import {
  ensureTerracotta,
  terracottaGuest,
  terracottaHost,
  terracottaShutdown,
  terracottaState,
  TERRACOTTA_VERSION,
  type TerracottaWireState
} from './terracotta'

const ROOM_CODE_PATTERN = /^U\/([A-HJ-NP-Z0-9]{4})-([A-HJ-NP-Z0-9]{4})-([A-HJ-NP-Z0-9]{4})-([A-HJ-NP-Z0-9]{4})$/
const PORT_WAIT_MS = 20_000
const POLL_INTERVAL_MS = 500
const POLL_FAILURES_BEFORE_ERROR = 5

const IDLE_STATE: MultiplayerState = {
  active: false,
  phase: 'idle',
  players: 0
}

function emit(state: MultiplayerState): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send('multiplayer:state', state)
  }
}

function normalizeRoomCode(value: string): string {
  return value.trim().toUpperCase()
}

function validatePlayerName(value: string): string {
  const name = value.trim()
  if (!name || name.length > 16 || /[\u0000-\u001f]/.test(name)) {
    throw new Error('玩家名需要是 1–16 个字符')
  }
  return name
}

function validateRoomCode(value: string): string {
  const code = normalizeRoomCode(value)
  if (!ROOM_CODE_PATTERN.test(code)) {
    throw new Error('房间码格式应为 U/XXXX-XXXX-XXXX-XXXX')
  }
  return code
}

function exceptionMessage(type?: number): string {
  switch (type) {
    case 0:
      return '无法连接房主：房间已关闭或网络不稳定'
    case 1:
      return '与房主的连接中断'
    case 2:
      return '加入方网络组件崩溃'
    case 3:
      return '房主网络组件崩溃'
    case 4:
      return '房主端 Minecraft 服务器已关闭'
    case 5:
      return '陶瓦组件协议错误'
    default:
      return '陶瓦联机连接异常'
  }
}

type Role = 'host' | 'guest'

class MultiplayerManager {
  private homePath = ''
  private bootstrap: ChildProcess | null = null
  private port: number | null = null
  private portFile: string | null = null
  private pollTimer: NodeJS.Timeout | null = null
  private generation = 0
  private pollFailures = 0
  private lastIndex = -1
  private startAbort: AbortController | null = null
  private state: MultiplayerState = { ...IDLE_STATE }
  private terracottaVersion = TERRACOTTA_VERSION

  configure(homePath: string): void {
    this.homePath = homePath
  }

  getState(): MultiplayerState {
    return { ...this.state, terracottaVersion: this.terracottaVersion }
  }

  getTerracottaVersion(): string {
    return this.terracottaVersion
  }

  getDiagnostics(): MultiplayerDiagnostics {
    return {
      generatedAt: new Date().toISOString(),
      appVersion: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      provider: 'terracotta',
      terracottaVersion: this.terracottaVersion,
      state: this.getState()
    }
  }

  async startHost(input: StartHostInput): Promise<MultiplayerState> {
    const playerName = validatePlayerName(input.playerName)
    await this.stop()
    const generation = ++this.generation
    const controller = new AbortController()
    this.startAbort = controller
    this.setState({
      active: true,
      role: 'host',
      phase: 'starting',
      players: 1,
      playerName,
      detail: '正在准备陶瓦组件…',
      downloadProgress: 0
    })
    try {
      const port = await this.prepareAndLaunch(generation, 'host', playerName, controller.signal)
      if (generation !== this.generation) return this.getState()
      this.startAbort = null
      this.setState({
        ...this.state,
        phase: 'starting',
        detail: '正在等待 Minecraft 对局域网开放…',
        downloadProgress: undefined
      })
      this.startPolling(generation)
      await terracottaHost(port, playerName)
      return this.getState()
    } catch (error) {
      if (generation !== this.generation) return this.getState()
      this.fail(error instanceof Error ? error.message : String(error))
      throw error
    }
  }

  async startGuest(input: StartGuestInput): Promise<MultiplayerState> {
    const playerName = validatePlayerName(input.playerName)
    const roomCode = validateRoomCode(input.roomCode)
    await this.stop()
    const generation = ++this.generation
    const controller = new AbortController()
    this.startAbort = controller
    this.setState({
      active: true,
      role: 'guest',
      phase: 'starting',
      players: 1,
      playerName,
      roomCode,
      detail: '正在准备陶瓦组件…',
      downloadProgress: 0
    })
    try {
      const port = await this.prepareAndLaunch(generation, 'guest', playerName, controller.signal)
      if (generation !== this.generation) return this.getState()
      this.startAbort = null
      this.setState({
        ...this.state,
        phase: 'starting',
        detail: '正在连接房主…',
        downloadProgress: undefined
      })
      this.startPolling(generation)
      await terracottaGuest(port, roomCode, playerName)
      return this.getState()
    } catch (error) {
      if (generation !== this.generation) return this.getState()
      this.fail(error instanceof Error ? error.message : String(error))
      throw error
    }
  }

  async stop(): Promise<MultiplayerState> {
    this.generation += 1
    this.startAbort?.abort()
    this.startAbort = null
    this.clearPolling()
    const port = this.port
    this.port = null
    if (this.bootstrap && !this.bootstrap.killed) {
      this.bootstrap.kill()
    }
    this.bootstrap = null
    if (this.portFile) {
      rmSync(this.portFile, { force: true })
      this.portFile = null
    }
    if (port) await terracottaShutdown(port)
    this.pollFailures = 0
    this.lastIndex = -1
    this.setState({ ...IDLE_STATE })
    return this.getState()
  }

  dispose(): void {
    this.generation += 1
    this.startAbort?.abort()
    this.startAbort = null
    this.clearPolling()
    const port = this.port
    this.port = null
    if (this.bootstrap && !this.bootstrap.killed) this.bootstrap.kill()
    this.bootstrap = null
    if (this.portFile) {
      rmSync(this.portFile, { force: true })
      this.portFile = null
    }
    if (port) void terracottaShutdown(port)
  }

  private async prepareAndLaunch(
    generation: number,
    role: Role,
    playerName: string,
    signal: AbortSignal
  ): Promise<number> {
    const homePath = this.homePath || app.getPath('userData')
    const install = await ensureTerracotta(homePath, {
      signal,
      onProgress: (progress) => {
        if (generation !== this.generation) return
        this.finishProgress(role, playerName, progress)
      }
    })
    if (generation !== this.generation) throw new Error('已取消')
    this.terracottaVersion = install.version
    this.setState({
      ...this.state,
      detail: '正在启动陶瓦组件…',
      downloadProgress: undefined
    })
    return this.launch(install.executable, generation)
  }

  private finishProgress(role: Role, playerName: string, progress: number): void {
    const rounded = Math.max(0, Math.min(100, Math.round(progress)))
    if (rounded < 100 && rounded === this.state.downloadProgress) return
    this.setState({
      ...this.state,
      active: true,
      role,
      playerName,
      phase: 'starting',
      detail: `正在下载陶瓦组件 ${rounded}%`,
      downloadProgress: rounded
    })
  }

  private async launch(executable: string, generation: number): Promise<number> {
    const homePath = this.homePath || app.getPath('userData')
    const tempPath = join(homePath, 'temp')
    const portDirectory = join(homePath, 'terracotta')
    mkdirSync(tempPath, { recursive: true })
    mkdirSync(portDirectory, { recursive: true })
    const portFile = join(portDirectory, `port-${randomUUID()}.json`)
    rmSync(portFile, { force: true })

    const child = spawn(executable, ['--hmcl', portFile], {
      cwd: dirname(executable),
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'pipe'],
      env: {
        ...process.env,
        TEMP: tempPath,
        TMP: tempPath,
        TMPDIR: tempPath
      }
    })
    this.bootstrap = child
    this.portFile = portFile
    let stderr = ''
    const spawnState: { error: Error | null } = { error: null }
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => {
      stderr = (stderr + String(chunk)).slice(-4000)
    })
    child.once('error', (error) => {
      spawnState.error = error
    })

    const deadline = Date.now() + PORT_WAIT_MS
    while (Date.now() < deadline) {
      if (generation !== this.generation) {
        child.kill()
        throw new Error('已取消')
      }
      if (existsSync(portFile)) {
        try {
          const parsed = JSON.parse(readFileSync(portFile, 'utf8')) as { port?: unknown }
          const port = Number(parsed.port)
          if (Number.isInteger(port) && port > 0 && port < 65536) {
            this.port = port
            return port
          }
        } catch {
          /* the port file is written through a temp + rename, retry */
        }
      }
      if (spawnState.error) break
      if (child.exitCode !== null && child.exitCode !== 0) break
      await new Promise((resolve) => setTimeout(resolve, 100))
    }

    if (this.bootstrap === child) this.bootstrap = null
    if (!child.killed) child.kill()
    this.portFile = null
    rmSync(portFile, { force: true })
    if (spawnState.error) {
      throw new Error(`陶瓦组件启动失败：${spawnState.error.message}`)
    }
    throw new Error(
      stderr.trim()
        ? `陶瓦组件启动失败：${stderr.trim().split(/\r?\n/).slice(-1)[0]}`
        : '陶瓦组件启动超时'
    )
  }

  private startPolling(generation: number): void {
    this.clearPolling()
    this.pollFailures = 0
    this.lastIndex = -1
    const tick = async (): Promise<void> => {
      if (generation !== this.generation) return
      const port = this.port
      if (!port) return
      try {
        const wire = await terracottaState(port)
        if (generation !== this.generation) return
        this.pollFailures = 0
        this.applyWireState(wire)
      } catch {
        if (generation !== this.generation) return
        this.pollFailures += 1
        if (this.pollFailures >= POLL_FAILURES_BEFORE_ERROR) {
          this.fail('陶瓦组件连接已断开')
          return
        }
      }
      if (generation === this.generation) {
        this.pollTimer = setTimeout(() => void tick(), POLL_INTERVAL_MS)
      }
    }
    this.pollTimer = setTimeout(() => void tick(), 200)
  }

  private applyWireState(wire: TerracottaWireState): void {
    if (typeof wire.index === 'number' && wire.index < this.lastIndex) return
    if (typeof wire.index === 'number') this.lastIndex = wire.index
    const profiles = Array.isArray(wire.profiles) ? wire.profiles : []
    const players = profiles.length > 0 ? profiles.length : this.state.players
    const roomCode = wire.room || this.state.roomCode

    switch (wire.state) {
      case 'host-scanning':
        this.setState({
          ...this.state,
          phase: 'starting',
          detail: '等待 Minecraft 对局域网开放…',
          downloadProgress: undefined
        })
        break
      case 'host-starting':
        this.setState({
          ...this.state,
          phase: 'starting',
          roomCode,
          detail: '正在创建房间…'
        })
        break
      case 'host-ok':
        this.setState({
          ...this.state,
          phase: 'ready',
          roomCode,
          players: Math.max(1, players),
          difficulty: undefined,
          detail: undefined,
          error: undefined
        })
        break
      case 'guest-connecting':
        this.setState({
          ...this.state,
          phase: 'starting',
          roomCode,
          detail: '正在连接房主…'
        })
        break
      case 'guest-starting':
        this.setState({
          ...this.state,
          phase: 'starting',
          roomCode,
          difficulty: wire.difficulty,
          detail:
            '正在建立连接' +
            (wire.difficulty ? `（NAT 难度：${wire.difficulty}）` : '')
        })
        break
      case 'guest-ok':
        this.setState({
          ...this.state,
          phase: 'ready',
          roomCode,
          address: wire.url || '127.0.0.1',
          players: Math.max(1, players),
          difficulty: wire.difficulty,
          detail: undefined,
          error: undefined
        })
        break
      case 'exception':
        this.fail(exceptionMessage(wire.type))
        break
      case 'waiting':
        break
      default:
        break
    }
  }

  private fail(message: string): void {
    this.generation += 1
    this.startAbort?.abort()
    this.startAbort = null
    this.clearPolling()
    const port = this.port
    this.port = null
    if (this.bootstrap && !this.bootstrap.killed) this.bootstrap.kill()
    this.bootstrap = null
    if (this.portFile) {
      rmSync(this.portFile, { force: true })
      this.portFile = null
    }
    if (port) void terracottaShutdown(port)
    this.setState({
      ...this.state,
      active: false,
      phase: 'error',
      error: message,
      players: 0,
      roomCode: undefined,
      address: undefined,
      detail: undefined,
      downloadProgress: undefined
    })
  }

  private clearPolling(): void {
    if (this.pollTimer) {
      clearTimeout(this.pollTimer)
      this.pollTimer = null
    }
  }

  private setState(next: MultiplayerState): void {
    this.state = { ...next, terracottaVersion: this.terracottaVersion }
    emit({ ...this.state })
  }
}

export const multiplayerManager = new MultiplayerManager()

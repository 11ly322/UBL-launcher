import { Copy, DoorOpen, Download, LogIn, Network, Play, Radio, ShieldCheck, Users } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { MultiplayerState } from '../../../shared/types'
import { useLauncher } from '../state/LauncherContext'
import { Badge, Button, Field, InlineNotice, Spinner, TextInput } from '../components/ui'
import { classNames } from '../lib/format'
import { formatRoomCode, isRoomCode } from '../lib/room'

type MultiplayerTab = 'host' | 'guest'

const EMPTY_STATE: MultiplayerState = {
  active: false,
  phase: 'idle',
  players: 0
}

export function MultiplayerPage(): React.JSX.Element {
  const { boot, toast } = useLauncher()
  const [tab, setTab] = useState<MultiplayerTab>('host')
  const [playerName, setPlayerName] = useState(boot.account.name)
  const [roomCode, setRoomCode] = useState('')
  const [state, setState] = useState<MultiplayerState>(EMPTY_STATE)
  const [busy, setBusy] = useState(false)
  const [stopping, setStopping] = useState(false)

  useEffect(() => {
    let alive = true
    void window.fangjie.multiplayerState().then((result) => {
      if (alive && result.ok) setState(result.value)
    })
    const unsubscribe = window.fangjie.onMultiplayerState((next) => {
      setState(next)
      if (next.role) setTab(next.role)
    })
    return () => {
      alive = false
      unsubscribe()
    }
  }, [])

  const activeRole = state.active && state.role ? state.role : tab
  const error = state.phase === 'error' ? state.error : undefined
  const canHost = playerName.trim().length > 0
  const canJoin = isRoomCode(roomCode) && playerName.trim().length > 0

  const copy = async (value: string): Promise<void> => {
    const result = await window.fangjie.copyText(value)
    toast(result.ok ? '已复制到剪贴板' : result.error, result.ok ? 'success' : 'error')
  }

  const startHost = async (): Promise<void> => {
    if (!canHost || busy) return
    setBusy(true)
    const result = await window.fangjie.startHost({ playerName: playerName.trim() })
    setBusy(false)
    if (!result.ok) {
      toast(result.error, 'error')
      return
    }
    setState(result.value)
    setTab('host')
  }

  const startGuest = async (): Promise<void> => {
    if (!canJoin || busy) return
    setBusy(true)
    const result = await window.fangjie.startGuest({
      playerName: playerName.trim(),
      roomCode
    })
    setBusy(false)
    if (!result.ok) {
      toast(result.error, 'error')
      return
    }
    setState(result.value)
    setTab('guest')
  }

  const exportDiagnostics = async (): Promise<void> => {
    const result = await window.fangjie.multiplayerDiagnostics()
    if (!result.ok) {
      toast(result.error, 'error')
      return
    }
    const copied = await window.fangjie.copyText(JSON.stringify(result.value, null, 2))
    toast(copied.ok ? '联机摘要已复制到剪贴板' : copied.error, copied.ok ? 'success' : 'error')
  }

  const stop = async (): Promise<void> => {
    if (stopping) return
    setStopping(true)
    try {
      const result = await window.fangjie.stopMultiplayer()
      if (!result.ok) {
        toast(result.error, 'error')
        return
      }
      setState(result.value)
    } finally {
      setStopping(false)
    }
  }

  return (
    <div className="page multiplayer-page">
      <header className="page-header multiplayer-header">
        <div>
          <div className="eyebrow">TERRACOTTA</div>
          <h1>陶瓦联机</h1>
          <p>使用陶瓦（Terracotta）创建或加入房间，让朋友直接进入你的 Minecraft 世界。</p>
        </div>
        <div className="multiplayer-header__badges">
          <Badge tone="accent">
            <ShieldCheck size={13} /> 无需路由器端口
          </Badge>
          <Badge tone="outline">
            <Network size={13} /> 陶瓦联机内核
          </Badge>
        </div>
      </header>

      <div className="multiplayer-layout">
        <section className="panel multiplayer-panel">
          {state.active ? (
            <div className="multiplayer-session" aria-live="polite">
              <div className="multiplayer-session__head">
                <div className={classNames('multiplayer-role-icon', `is-${activeRole}`)}>
                  {activeRole === 'host' ? <Radio size={22} /> : <LogIn size={22} />}
                </div>
                <div>
                  <div className="panel__eyebrow">
                    {activeRole === 'host' ? 'HOSTING' : 'CONNECTED'}
                  </div>
                  <h2>
                    {state.phase === 'ready'
                      ? activeRole === 'host'
                        ? '房间已创建'
                        : '已加入房间'
                      : activeRole === 'host'
                        ? '正在等待 Minecraft 局域网'
                        : '正在加入房间'}
                  </h2>
                </div>
                <Badge tone={state.phase === 'ready' ? 'success' : 'warn'}>
                  {state.phase === 'ready' ? '已就绪' : '正在建立连接'}
                </Badge>
              </div>

              {state.phase === 'starting' ? (
                <div className="multiplayer-wait">
                  <Spinner size={26} />
                  <div>
                    <strong>{state.detail || '正在准备陶瓦组件…'}</strong>
                    <p>首次使用会下载陶瓦组件（约 8MB），之后会直接启动；请保持启动器运行。</p>
                  </div>
                </div>
              ) : activeRole === 'host' ? (
                <>
                  <div className="multiplayer-code-block">
                    <span>把房间码发给朋友</span>
                    <div className="multiplayer-code-row">
                      <code>{state.roomCode || '等待陶瓦组件返回…'}</code>
                      <Button
                        variant="secondary"
                        size="sm"
                        icon={<Copy size={14} />}
                        disabled={!state.roomCode}
                        onClick={() => state.roomCode && void copy(state.roomCode)}
                      >
                        复制
                      </Button>
                    </div>
                  </div>
                  <div className="multiplayer-meta-row">
                    <span>
                      <Users size={15} /> {state.players || 1} 位玩家
                    </span>
                    <span>陶瓦自动扫描 Minecraft 局域网端口</span>
                  </div>
                  <InlineNotice tone="info" title="房主操作">
                    先在 Minecraft 中进入世界并按 Esc 选择“对局域网开放”。保持游戏运行，陶瓦会自动发现端口；
                    好友输入房间码加入后，会出现在多人游戏的局域网房间列表中。
                  </InlineNotice>
                </>
              ) : (
                <>
                  <div className="multiplayer-code-block">
                    <span>备用直连地址</span>
                    <div className="multiplayer-code-row">
                      <code>{state.address || '等待陶瓦组件返回地址…'}</code>
                      <Button
                        variant="secondary"
                        size="sm"
                        icon={<Copy size={14} />}
                        disabled={!state.address}
                        onClick={() => state.address && void copy(state.address)}
                      >
                        复制地址
                      </Button>
                    </div>
                  </div>
                  <div className="multiplayer-meta-row">
                    <span>
                      <Users size={15} /> 房间 {state.roomCode || roomCode}
                    </span>
                    <span>加入成功后打开 Minecraft 多人游戏</span>
                  </div>
                  <InlineNotice tone="success" title="连接已建立">
                    打开 Minecraft → 多人游戏，应该能看到局域网房间；也可以使用“直接连接”粘贴上方地址。
                    若房主关闭房间或网络断开，连接会失效。
                  </InlineNotice>
                </>
              )}

              <div className="multiplayer-diagnostics">
                <div><span>联机内核</span><strong>{state.terracottaVersion ? `陶瓦 ${state.terracottaVersion}` : '陶瓦联机'}</strong></div>
                <div><span>房间码</span><strong>{state.roomCode || roomCode || '—'}</strong></div>
                <div><span>玩家数</span><strong>{state.players || 1}</strong></div>
                <div><span>NAT 难度</span><strong>{state.difficulty || '自动判断'}</strong></div>
              </div>

              <div className="multiplayer-actions">
                <Button
                  variant="ghost"
                  icon={<Download size={15} />}
                  onClick={() => void exportDiagnostics()}
                >
                  导出联机摘要
                </Button>
                <Button
                  variant="ghost"
                  icon={<DoorOpen size={15} />}
                  loading={stopping}
                  onClick={() => void stop()}
                >
                  {activeRole === 'host' ? '关闭房间' : '离开房间'}
                </Button>
              </div>
            </div>
          ) : (
            <>
              <div className="segmented multiplayer-tabs" role="tablist" aria-label="联机方式">
                <button
                  type="button"
                  role="tab"
                  className={classNames('segmented__item', tab === 'host' && 'is-active')}
                  aria-selected={tab === 'host'}
                  onClick={() => setTab('host')}
                >
                  <Radio size={16} /> 创建房间
                </button>
                <button
                  type="button"
                  role="tab"
                  className={classNames('segmented__item', tab === 'guest' && 'is-active')}
                  aria-selected={tab === 'guest'}
                  onClick={() => setTab('guest')}
                >
                  <LogIn size={16} /> 加入房间
                </button>
              </div>

              {error ? (
                <InlineNotice tone="danger" title="陶瓦联机失败">
                  {error}
                </InlineNotice>
              ) : null}

              {tab === 'host' ? (
                <form
                  className="multiplayer-form"
                  onSubmit={(event) => {
                    event.preventDefault()
                    void startHost()
                  }}
                >
                  <div className="multiplayer-form__intro">
                    <h2>创建房间</h2>
                    <p>
                      先在 Minecraft 中进入世界并开启“对局域网开放”，再点击创建房间。
                      陶瓦会自动扫描 Minecraft 端口，不需要手动填写端口号。
                    </p>
                  </div>
                  <Field label="玩家名" hint="会显示在陶瓦房间的成员列表中">
                    <TextInput
                      value={playerName}
                      maxLength={16}
                      aria-label="玩家名"
                      onChange={(event) => setPlayerName(event.target.value)}
                      placeholder="Steve"
                    />
                  </Field>
                  <div className="multiplayer-form__actions">
                    <Button
                      type="submit"
                      variant="primary"
                      icon={<Play size={16} />}
                      loading={busy}
                      disabled={!canHost}
                    >
                      创建房间
                    </Button>
                    <span>无需开放路由器端口</span>
                  </div>
                </form>
              ) : (
                <form
                  className="multiplayer-form"
                  onSubmit={(event) => {
                    event.preventDefault()
                    void startGuest()
                  }}
                >
                  <div className="multiplayer-form__intro">
                    <h2>加入房间</h2>
                    <p>
                      输入房主发来的房间码。加入成功后，陶瓦会为 Minecraft 广播局域网房间，
                      同时给出一段备用直连地址。
                    </p>
                  </div>
                  <Field label="房间码" hint="格式：U/XXXX-XXXX-XXXX-XXXX">
                    <TextInput
                      className="mono"
                      value={roomCode}
                      aria-label="房间码"
                      onChange={(event) => setRoomCode(formatRoomCode(event.target.value))}
                      placeholder="U/XXXX-XXXX-XXXX-XXXX"
                      spellCheck={false}
                      autoCapitalize="characters"
                    />
                  </Field>
                  <Field label="玩家名" hint="会显示在陶瓦房间的成员列表中">
                    <TextInput
                      value={playerName}
                      maxLength={16}
                      aria-label="玩家名"
                      onChange={(event) => setPlayerName(event.target.value)}
                      placeholder="Alex"
                    />
                  </Field>
                  <div className="multiplayer-form__actions">
                    <Button
                      type="submit"
                      variant="primary"
                      icon={<LogIn size={16} />}
                      loading={busy}
                      disabled={!canJoin}
                    >
                      加入房间
                    </Button>
                    <span>无需安装 VPN 软件</span>
                  </div>
                </form>
              )}
            </>
          )}
        </section>

        <aside className="multiplayer-side">
          <section className="panel multiplayer-info-card">
            <div className="panel__eyebrow">HOW IT WORKS</div>
            <h3>陶瓦联机怎么用</h3>
            <ol className="multiplayer-steps">
              <li>
                <span>01</span>
                房主先在 Minecraft 世界中开启“对局域网开放”。
              </li>
              <li>
                <span>02</span>
                房主在启动器创建房间，把房间码发给朋友。
              </li>
              <li>
                <span>03</span>
                朋友输入房间码加入；打开 Minecraft 多人游戏即可看到房间，也可使用备用地址直连。
              </li>
            </ol>
          </section>

          <section className="panel multiplayer-info-card">
            <div className="panel__eyebrow">ABOUT TERRACOTTA</div>
            <h3>陶瓦（Terracotta）</h3>
            <p>
              陶瓦是基于 EasyTier 的 Minecraft 联机工具，当前集成版本 0.4.2。启动器只负责启动陶瓦、
              调用本机 HTTP API 与展示状态；公共节点由陶瓦自动选择。
            </p>
            <p>
              陶瓦组件首次使用时从官方/镜像源下载并校验 SHA256，保存在启动器数据目录的
              <code> tools/terracotta/</code> 下，不会随安装包分发。
            </p>
          </section>

          <section className="panel multiplayer-info-card multiplayer-info-card--muted">
            <ShieldCheck size={18} />
            <div>
              <strong>文件更集中</strong>
              <p>
                安装版默认把配置、日志、缓存、陶瓦组件和游戏数据放在启动器安装目录下的
                <code> data/</code> 文件夹里。
              </p>
            </div>
          </section>
        </aside>
      </div>
    </div>
  )
}

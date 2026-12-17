import { useEffect, useState } from 'react'
import { ArrowRight, Download, Play, Plus, Puzzle, RefreshCw, Sparkles, Square } from 'lucide-react'
import type { ModSearchHit, TaskView } from '../../../shared/types'
import { useLauncher } from '../state/LauncherContext'
import { LOADER_LABEL } from '../../../shared/constants'
import { InstanceEmblem } from '../components/Artwork'
import { Badge, Button, InlineNotice, ProgressBar, SectionHeading, Skeleton, StatusDot } from '../components/ui'
import { formatCompactNumber, formatPlaytime, formatRelative, greeting } from '../lib/format'
import { categoryLabel } from '../components/ModCard'

export function HomePage(): React.JSX.Element {
  const {
    boot,
    tasks,
    running,
    launching,
    activeInstance,
    navigate,
    openInstance,
    openMods,
    openCreateInstance,
    launch
  } = useLauncher()
  const activeTask = tasks.find((task) => task.status === 'running' || task.status === 'queued')
  const activeRunning = activeInstance ? running.has(activeInstance.id) : false
  const activeLaunching = activeInstance ? launching.has(activeInstance.id) : false

  return (
    <div className="page page--home">
      <header className="welcome">
        <div>
          <h1>
            {greeting()}，<span>{boot.account.name}</span>
          </h1>
          <p>世界还在等你。选择实例继续，或在实例库管理你的世界。</p>
        </div>
      </header>

      {activeTask ? <ActiveTaskStrip task={activeTask} onClick={() => navigate('downloads')} /> : null}

      <section className="home-grid home-grid--single">
        <div
          className={`hero-play${activeInstance ? '' : ' hero-play--empty'}`}
          style={{ '--hero-accent': activeInstance?.accent || 'var(--accent)' } as React.CSSProperties}
        >
          {activeInstance ? (
            <>
              <div className="hero-play__content">
                <div className="hero-play__kicker">
                  <StatusDot tone={activeRunning ? 'success' : 'accent'} pulse={activeRunning} />
                  {activeRunning ? '正在运行' : '继续你的世界'}
                </div>
                <h2>{activeInstance.name}</h2>
                <div className="hero-play__tags">
                  <Badge tone="accent">Minecraft {activeInstance.mcVersion}</Badge>
                  <Badge tone="outline">
                    {LOADER_LABEL[activeInstance.loader] || activeInstance.loader}
                  </Badge>
                  {activeInstance.modCount ? (
                    <Badge tone="neutral">{activeInstance.modCount} 个模组</Badge>
                  ) : null}
                </div>
                <p className="hero-play__meta">
                  {activeInstance.lastPlayedAt
                    ? `上次游玩于 ${formatRelative(activeInstance.lastPlayedAt)} · 已累计 ${formatPlaytime(activeInstance.totalPlayTimeMs)}`
                    : '这是你的新世界，准备好开始第一次冒险了吗？'}
                </p>
                <div className="hero-play__actions">
                  <Button
                    variant={activeRunning ? 'danger' : 'primary'}
                    size="lg"
                    loading={activeLaunching}
                    icon={
                      activeRunning ? (
                        <Square size={14} fill="currentColor" />
                      ) : (
                        <Play size={16} fill="currentColor" />
                      )
                    }
                    onClick={() => void launch(activeInstance.id)}
                  >
                    {activeRunning ? '结束游戏' : activeLaunching ? '正在启动' : '启动游戏'}
                  </Button>
                  <Button variant="ghost" size="lg" onClick={() => openInstance(activeInstance.id)}>
                    实例详情
                  </Button>
                  <Button
                    variant="ghost"
                    size="lg"
                    icon={<Puzzle size={16} />}
                    onClick={() => openMods(activeInstance.id)}
                  >
                    安装模组
                  </Button>
                </div>
              </div>
              <div className="hero-play__corner">
                <InstanceEmblem accent={activeInstance.accent} icon={activeInstance.icon} size={62} />
              </div>
            </>
          ) : (
            <div className="hero-empty">
              <div className="hero-play__kicker">
                <Sparkles size={14} />
                从第一块方块开始
              </div>
              <h2>你的世界，还没命名</h2>
              <p>
                创建一个游戏实例，选择原版或 Fabric、Forge、NeoForge 等加载器，再挑几个喜欢的模组。剩下的，就交给想象力。
              </p>
              <div className="hero-play__actions">
                <Button
                  variant="primary"
                  size="lg"
                  icon={<Plus size={17} />}
                  onClick={openCreateInstance}
                >
                  创建第一个实例
                </Button>
              </div>
            </div>
          )}
        </div>
      </section>

      <FeaturedMods />
    </div>
  )
}

function ActiveTaskStrip({ task, onClick }: { task: TaskView; onClick: () => void }): React.JSX.Element {
  return (
    <button type="button" className="activity-strip" onClick={onClick}>
      <span className="activity-strip__icon">
        <Download size={16} />
      </span>
      <div className="activity-strip__body">
        <div className="activity-strip__top">
          <strong>{task.title}</strong>
          <span>{Math.round(task.progress)}%</span>
        </div>
        <ProgressBar value={task.progress} compact />
      </div>
      <span className="activity-strip__detail">{task.detail}</span>
      <ArrowRight size={16} className="activity-strip__arrow" />
    </button>
  )
}

function FeaturedMods(): React.JSX.Element {
  const { navigate, openMods } = useLauncher()
  const [mods, setMods] = useState<ModSearchHit[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = async (): Promise<void> => {
    setLoading(true)
    setError('')
    const result = await window.fangjie.searchMods('', { limit: 6, sort: 'downloads' })
    setLoading(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    setMods(result.value.hits.slice(0, 4))
  }

  useEffect(() => {
    void load()
  }, [])

  return (
    <section className="home-section">
      <SectionHeading
        title="热门模组"
        description="来自 Modrinth，点击进入资源页查看详情"
        action={
          <Button variant="ghost" size="sm" onClick={() => openMods()}>
            进入资源
            <ArrowRight size={14} />
          </Button>
        }
      />
      {loading ? (
        <div className="featured-mods">
          {[0, 1, 2, 3].map((index) => (
            <div className="featured-mod featured-mod--skeleton" key={index}>
              <Skeleton style={{ width: 46, height: 46, borderRadius: 12 }} />
              <div>
                <Skeleton style={{ width: '55%', height: 15 }} />
                <Skeleton style={{ width: '90%', height: 12, marginTop: 8 }} />
                <Skeleton style={{ width: '40%', height: 11, marginTop: 8 }} />
              </div>
            </div>
          ))}
        </div>
      ) : error ? (
        <InlineNotice
          tone="warn"
          title="暂时无法连接 Modrinth"
          action={
            <Button size="sm" variant="secondary" icon={<RefreshCw size={14} />} onClick={() => void load()}>
              重试
            </Button>
          }
        >
          {error}
        </InlineNotice>
      ) : (
        <div className="featured-mods">
          {mods.map((mod) => (
            <button
              key={mod.project_id}
              type="button"
              className="featured-mod"
              onClick={() => navigate('mods')}
            >
              {mod.icon_url ? (
                <img src={mod.icon_url} alt="" loading="lazy" />
              ) : (
                <span className="featured-mod__fallback">
                  <Puzzle size={22} />
                </span>
              )}
              <span className="featured-mod__body">
                <strong>{mod.title}</strong>
                <span>{mod.description}</span>
                <small>
                  <Download size={12} />
                  {formatCompactNumber(mod.downloads)}
                  <span className="featured-mod__dot" />
                  {categoryLabel(mod.display_categories?.[0] || mod.categories[0] || '')}
                </small>
              </span>
            </button>
          ))}
        </div>
      )}
    </section>
  )
}

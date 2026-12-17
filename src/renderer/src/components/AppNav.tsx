import {
  Boxes,
  Download,
  Gamepad2,
  Home,
  Power,
  Puzzle,
  Settings,
  Users
} from 'lucide-react'
import type { Account, TaskView } from '../../../shared/types'
import type { PageName } from '../lib/navigation'
import { BrandMark, PixelAvatar, SkinHead } from './Artwork'
import { WindowControls } from './TitleBar'
import { Badge } from './ui'
import { classNames } from '../lib/format'

const TABS: Array<{ page: PageName; label: string; icon: React.ReactNode }> = [
  { page: 'home', label: '启动', icon: <Home size={16} /> },
  { page: 'instances', label: '实例', icon: <Boxes size={16} /> },
  { page: 'mods', label: '资源', icon: <Puzzle size={16} /> },
  { page: 'multiplayer', label: '联机', icon: <Users size={16} /> },
  { page: 'settings', label: '设置', icon: <Settings size={16} /> }
]

function activeTab(page: PageName): PageName | null {
  if (page === 'instance') return 'instances'
  if (page === 'downloads') return null
  return page
}

export function AppNav({
  page,
  onNavigate,
  account,
  tasks,
  onAccountClick,
  onExit,
  gamepadConnected
}: {
  page: PageName
  onNavigate: (page: PageName) => void
  account: Account
  tasks: TaskView[]
  onAccountClick: () => void
  onExit: () => void
  gamepadConnected?: boolean
}): React.JSX.Element {
  const activeTasks = tasks.filter((task) => task.status === 'running' || task.status === 'queued').length
  const tab = activeTab(page)

  return (
    <header className="app-nav">
      <button type="button" className="app-nav__brand" onClick={() => onNavigate('home')} aria-label="返回启动页">
        <BrandMark size={32} />
        <strong className="app-nav__brand-name">UBL</strong>
      </button>

      <nav className="app-nav__tabs" aria-label="主导航">
        {TABS.map((item) => (
          <button
            key={item.page}
            type="button"
            className={classNames('app-nav__tab', tab === item.page && 'is-active')}
            onClick={() => onNavigate(item.page)}
            aria-current={tab === item.page ? 'page' : undefined}
          >
            {item.icon}
            <span>{item.label}</span>
          </button>
        ))}
      </nav>

      <div className="app-nav__right">
        <button
          type="button"
          className={classNames('app-nav__tasks', page === 'downloads' && 'is-active')}
          onClick={() => onNavigate('downloads')}
          aria-label={activeTasks ? `下载任务，${activeTasks} 个进行中` : '下载任务'}
          title="下载任务"
        >
          <Download size={16} />
          {activeTasks > 0 ? (
            <Badge tone="accent" className="app-nav__count">
              {activeTasks}
            </Badge>
          ) : null}
        </button>
        <button type="button" className="app-nav__account" onClick={onAccountClick}>
          {account.type === 'offline' && account.skin?.dataUrl ? (
            <SkinHead dataUrl={account.skin.dataUrl} size={28} />
          ) : (
            <PixelAvatar name={account.name} size={28} />
          )}
          <span>{account.name}</span>
        </button>
        {gamepadConnected ? (
          <span
            className="app-nav__gamepad"
            title="手柄已连接 · 方向键/左摇杆移动 · A 选择 · B 返回 · LB/RB 标签 · LT/RT 页面 · 右摇杆滚动"
            aria-label="手柄已连接，方向键或左摇杆移动，A 选择，B 返回，LB/RB 切换标签，LT/RT 切换页面，右摇杆滚动"
          >
            <Gamepad2 size={16} />
          </span>
        ) : null}
        <button
          type="button"
          className="app-nav__exit"
          onClick={onExit}
          aria-label="退出启动器"
          title="退出启动器"
        >
          <Power size={16} />
        </button>
        <WindowControls />
      </div>
    </header>
  )
}

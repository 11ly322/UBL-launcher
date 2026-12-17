export type PageName =
  | 'home'
  | 'instances'
  | 'instance'
  | 'mods'
  | 'multiplayer'
  | 'downloads'
  | 'settings'

export const PAGE_LABELS: Record<PageName, string> = {
  home: '启动',
  instances: '实例',
  instance: '实例设置',
  mods: '资源',
  multiplayer: '联机',
  downloads: '下载任务',
  settings: '设置'
}

export const MODDED_LOADER_IDS = ['fabric', 'quilt', 'forge', 'neoforge'] as const

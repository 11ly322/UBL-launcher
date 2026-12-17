import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  Clock3,
  Download,
  ExternalLink,
  FolderOpen,
  Languages,
  Package,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles
} from 'lucide-react'
import type {
  InstalledMod,
  ModDependency,
  ModProject,
  ModSearchHit,
  ModSource,
  ModVersion,
  ProjectType
} from '../../../shared/types'
import type { ModFilterEnvironment, ModSearchFilters } from '../../../shared/modSearch'
import { hasChinese, translateModText, translateModTitle, translateSearchQuery } from '../../../shared/modI18n'
import { LOADER_LABEL, MOD_CATEGORIES, MODDED_LOADERS } from '../../../shared/constants'
import { useLauncher } from '../state/LauncherContext'
import { InstanceEmblem } from '../components/Artwork'
import { Badge, Button, InlineNotice, Modal, Select, Skeleton, TextInput } from '../components/ui'
import { ModCard, categoryLabel, isLoaderTag } from '../components/ModCard'
import { ModUpdateCenter } from '../components/ModUpdateCenter'
import {
  classNames,
  formatBytes,
  formatCompactNumber,
  formatDate,
  formatRelative,
  stripMarkdown
} from '../lib/format'

type SortMode = 'downloads' | 'updated' | 'newest' | 'relevance'

interface DependencyEntry {
  dependency: ModDependency
  project?: ModProject
  loading: boolean
  error?: string
}

interface ModDetailState {
  hit: ModSearchHit
  project?: ModProject
  versions?: ModVersion[]
  loading: boolean
  error: string
}

const PAGE_SIZE = 18

export function ModsPage(): React.JSX.Element {
  const {
    boot,
    tasks,
    modsInstanceId,
    modsProjectType,
    setModsInstanceId,
    openCreateInstance,
    openInstance,
    toast
  } = useLauncher()
  const moddedInstances = boot.instances.filter((instance) =>
    MODDED_LOADERS.includes(instance.loader as (typeof MODDED_LOADERS)[number])
  )
  const selectedInstance = moddedInstances.find((instance) => instance.id === modsInstanceId) || null

  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('')
  const [sort, setSort] = useState<SortMode>('downloads')
  const [projectType, setProjectType] = useState<ProjectType>(modsProjectType)
  const [source, setSource] = useState<ModSource>(() =>
    localStorage.getItem('fangjie.modSource') === 'curseforge' ? 'curseforge' : 'modrinth'
  )
  const [hits, setHits] = useState<ModSearchHit[]>([])
  const [total, setTotal] = useState(0)
  const [offset, setOffset] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState('')
  const [installed, setInstalled] = useState<InstalledMod[]>([])
  const [detail, setDetail] = useState<ModDetailState | null>(null)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [gameVersion, setGameVersion] = useState('')
  const [loader, setLoader] = useState('')
  const [environment, setEnvironment] = useState<'' | ModFilterEnvironment>('')
  const [autoTranslate, setAutoTranslate] = useState(
    () => localStorage.getItem('fangjie.modTranslate') !== '0'
  )
  const requestId = useRef(0)
  const [dataTick, setDataTick] = useState(0)
  useEffect(() => window.fangjie.onDataChanged(() => setDataTick((value) => value + 1)), [])
  useEffect(() => {
    setProjectType(modsProjectType)
  }, [modsProjectType])
  const searchPlaceholder =
    projectType === 'mod'
      ? '搜索模组，例如 Sodium、Create、地图…'
      : projectType === 'modpack'
        ? '搜索整合包，例如 Fabulously Optimized、ATM…'
        : projectType === 'resourcepack'
          ? '搜索资源包，例如 Faithful、Stay True…'
          : '搜索光影，例如 Complementary、BSL…'

  useEffect(() => {
    if (!modsInstanceId && moddedInstances.length) {
      setModsInstanceId(moddedInstances[0].id)
    }
  }, [moddedInstances, modsInstanceId, setModsInstanceId])

  const modTaskState = useMemo(
    () =>
      tasks
        .filter((task) => task.kind === 'mod')
        .map((task) => `${task.id}:${task.status}`)
        .join('|'),
    [tasks]
  )

  useEffect(() => {
    if (!selectedInstance) {
      setInstalled([])
      return
    }
    let active = true
    void window.fangjie.instanceMods(selectedInstance.id).then((result) => {
      if (active && result.ok) setInstalled(result.value)
    })
    return () => {
      active = false
    }
  }, [selectedInstance?.id, selectedInstance?.modCount, modTaskState, dataTick])

  useEffect(() => {
    setDetail(null)
  }, [selectedInstance?.id])

  const translatedQuery = useMemo(() => translateSearchQuery(query), [query])
  const showQueryHint = hasChinese(query) && translatedQuery !== query
  const activeFilterCount =
    (category ? 1 : 0) + (gameVersion ? 1 : 0) + (loader ? 1 : 0) + (environment ? 1 : 0)
  const versionOptions = useMemo(() => {
    const common = ['1.21.1', '1.21', '1.20.6', '1.20.4', '1.20.1', '1.19.2', '1.18.2', '1.16.5', '1.12.2']
    return [...new Set([selectedInstance?.mcVersion, ...common].filter((value): value is string => Boolean(value)))]
  }, [selectedInstance?.mcVersion])

  function toggleAutoTranslate(next: boolean): void {
    setAutoTranslate(next)
    localStorage.setItem('fangjie.modTranslate', next ? '1' : '0')
  }

  function resetAdvancedFilters(): void {
    setCategory('')
    setGameVersion('')
    setLoader('')
    setEnvironment('')
  }

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fetchPage(0)
    }, 280)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, category, sort, source, projectType, selectedInstance?.id, gameVersion, loader, environment])

  const installedIds = useMemo(() => new Set(installed.map((mod) => mod.projectId)), [installed])

  const installingIds = useMemo(() => {
    return new Set(
      tasks
        .filter(
          (task) =>
            task.kind === 'mod' &&
            (task.status === 'running' || task.status === 'queued') &&
            task.instanceId === selectedInstance?.id
        )
        .map((task) => task.projectId)
        .filter((value): value is string => Boolean(value))
    )
  }, [tasks, selectedInstance?.id])

  const activeTasks = useMemo(
    () => tasks.filter((task) => task.kind === 'mod' && task.status === 'running'),
    [tasks]
  )

  async function reloadInstalled(): Promise<void> {
    if (!selectedInstance) return
    const result = await window.fangjie.instanceMods(selectedInstance.id)
    if (result.ok) setInstalled(result.value)
  }

  async function fetchPage(nextOffset: number): Promise<void> {
    const current = ++requestId.current
    if (nextOffset === 0) {
      setLoading(true)
      setError('')
    } else {
      setLoadingMore(true)
    }
    const result = await window.fangjie.searchMods(query, {
      instanceId: selectedInstance?.id,
      category,
      offset: nextOffset,
      limit: PAGE_SIZE,
      sort,
      source,
      projectType,
      filters: {
        gameVersion: gameVersion || undefined,
        loader: loader || undefined,
        environment: environment || undefined
      } satisfies ModSearchFilters
    })
    if (current !== requestId.current) return
    setLoading(false)
    setLoadingMore(false)
    if (!result.ok) {
      setError(result.error)
      if (nextOffset === 0) setHits([])
      return
    }
    setHits((existing) => (nextOffset === 0 ? result.value.hits : [...existing, ...result.value.hits]))
    setTotal(result.value.total_hits)
    setOffset(nextOffset)
  }

  function install(project: ModSearchHit | ModProject, versionId?: string, force?: boolean): void {
    if (!selectedInstance) {
      toast('先选择一个带模组加载器的实例，才能安装模组', 'info')
      return
    }
    if (projectType === 'mod') {
      if ((installedIds.has(project.project_id) && !force) || installingIds.has(project.project_id)) return
      void window.fangjie.installMod(selectedInstance.id, project.project_id, versionId, project.source || source, force).then((result) => {
        if (!result.ok) {
          toast(result.error, 'error')
          return
        }
        toast(`已开始安装「${project.title}」`, 'success')
      })
      return
    }
    void window.fangjie
      .installAsset(selectedInstance.id, project.project_id, projectType, project.source || source, versionId)
      .then((result) => {
        if (!result.ok) {
          toast(result.error, 'error')
          return
        }
        toast(`已安装「${project.title}」到 ${selectedInstance.name}`, 'success')
      })
  }

  async function openDependency(projectId: string): Promise<void> {
    const hit: ModSearchHit = {
      project_id: projectId,
      slug: projectId,
      title: '正在加载前置模组',
      description: '',
      categories: [],
      client_side: '',
      server_side: '',
      project_type: 'mod',
      downloads: 0,
      follows: 0,
      date_modified: new Date().toISOString(),
      source: projectId.startsWith('cf-') ? 'curseforge' : source
    }
    setDetail({ hit, loading: true, error: '' })
    const result = await window.fangjie.getModProject(projectId, selectedInstance?.id, 'mod')
    if (!result.ok) {
      setDetail({ hit, loading: false, error: result.error })
      return
    }
    setDetail({
      hit: result.value.project,
      project: result.value.project,
      versions: result.value.versions,
      loading: false,
      error: ''
    })
  }

  async function openDetail(hit: ModSearchHit): Promise<void> {
    setDetail({ hit, loading: true, error: '' })
    if (selectedInstance) {
      void window.fangjie.instanceMods(selectedInstance.id).then((result) => {
        if (result.ok) setInstalled(result.value)
      })
    }
    const lookupId = hit.source === 'curseforge' ? hit.project_id : hit.slug || hit.project_id
    const result = await window.fangjie.getModProject(lookupId, selectedInstance?.id, projectType)
    if (!result.ok) {
      setDetail((current) =>
        current && current.hit.project_id === hit.project_id
          ? { ...current, loading: false, error: result.error }
          : current
      )
      return
    }
    setDetail((current) =>
      current && current.hit.project_id === hit.project_id
        ? { ...current, loading: false, project: result.value.project, versions: result.value.versions }
        : current
    )
  }

  return (
    <div className="page page--mods">
      <header className="page-header page-header--mods">
        <div>
          <h1>资源</h1>
          <p>发现并安装模组、整合包、资源包与光影。选择实例后只显示兼容版本。</p>
        </div>
      </header>

      {!moddedInstances.length ? (
        <InlineNotice
          tone="warn"
          icon={<Sparkles size={18} />}
          title="还没有可安装模组的实例"
          action={
            <Button size="sm" variant="primary" onClick={openCreateInstance}>
              创建模组实例
            </Button>
          }
        >
          你可以先浏览所有模组，但安装需要带加载器的实例。创建后会下载游戏、加载器与
          Java，并在工坊中自动匹配版本。
        </InlineNotice>
      ) : null}

      <div className="asset-kind-tabs segmented" role="tablist" aria-label="项目类型">
        {([
          ['mod', '模组'],
          ['modpack', '整合包'],
          ['resourcepack', '资源包'],
          ['shader', '光影']
        ] as const).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            className={classNames('segmented__item', projectType === value && 'is-active')}
            aria-selected={projectType === value}
            onClick={() => {
              setProjectType(value)
              setCategory('')
              setHits([])
              setOffset(0)
            }}
          >
            {label}
          </button>
        ))}
      </div>

      <section className="mods-filter-panel">
        <div className="mods-filter-row">
          <div className="instance-target">
            <span className="instance-target__label">安装到</span>
            {moddedInstances.length ? (
              <>
                <Select
                  value={selectedInstance?.id || ''}
                  onChange={(event) => setModsInstanceId(event.target.value || null)}
                  aria-label="选择目标实例"
                >
                  {moddedInstances.map((instance) => (
                    <option key={instance.id} value={instance.id}>
                      {instance.name} · {LOADER_LABEL[instance.loader]} {instance.mcVersion}
                    </option>
                  ))}
                </Select>
                {selectedInstance ? (
                  <button
                    type="button"
                    className="instance-target__open"
                    onClick={() => openInstance(selectedInstance.id)}
                    title="查看实例"
                    aria-label="查看目标实例"
                  >
                    <InstanceEmblem accent={selectedInstance.accent} icon={selectedInstance.icon} size={28} />
                  </button>
                ) : null}
              </>
            ) : (
              <span className="instance-target__empty">暂无可安装模组的实例</span>
            )}
          </div>

          <div className="search-box search-box--mods">
            <Search size={18} className="search-box__icon" />
            <TextInput
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={searchPlaceholder}
              aria-label={`搜索${projectType === 'modpack' ? '整合包' : projectType === 'resourcepack' ? '资源包' : projectType === 'shader' ? '光影' : '模组'}`}
            />
          </div>

          <button
            type="button"
            className={classNames('advanced-filter-toggle', advancedOpen && 'is-active')}
            onClick={() => setAdvancedOpen((current) => !current)}
            aria-expanded={advancedOpen}
          >
            <SlidersHorizontal size={16} />
            筛选
            {activeFilterCount ? <span>{activeFilterCount}</span> : null}
          </button>
        </div>

        {advancedOpen ? (
          <div className="mods-advanced-panel">
            <label className="mods-advanced-field">
              <span>来源</span>
              <Select
                value={source}
                onChange={(event) => {
                  const next = event.target.value as ModSource
                  if (next === source) return
                  localStorage.setItem('fangjie.modSource', next)
                  setSource(next)
                  setEnvironment('')
                  setHits([])
                  setOffset(0)
                }}
                aria-label="项目下载源"
              >
                <option value="modrinth">Modrinth</option>
                <option value="curseforge">CurseForge</option>
              </Select>
            </label>
            <label className="mods-advanced-field">
              <span>排序</span>
              <Select
                value={sort}
                onChange={(event) => setSort(event.target.value as SortMode)}
                aria-label="排序方式"
              >
                <option value="downloads">热门优先</option>
                <option value="updated">最近更新</option>
                <option value="newest">最新发布</option>
                <option value="relevance">相关度</option>
              </Select>
            </label>
            {projectType === 'mod' ? (
              <label className="mods-advanced-field">
                <span>分类</span>
                <Select
                  value={category}
                  onChange={(event) => setCategory(event.target.value)}
                  aria-label="模组分类"
                >
                  {MOD_CATEGORIES.map((item) => (
                    <option key={item.id || 'all'} value={item.id}>
                      {item.label}
                    </option>
                  ))}
                </Select>
              </label>
            ) : null}
            <label className="mods-advanced-field">
              <span>游戏版本</span>
              <div className="mods-version-input">
                <TextInput
                  value={gameVersion}
                  onChange={(event) => setGameVersion(event.target.value.trim())}
                  placeholder="输入或选择，例如 1.20.1"
                  aria-label="筛选游戏版本"
                  list="mods-version-options"
                />
                <datalist id="mods-version-options">
                  <option value="*">全部版本</option>
                  {versionOptions.map((version) => (
                    <option key={version} value={version} />
                  ))}
                </datalist>
                <Select
                  value=""
                  onChange={(event) => {
                    if (event.target.value) setGameVersion(event.target.value)
                  }}
                  aria-label="快速选择游戏版本"
                >
                  <option value="">快速选择</option>
                  <option value="*">全部版本</option>
                  {versionOptions.map((version) => (
                    <option key={version} value={version}>{version}</option>
                  ))}
                </Select>
              </div>
              <span className="mods-advanced-note">留空跟随目标实例，也可以输入任意版本号</span>
            </label>
            <label className="mods-advanced-field">
              <span>加载器</span>
              <Select
                value={loader}
                onChange={(event) => setLoader(event.target.value)}
                aria-label="筛选加载器"
                disabled={projectType !== 'mod'}
              >
                <option value="">跟随目标实例</option>
                <option value="*">全部加载器</option>
                <option value="fabric">Fabric</option>
                <option value="quilt">Quilt</option>
                <option value="forge">Forge</option>
                <option value="neoforge">NeoForge</option>
              </Select>
            </label>
            <label className="mods-advanced-field">
              <span>运行环境</span>
              <Select
                value={environment}
                onChange={(event) => setEnvironment(event.target.value as '' | ModFilterEnvironment)}
                aria-label="筛选运行环境"
                disabled={projectType !== 'mod' || source === 'curseforge'}
              >
                <option value="">全部环境</option>
                <option value="client">客户端</option>
                <option value="server">服务端</option>
              </Select>
              {source === 'curseforge' ? (
                <span className="mods-advanced-note">CurseForge 暂不支持运行环境筛选</span>
              ) : null}
            </label>
            <Button
              variant="quiet"
              size="sm"
              icon={<RotateCcw size={14} />}
              onClick={resetAdvancedFilters}
              disabled={!activeFilterCount}
            >
              重置
            </Button>
            <label className="mods-translate-toggle">
              <input
                type="checkbox"
                checked={autoTranslate}
                onChange={(event) => toggleAutoTranslate(event.target.checked)}
              />
              <Languages size={15} />
              自动显示中文
            </label>
            {showQueryHint ? (
              <p className="mods-query-hint">
                中文关键词将转换为：<code>{translatedQuery}</code>
              </p>
            ) : null}
          </div>
        ) : null}

      </section>

      <div className="mods-result-bar">
        <div>
          <span className="result-count">
            {loading ? '正在寻找…' : `${formatCompactNumber(total)} 个结果`}
          </span>
          {selectedInstance ? (
            <span className="result-context">
              {projectType === 'mod' ? '兼容' : '游戏版本'} <strong>{selectedInstance.mcVersion}</strong>
              {projectType === 'mod' ? <> / <strong>{LOADER_LABEL[selectedInstance.loader]}</strong></> : null}
            </span>
          ) : (
            <span className="result-context">浏览全部模组项目</span>
          )}
          <span className="result-context">
            来源 {source === 'curseforge' ? 'CurseForge' : 'Modrinth'}
          </span>
        </div>
        <div className="mods-result-actions">
          {activeTasks.length ? (
            <span className="mods-active-installs">
              <span className="live-badge__dot" />
              {activeTasks.length} 个安装任务进行中
            </span>
          ) : null}
          {projectType === 'mod' && selectedInstance ? (
            <ModUpdateCenter
              instanceId={selectedInstance.id}
              instanceLabel={`${selectedInstance.name} · ${LOADER_LABEL[selectedInstance.loader]} ${selectedInstance.mcVersion}`}
              onChanged={() => void reloadInstalled()}
            />
          ) : null}
        </div>
      </div>

      {loading ? (
        <div className="mods-grid">
          {Array.from({ length: 6 }).map((_, index) => (
            <div className="mod-skeleton" key={index}>
              <Skeleton style={{ width: 56, height: 56, borderRadius: 14 }} />
              <div>
                <Skeleton style={{ width: '45%', height: 16 }} />
                <Skeleton style={{ width: '90%', height: 12, marginTop: 10 }} />
                <Skeleton style={{ width: '75%', height: 12, marginTop: 6 }} />
              </div>
            </div>
          ))}
        </div>
      ) : error ? (
        <InlineNotice
          tone="danger"
          title="模组列表加载失败"
          action={
            <Button
              size="sm"
              variant="secondary"
              icon={<RefreshCw size={14} />}
              onClick={() => void fetchPage(0)}
            >
              重试
            </Button>
          }
        >
          {error}
        </InlineNotice>
      ) : hits.length ? (
        <>
          <div className="mods-grid">
            {hits.map((project) => (
              <ModCard
                key={project.project_id}
                project={project}
                installed={installedIds.has(project.project_id)}
                installing={installingIds.has(project.project_id)}
                canInstall={Boolean(selectedInstance)}
                disabledReason="请先创建一个带加载器的实例"
                onInstall={() => install(project)}
                onOpen={() => void openDetail(project)}
                translate={autoTranslate}
              />
            ))}
          </div>
          <div className="mods-load-more">
            {hits.length < total ? (
              <Button
                variant="secondary"
                loading={loadingMore}
                onClick={() => void fetchPage(offset + PAGE_SIZE)}
              >
                加载更多模组
              </Button>
            ) : (
              <span>已经看到最后了 · 共 {hits.length} 个结果</span>
            )}
          </div>
        </>
      ) : (
        <div className="empty-inline empty-inline--mods">
          <Package size={30} />
          <h4>没有找到匹配的模组</h4>
          <p>试试其它关键词或分类，也可以先清除筛选条件。</p>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setQuery('')
              setCategory('')
              resetAdvancedFilters()
            }}
          >
            清除筛选
          </Button>
        </div>
      )}

      <ModDetailModal
        detail={detail}
        onClose={() => setDetail(null)}
        selectedInstanceId={selectedInstance?.id}
        selectedInstanceName={selectedInstance?.name}
        selectedInstanceVersion={selectedInstance?.mcVersion}
        selectedLoader={
          projectType === 'mod'
            ? selectedInstance
              ? LOADER_LABEL[selectedInstance.loader]
              : '模组'
            : projectType === 'modpack'
              ? '整合包'
              : projectType === 'resourcepack'
                ? '资源包'
                : '光影'
        }
        projectType={projectType}
        autoTranslate={autoTranslate}
        installed={projectType === 'mod' && detail ? installed.find((mod) => mod.projectId === detail.hit.project_id) : undefined}
        installing={Boolean(
          detail?.hit.project_id && installingIds.has(detail.hit.project_id)
        )}
        canInstall={Boolean(selectedInstance)}
        onInstall={(versionId, force) => {
          if (!detail) return
          install(detail.project || detail.hit, versionId, force)
        }}
        onOpenDependency={(projectId) => void openDependency(projectId)}
        onOpenFolder={
          selectedInstance
            ? () => void window.fangjie.openInstanceFolder(selectedInstance.id)
            : undefined
        }
      />
    </div>
  )
}

function ModDetailModal({
  detail,
  onClose,
  selectedInstanceId,
  selectedInstanceName,
  selectedInstanceVersion,
  selectedLoader,
  projectType,
  autoTranslate,
  installed,
  installing,
  canInstall,
  onInstall,
  onOpenFolder,
  onOpenDependency
}: {
  detail: ModDetailState | null
  onClose: () => void
  selectedInstanceId?: string
  selectedInstanceName?: string
  selectedInstanceVersion?: string
  selectedLoader: string
  projectType: ProjectType
  autoTranslate: boolean
  installed?: InstalledMod
  installing: boolean
  canInstall: boolean
  onInstall: (versionId?: string, force?: boolean) => void
  onOpenFolder?: () => void
  onOpenDependency: (projectId: string) => void
}): React.JSX.Element {
  const project = detail?.project
  const versions = detail?.versions || []
  const [selectedVersionId, setSelectedVersionId] = useState('')
  const [dependencies, setDependencies] = useState<DependencyEntry[]>([])
  const [downloadingOnly, setDownloadingOnly] = useState(false)
  const { toast } = useLauncher()

  useEffect(() => {
    setSelectedVersionId('')
  }, [detail?.hit.project_id])

  const selectedVersion = versions.find((version) => version.id === selectedVersionId) || versions[0]
  const selectedInstalled = Boolean(installed && selectedVersion && installed.versionId === selectedVersion.id)
  const primaryFile = selectedVersion?.files.find((file) => file.primary) || selectedVersion?.files[0]

  useEffect(() => {
    let active = true
    const list = selectedVersion?.dependencies || []
    setDependencies(list.map((dependency) => ({ dependency, loading: Boolean(dependency.project_id) })))
    if (!list.length || !selectedInstanceId) return () => { active = false }
    void Promise.all(
      list.map(async (dependency) => {
        if (!dependency.project_id) return
        try {
          const result = await window.fangjie.getModProject(dependency.project_id, selectedInstanceId, 'mod')
          if (!active) return
          setDependencies((current) =>
            current.map((entry) =>
              entry.dependency === dependency
                ? result.ok
                  ? { ...entry, loading: false, project: result.value.project }
                  : { ...entry, loading: false, error: result.error }
                : entry
            )
          )
        } catch (error) {
          if (!active) return
          setDependencies((current) =>
            current.map((entry) =>
              entry.dependency === dependency
                ? { ...entry, loading: false, error: error instanceof Error ? error.message : String(error) }
                : entry
            )
          )
        }
      })
    )
    return () => { active = false }
  }, [selectedVersion?.id, selectedInstanceId, projectType])
  const rawBody = project?.body ? stripMarkdown(project.body) : ''
  const body = autoTranslate ? translateModText(rawBody) : rawBody
  const displayTitle = autoTranslate
    ? translateModTitle(project || detail?.hit || { title: '模组详情' })
    : project?.title || detail?.hit.title || '模组详情'
  const displayDescription = autoTranslate
    ? translateModText(project?.description || detail?.hit.description || '')
    : project?.description || detail?.hit.description
  const paragraphs = body.split(/\n{2,}/).filter(Boolean).slice(0, 8)
  const isCurseForge = project?.source === 'curseforge' || detail?.hit.source === 'curseforge'
  const downloadOnly = async (): Promise<void> => {
    if (!project || !selectedVersion) return
    setDownloadingOnly(true)
    try {
      const result = await window.fangjie.downloadModFile({
        source: isCurseForge ? 'curseforge' : 'modrinth',
        projectId: project.project_id,
        versionId: selectedVersion.id,
        projectType
      })
      if (!result.ok) {
        toast(result.error, 'error')
        return
      }
      toast(`已下载到 ${result.value.path}`, 'success')
    } finally {
      setDownloadingOnly(false)
    }
  }
  const kindPath =
    projectType === 'modpack'
      ? 'modpack'
      : projectType === 'resourcepack'
        ? 'resourcepack'
        : projectType === 'shader'
          ? 'shader'
          : 'mod'
  const externalUrl =
    project?.website_url ||
    (isCurseForge
      ? `https://www.curseforge.com/minecraft/${
          projectType === 'modpack'
            ? 'modpacks'
            : projectType === 'mod'
              ? 'mc-mods'
              : projectType === 'resourcepack'
                ? 'texture-packs'
                : 'shaders'
        }/${project?.slug || detail?.hit.slug}`
      : `https://modrinth.com/${kindPath}/${project?.slug || detail?.hit.slug}`)

  return (
    <Modal
      open={Boolean(detail)}
      onClose={onClose}
      title={displayTitle}
      description={displayDescription}
      size="lg"
      footer={
        <>
          <Button
            variant="ghost"
            icon={<ExternalLink size={15} />}
            onClick={() => window.open(externalUrl, '_blank')}
          >
            打开介绍页面
          </Button>
          {installed && onOpenFolder ? (
            <Button variant="secondary" icon={<FolderOpen size={15} />} onClick={onOpenFolder}>
              打开实例文件夹
            </Button>
          ) : null}
          {projectType === 'mod' || projectType === 'modpack' ? (
            <Button
              variant="secondary"
              icon={<Download size={16} />}
              onClick={() => void downloadOnly()}
              disabled={!selectedVersion || downloadingOnly}
              loading={downloadingOnly}
            >
              {projectType === 'modpack' ? '下载整合包' : '仅下载文件'}
            </Button>
          ) : null}
          {projectType !== 'modpack' ? (
            <Button
              variant={selectedInstalled ? 'secondary' : 'primary'}
              icon={selectedInstalled ? <Check size={16} /> : <Download size={16} />}
              disabled={!canInstall || selectedInstalled || installing || detail?.loading}
              loading={installing}
              onClick={() => onInstall(selectedVersion?.id, Boolean(installed) && !selectedInstalled)}
            >
              {selectedInstalled
                ? '已安装此版本'
                : !canInstall
                  ? '先选择模组实例'
                  : installing
                    ? '正在安装'
                    : installed
                      ? `切换到此版本${selectedVersion ? ` ${selectedVersion.version_number}` : ''}`
                      : projectType === 'mod'
                        ? `安装到${selectedInstanceName ? ` ${selectedInstanceName}` : ''}`
                        : `安装${projectType === 'resourcepack' ? '资源包' : '光影'}${selectedInstanceName ? `到 ${selectedInstanceName}` : ''}`}
            </Button>
          ) : null}
        </>
      }
    >
      {detail?.error ? (
        <InlineNotice tone="danger" title="项目详情加载失败">{detail.error}</InlineNotice>
      ) : null}
      {detail?.loading ? (
        <div className="detail-loading">
          <Skeleton style={{ width: 72, height: 72, borderRadius: 18 }} />
          <div>
            <Skeleton style={{ width: '40%', height: 18 }} />
            <Skeleton style={{ width: '80%', height: 12, marginTop: 10 }} />
            <Skeleton style={{ width: '60%', height: 12, marginTop: 6 }} />
          </div>
        </div>
      ) : (
        <>
          <div className="mod-detail-head">
            {detail?.hit.icon_url ? (
              <img src={detail.hit.icon_url} alt="" />
            ) : (
              <span className="mod-detail-head__fallback"><Package size={26} /></span>
            )}
            <div className="mod-detail-head__meta">
              <div className="detail-hero__tags">
                <Badge tone="accent">{selectedLoader}</Badge>
                <Badge tone="violet">{isCurseForge ? 'CurseForge' : 'Modrinth'}</Badge>
                {(project?.display_categories || detail?.hit.display_categories || [])
                  .filter((item) => !isLoaderTag(item))
                  .slice(0, 2)
                  .map((item) => (
                    <Badge tone="outline" key={item}>{categoryLabel(item)}</Badge>
                  ))}
                {selectedVersion ? <Badge tone="neutral">{selectedVersion.version_type}</Badge> : null}
              </div>
              <div className="mod-detail-stats">
                <span><Download size={13} /> {formatCompactNumber(project?.downloads || detail?.hit.downloads || 0)} 次下载</span>
                <span><Clock3 size={13} /> 更新于 {formatRelative(project?.date_modified || detail?.hit.date_modified)}</span>
              </div>
            </div>
          </div>

          {installed ? (
            <div className="installed-callout">
              <Check size={15} />
              <span>已安装 {installed.versionName || installed.fileName} 到 {selectedInstanceName}</span>
            </div>
          ) : null}

          {paragraphs.length ? (
            <div className="mod-detail-body">
              {paragraphs.map((paragraph, index) => (
                <p key={index}>{paragraph}</p>
              ))}
            </div>
          ) : (
            <p className="muted-copy">这个项目还没有提供详细介绍。</p>
          )}

          {projectType !== 'modpack' && dependencies.length ? (
            <div className="mod-dependency-panel">
              <div className="mod-version-panel__header">
                <div>
                  <h3>前置依赖</h3>
                </div>
                <Badge tone="outline">{dependencies.length} 项</Badge>
              </div>
              <div className="dependency-list">
                {dependencies.map((entry) => {
                  const dependency = entry.dependency
                  const label =
                    dependency.dependency_type === 'required'
                      ? '必需前置'
                      : dependency.dependency_type === 'optional'
                        ? '可选前置'
                        : dependency.dependency_type === 'incompatible'
                          ? '不兼容'
                          : '内置依赖'
                  const name =
                    entry.project?.title ||
                    dependency.file_name ||
                    dependency.project_id ||
                    '未命名前置'
                  return (
                    <div className="dependency-row" key={dependency.project_id || dependency.file_name || dependency.version_id}>
                      <Badge tone={dependency.dependency_type === 'required' ? 'warn' : 'outline'}>{label}</Badge>
                      <div className="dependency-row__body">
                        <strong>{name}</strong>
                        <span>
                          {entry.loading
                            ? '正在读取前置项目信息…'
                            : entry.error
                              ? entry.error
                              : entry.project?.description || dependency.file_name || dependency.project_id || '没有可用的项目 ID'}
                        </span>
                      </div>
                      {dependency.project_id ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          icon={<ExternalLink size={13} />}
                          onClick={() => onOpenDependency(dependency.project_id as string)}
                        >
                          打开
                        </Button>
                      ) : null}
                    </div>
                  )
                })}
              </div>
              <p className="mod-version-panel__hint">必需前置会随安装自动解析并补装；可选与不兼容项需手动判断。</p>
            </div>
          ) : null}
          <div className="mod-version-panel">
            <div className="mod-version-panel__header">
              <div>
                <h3>可用版本</h3>
              </div>
              {selectedInstanceVersion ? (
                <Badge tone="outline">匹配 Minecraft {selectedInstanceVersion}</Badge>
              ) : null}
            </div>
            {versions.length ? (
              <div className="version-list">
                {versions.slice(0, 8).map((version) => (
                  <button
                    type="button"
                    className={classNames('version-list__row', selectedVersion?.id === version.id && 'is-selected')}
                    key={version.id}
                    onClick={() => setSelectedVersionId(version.id)}
                    aria-pressed={selectedVersion?.id === version.id}
                  >
                    <div>
                      <strong>
                        {version.version_number}
                        {selectedVersion?.id === version.id ? <Check size={12} /> : null}
                      </strong>
                      <span>{version.name}</span>
                    </div>
                    <span className="version-list__type">{version.version_type}</span>
                    <span className="version-list__date">{formatDate(version.date_published)}</span>
                    <span className="version-list__size">
                      {formatBytes(version.files.find((file) => file.primary)?.size || 0)}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="muted-copy">当前实例的游戏版本下没有可用版本。</p>
            )}
            {primaryFile ? (
              <p className="mod-version-panel__hint">
                安装所选版本，并自动解析必需的模组前置。安装后仍可在实例详情中停用或移除。
              </p>
            ) : null}
          </div>

        </>
      )}
    </Modal>
  )
}

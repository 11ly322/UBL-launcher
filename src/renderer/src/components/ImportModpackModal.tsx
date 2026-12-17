import { useMemo, useState } from 'react'
import { Boxes, Check } from 'lucide-react'
import type { ModpackImportResult, PickedModpack } from '../../../shared/types'
import { LOADER_LABEL } from '../../../shared/constants'
import { modpackTargetIncompatibility } from '../../../shared/modpack'
import { useLauncher } from '../state/LauncherContext'
import { Badge, Button, InlineNotice, Modal, Select, TextInput } from './ui'
import { classNames } from '../lib/format'

export function ImportModpackModal({
  picked,
  onClose
}: {
  picked: PickedModpack
  onClose: () => void
}): React.JSX.Element {
  const { boot, refresh, openInstance, toast } = useLauncher()
  const info = picked.info
  const isGenericZip = info.format === 'zip'
  const canCreateNew = !isGenericZip
  const compatible = useMemo(
    () =>
      boot.instances.filter((instance) =>
        isGenericZip ? true : !modpackTargetIncompatibility(info, instance)
      ),
    [boot.instances, info, isGenericZip]
  )
  const [targetMode, setTargetMode] = useState<'existing' | 'new'>(
    isGenericZip || compatible.length ? 'existing' : 'new'
  )
  const [targetId, setTargetId] = useState(compatible[0]?.id || '')
  const [newName, setNewName] = useState(info.name)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<ModpackImportResult | null>(null)

  const startImport = async (): Promise<void> => {
    if (busy) return
    if (targetMode === 'existing' && !compatible.some((instance) => instance.id === targetId)) {
      setError('请选择要安装到的实例')
      return
    }
    const name = newName.trim()
    if (targetMode === 'new' && !canCreateNew) {
      setError('普通 ZIP 没有版本清单，请选择已有实例导入')
      return
    }
    if (targetMode === 'new' && !name) {
      setError('请给新实例起个名字')
      return
    }
    setBusy(true)
    setError('')
    const response = await window.fangjie.importPickedModpack({
      importId: picked.importId,
      instanceId: targetMode === 'existing' ? targetId : undefined,
      newInstanceName: targetMode === 'new' ? name : undefined
    })
    setBusy(false)
    if (!response.ok) {
      setError(response.error)
      return
    }
    setResult(response.value)
    await refresh()
    toast('整合包导入完成', 'success')
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="导入整合包"
      description={picked.archiveName}
      size="md"
      dismissible={!busy}
      footer={
        result ? (
          <>
            <Button variant="ghost" onClick={onClose}>
              关闭
            </Button>
            <Button
              variant="primary"
              icon={<Boxes size={16} />}
              onClick={() => {
                openInstance(result.instanceId)
                onClose()
              }}
            >
              查看实例
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose} disabled={busy}>
              取消
            </Button>
            <Button
              variant="primary"
              loading={busy}
              disabled={
                busy ||
                (targetMode === 'existing'
                  ? !compatible.some((instance) => instance.id === targetId)
                  : !canCreateNew || !newName.trim())
              }
              onClick={() => void startImport()}
            >
              开始导入
            </Button>
          </>
        )
      }
    >
      <div className="import-pack">
        <div className="import-pack__summary">
          <div>
            <span>整合包</span>
            <strong>{info.name}</strong>
          </div>
          <div>
            <span>版本</span>
            <strong>{info.version}</strong>
          </div>
          <div>
            <span>Minecraft</span>
            <strong>{isGenericZip ? '由目标实例决定' : info.mcVersion || '未知'}</strong>
          </div>
          <div>
            <span>加载器</span>
            <strong>
              {isGenericZip
                ? '不校验'
                : `${LOADER_LABEL[info.loader] || info.loader}${info.loaderVersion ? ` ${info.loaderVersion}` : ''}`}
            </strong>
          </div>
          <div>
            <span>文件</span>
            <strong>{info.fileCount} 个</strong>
          </div>
          <div>
            <span>{isGenericZip ? '解压文件' : '覆盖文件'}</span>
            <strong>{info.overrideCount} 个</strong>
          </div>
        </div>

        {info.warnings.length ? (
          <InlineNotice tone="warn" title="导入前请注意">
            {info.warnings.join('；')}
          </InlineNotice>
        ) : null}

        {result ? (
          <div className="import-pack__result">
            <span className="import-pack__result-icon">
              <Check size={20} />
            </span>
            <div>
              <strong>导入完成</strong>
              <p>
                {isGenericZip
                  ? `已安装到「${result.instanceName}」：解压 ${result.report.overrides} 个文件`
                  : `已安装到「${result.instanceName}」：下载 ${result.report.downloaded} 个文件，覆盖 ${result.report.overrides} 个文件`}
                {result.report.skipped ? `，跳过 ${result.report.skipped} 个` : ''}。
              </p>
              {result.report.warnings.length ? (
                <ul className="import-pack__warnings">
                  {result.report.warnings.slice(0, 8).map((warning, index) => (
                    <li key={index}>{warning}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          </div>
        ) : (
          <>
            <div className="import-pack__section">
              <h4>安装到</h4>
              <label
                className={classNames(
                  'import-pack__target',
                  targetMode === 'existing' && 'is-active',
                  !compatible.length && 'is-disabled'
                )}
              >
                <input
                  type="radio"
                  name="import-target"
                  checked={targetMode === 'existing'}
                  disabled={!compatible.length || busy}
                  onChange={() => setTargetMode('existing')}
                />
                <span className="import-pack__target-body">
                  <strong>已有实例</strong>
                  <small>
                    {isGenericZip
                      ? compatible.length
                        ? 'ZIP 不包含版本清单，将直接解压到所选实例'
                        : '请先在实例页创建一个实例'
                      : compatible.length
                        ? `找到 ${compatible.length} 个版本和加载器都匹配的实例`
                        : '没有版本和加载器同时匹配的实例'}
                  </small>
                </span>
                <Badge tone="outline">{compatible.length} 个</Badge>
              </label>
              {targetMode === 'existing' && compatible.length ? (
                <Select
                  className="import-pack__select"
                  value={targetId}
                  onChange={(event) => setTargetId(event.target.value)}
                  aria-label="选择目标实例"
                >
                  {compatible.map((instance) => (
                    <option key={instance.id} value={instance.id}>
                      {instance.name} · {LOADER_LABEL[instance.loader]} {instance.mcVersion}
                    </option>
                  ))}
                </Select>
              ) : null}

              {canCreateNew ? (
                <>
                  <label
                    className={classNames(
                      'import-pack__target',
                      targetMode === 'new' && 'is-active'
                    )}
                  >
                    <input
                      type="radio"
                      name="import-target"
                      checked={targetMode === 'new'}
                      disabled={busy}
                      onChange={() => setTargetMode('new')}
                    />
                    <span className="import-pack__target-body">
                      <strong>创建新实例</strong>
                      <small>自动准备 Minecraft {info.mcVersion}、加载器与 Java，再导入文件</small>
                    </span>
                  </label>
                  {targetMode === 'new' ? (
                    <TextInput
                      value={newName}
                      maxLength={32}
                      placeholder="新实例名称"
                      aria-label="新实例名称"
                      onChange={(event) => setNewName(event.target.value)}
                    />
                  ) : null}
                </>
              ) : null}
              {isGenericZip && !compatible.length ? (
                <InlineNotice tone="warn" title="没有可导入的实例">
                  请先在实例页创建一个实例，再回来导入这个 ZIP。
                </InlineNotice>
              ) : null}
            </div>

            {busy ? (
              <InlineNotice tone="info" title="正在导入">
                {targetMode === 'new'
                  ? '正在准备游戏、加载器与 Java，完成后会继续导入整合包文件；首次安装可能较慢。'
                  : isGenericZip
                    ? '正在解压 ZIP 文件并写入实例。'
                    : '正在下载整合包文件并写入实例。'}
              </InlineNotice>
            ) : null}
            {error ? <InlineNotice tone="danger" title="导入失败">{error}</InlineNotice> : null}
          </>
        )}
      </div>
    </Modal>
  )
}

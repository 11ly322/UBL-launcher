import type { LoaderType, ModpackArchiveInfo, ModpackFormat } from './types'

export interface CurseForgeManifestFile {
  projectID?: number
  fileID?: number
  required?: boolean
}

export interface CurseForgeManifest {
  manifestType?: string
  name?: string
  version?: string
  minecraft?: {
    version?: string
    modLoaders?: Array<{ id?: string; primary?: boolean }>
  }
  files?: CurseForgeManifestFile[]
}

export interface ModrinthIndexFile {
  path?: string
  hashes?: { sha1?: string; sha512?: string }
  urls?: string[]
  fileSize?: number
  env?: { client?: string; server?: string }
}

export interface ModrinthIndex {
  formatVersion?: number
  name?: string
  versionId?: string
  dependencies?: Record<string, string>
  files?: ModrinthIndexFile[]
}

export interface ModpackTargetLike {
  mcVersion: string
  loader: LoaderType
  format?: ModpackFormat
}

export interface ModpackInstanceLike {
  mcVersion: string
  loader: LoaderType
}

/**
 * Return a user-facing reason when an existing instance cannot receive the
 * modpack, or null when it is compatible. Vanilla modpacks are allowed on any
 * loader because they do not require a mod loader themselves.
 */
export function modpackTargetIncompatibility(
  pack: ModpackTargetLike,
  instance: ModpackInstanceLike
): string | null {
  if (pack.format === 'zip') return null
  if (!pack.mcVersion) return '整合包缺少 Minecraft 版本信息'
  if (pack.mcVersion !== instance.mcVersion) {
    return `需要 Minecraft ${pack.mcVersion}，当前实例是 ${instance.mcVersion}`
  }
  if (pack.loader !== 'vanilla' && pack.loader !== instance.loader) {
    return `需要 ${pack.loader} 加载器，当前实例是 ${instance.loader}`
  }
  return null
}

const MODPACK_LOADER_KEYS: Array<[string, LoaderType]> = [
  ['fabric-loader', 'fabric'],
  ['quilt-loader', 'quilt'],
  ['neoforge', 'neoforge'],
  ['forge', 'forge']
]

function parseForgeLikeLoader(id?: string): { loader: LoaderType; loaderVersion?: string } {
  if (!id) return { loader: 'vanilla' }
  const match = /^(fabric|quilt|forge|neoforge)[-_](.+)$/i.exec(id.trim())
  if (!match) return { loader: 'vanilla' }
  return {
    loader: match[1].toLowerCase() as LoaderType,
    loaderVersion: match[2] || undefined
  }
}

function loaderFromDependencies(
  dependencies: Record<string, string> | undefined
): { loader: LoaderType; loaderVersion?: string } {
  for (const [key, loader] of MODPACK_LOADER_KEYS) {
    const version = dependencies?.[key]
    if (typeof version === 'string' && version.trim()) {
      return { loader, loaderVersion: version.trim() }
    }
  }
  return { loader: 'vanilla' }
}

/** Parse Modrinth pack metadata without touching the archive or the network. */
export function inspectModrinthIndex(index: ModrinthIndex, overrideCount: number): ModpackArchiveInfo {
  const warnings: string[] = []
  const mcVersion = index.dependencies?.minecraft?.trim() || ''
  if (!mcVersion) warnings.push('整合包缺少 Minecraft 版本信息')
  if ((index.formatVersion ?? 1) !== 1) {
    warnings.push(`未知的 Modrinth 整合包格式版本：${index.formatVersion}`)
  }
  const files = Array.isArray(index.files) ? index.files.filter(Boolean) : []
  const clientFiles = files.filter((file) => file.env?.client !== 'unsupported')
  const missingPath = clientFiles.filter(
    (file) => !file.path || !Array.isArray(file.urls) || !file.urls[0]
  ).length
  if (missingPath) warnings.push(`${missingPath} 个文件缺少路径或下载地址，导入时会跳过`)
  const missingHash = clientFiles.filter((file) => file.path && !file.hashes?.sha1).length
  if (missingHash) warnings.push(`${missingHash} 个文件没有 SHA1，无法校验下载完整性`)

  return {
    format: 'modrinth',
    name: index.name?.trim() || 'Modrinth 整合包',
    version: index.versionId?.trim() || '1.0.0',
    mcVersion,
    ...loaderFromDependencies(index.dependencies),
    fileCount: clientFiles.length,
    overrideCount,
    warnings
  }
}

/** Parse CurseForge pack metadata without touching the archive or the network. */
export function inspectCurseForgeManifest(
  manifest: CurseForgeManifest,
  overrideCount: number
): ModpackArchiveInfo {
  const warnings: string[] = []
  const mcVersion = manifest.minecraft?.version?.trim() || ''
  if (!mcVersion) warnings.push('整合包缺少 Minecraft 版本信息')
  if (manifest.manifestType && manifest.manifestType !== 'minecraftModpack') {
    warnings.push(`未知的 CurseForge 整合包清单类型：${manifest.manifestType}`)
  }
  const modLoaders = manifest.minecraft?.modLoaders || []
  const primary = modLoaders.find((item) => item.primary) || modLoaders[0]
  const files = (manifest.files || []).filter(
    (item) => item.required !== false && item.projectID && item.fileID
  )
  return {
    format: 'curseforge',
    name: manifest.name?.trim() || 'CurseForge 整合包',
    version: manifest.version?.trim() || '1.0.0',
    mcVersion,
    ...parseForgeLikeLoader(primary?.id),
    fileCount: files.length,
    overrideCount,
    warnings
  }
}

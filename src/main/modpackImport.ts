import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { open, readAllEntries, readEntry } from '@xmcl/unzip'
import type { Entry } from 'yauzl'
import type {
  CoreModpackReport,
  Instance,
  ModpackArchiveInfo
} from '../shared/types'
import type { LauncherStore } from './store'
import { safeFileName } from './store'
import { downloadFile } from './modrinth'
import { getCurseForgeFile } from './curseforge'
import {
  inspectCurseForgeManifest,
  inspectModrinthIndex,
  modpackTargetIncompatibility,
  type CurseForgeManifest,
  type ModrinthIndex
} from '../shared/modpack'

const MODPACK_DOWNLOAD_CONCURRENCY = 6

async function mapLimit<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = next
      next += 1
      if (index >= items.length) return
      await worker(items[index])
    }
  })
  await Promise.all(workers)
}

function countOverrides(entries: Entry[]): number {
  return entries.filter((entry) => {
    const name = entry.fileName.replace(/\\/g, '/')
    return (
      !name.endsWith('/') &&
      (name.startsWith('overrides/') || name.startsWith('client-overrides/'))
    )
  }).length
}

async function readManifest<T>(
  zip: Awaited<ReturnType<typeof open>>,
  entry: Entry,
  label: string
): Promise<T> {
  try {
    return JSON.parse((await readEntry(zip, entry)).toString('utf8')) as T
  } catch {
    throw new Error(`${label} 不是有效的 JSON`)
  }
}

/** Read an archive without modifying any instance and return what it targets. */
export async function inspectModpackArchive(archivePath: string): Promise<ModpackArchiveInfo> {
  const zip = await open(archivePath)
  try {
    const entries = await readAllEntries(zip)
    const overrides = countOverrides(entries)
    const modrinthEntry = entries.find((entry) => entry.fileName === 'modrinth.index.json')
    if (modrinthEntry) {
      const index = await readManifest<ModrinthIndex>(zip, modrinthEntry, 'modrinth.index.json')
      return inspectModrinthIndex(index, overrides)
    }
    const curseForgeEntry = entries.find((entry) => entry.fileName === 'manifest.json')
    if (curseForgeEntry) {
      const manifest = await readManifest<CurseForgeManifest>(zip, curseForgeEntry, 'manifest.json')
      return inspectCurseForgeManifest(manifest, overrides)
    }
    return inspectGenericZip(entries, archivePath)
  } finally {
    zip.close()
  }
}

function zipEntryName(entry: Entry): string {
  return entry.fileName.replace(/\\/g, '/')
}

function isJunkZipName(name: string): boolean {
  return (
    name.startsWith('__MACOSX/') ||
    name.includes('/__MACOSX/') ||
    name === '.DS_Store' ||
    name.endsWith('/.DS_Store')
  )
}

function zipFileNames(entries: Entry[]): string[] {
  return entries
    .map(zipEntryName)
    .filter((name) => Boolean(name) && !name.endsWith('/') && !isJunkZipName(name))
}

function zipContentPrefix(entries: Entry[]): string {
  const names = zipFileNames(entries)
  if (!names.length) return ''
  if (names.some((name) => !name.includes('/'))) return ''
  const first = names[0].split('/')[0]
  if (!first) return ''
  return names.every((name) => name.split('/')[0] === first) ? `${first}/` : ''
}

function inspectGenericZip(entries: Entry[], archivePath: string): ModpackArchiveInfo {
  const prefix = zipContentPrefix(entries)
  const files = zipFileNames(entries).map((name) =>
    prefix && name.startsWith(prefix) ? name.slice(prefix.length) : name
  )
  return {
    format: 'zip',
    name: basename(archivePath).replace(/\.zip$/i, '') || 'ZIP 整合包',
    version: '本地 ZIP',
    mcVersion: '',
    loader: 'vanilla',
    fileCount: files.length,
    overrideCount: files.length,
    warnings: [
      '普通 ZIP 没有整合包清单，无法自动判断 Minecraft 版本与加载器；请选择已有实例导入。'
    ]
  }
}

function ensureCompatible(info: ModpackArchiveInfo, instance: Instance): void {
  const reason = modpackTargetIncompatibility(info, instance)
  if (reason) throw new Error(`整合包与当前实例不兼容：${reason}`)
}

function isInside(root: string, target: string): boolean {
  const base = resolve(root)
  const full = resolve(target)
  return full === base || full.startsWith(`${base}${sep}`)
}

function safeRelativePath(raw: string): string | null {
  const normalized = raw.replace(/\\/g, '/')
  if (!normalized || normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) return null
  const parts = normalized.split('/')
  if (parts.some((part) => !part || part === '.' || part === '..')) return null
  return parts.join('/')
}

function archiveDestination(
  gameDir: string,
  relative: string
): string | null {
  const safe = safeRelativePath(relative)
  if (!safe) return null
  const destination = join(gameDir, ...safe.split('/'))
  return isInside(gameDir, destination) ? destination : null
}

async function applyOverrides(
  zip: Awaited<ReturnType<typeof open>>,
  entries: Entry[],
  gameDir: string,
  warnings: string[]
): Promise<number> {
  let overrides = 0
  for (const entry of entries) {
    const name = entry.fileName.replace(/\\/g, '/')
    const prefix = ['overrides/', 'client-overrides/'].find((item) => name.startsWith(item))
    if (!prefix || name.endsWith('/')) continue
    const destination = archiveDestination(gameDir, name.slice(prefix.length))
    if (!destination) {
      warnings.push('已跳过越界的 overrides 路径：' + entry.fileName)
      continue
    }
    mkdirSync(dirname(destination), { recursive: true })
    writeFileSync(destination, await readEntry(zip, entry))
    overrides += 1
  }
  return overrides
}

/** Import a Modrinth `.mrpack` into an existing matching instance. */
export async function importModrinthMrpack(options: {
  store: LauncherStore
  instance: Instance
  archivePath: string
}): Promise<CoreModpackReport> {
  const { store, instance, archivePath } = options
  const zip = await open(archivePath)
  try {
    const entries = await readAllEntries(zip)
    const indexEntry = entries.find((entry) => entry.fileName === 'modrinth.index.json')
    if (!indexEntry) throw new Error('整合包缺少 modrinth.index.json')
    const index = await readManifest<ModrinthIndex>(zip, indexEntry, 'modrinth.index.json')
    if ((index.formatVersion ?? 1) !== 1) {
      throw new Error(`不支持的 Modrinth 整合包格式版本：${index.formatVersion}`)
    }
    const info = inspectModrinthIndex(index, countOverrides(entries))
    ensureCompatible(info, instance)
    const gameDir = store.ensureInstanceFolders(instance)
    let downloaded = 0
    let skipped = 0
    const warnings: string[] = []
    const tasks: Array<{
      path: string
      destination: string
      url: string
      expectedSha1?: string
      expectedSize?: number
    }> = []
    const planned = new Set<string>()
    for (const file of index.files || []) {
      if (!file || file.env?.client === 'unsupported') continue
      if (!file.path || !Array.isArray(file.urls) || !file.urls[0]) {
        warnings.push('跳过缺少路径或下载地址的文件：' + (file.path || '未命名文件'))
        continue
      }
      const destination = archiveDestination(gameDir, file.path)
      if (!destination) {
        warnings.push('已跳过越界的整合包路径：' + file.path)
        continue
      }
      if (existsSync(destination) || planned.has(destination)) {
        skipped += 1
        continue
      }
      planned.add(destination)
      mkdirSync(dirname(destination), { recursive: true })
      tasks.push({
        path: file.path,
        destination,
        url: file.urls[0],
        expectedSha1: file.hashes?.sha1,
        expectedSize: file.fileSize || undefined
      })
    }
    await mapLimit(tasks, MODPACK_DOWNLOAD_CONCURRENCY, async (task) => {
      try {
        await downloadFile({
          url: task.url,
          destination: task.destination,
          expectedSha1: task.expectedSha1,
          expectedSize: task.expectedSize,
          signal: new AbortController().signal,
          onChunk: () => undefined
        })
        downloaded += 1
      } catch (error) {
        warnings.push(
          (task.path || '文件') + ': ' + (error instanceof Error ? error.message : String(error))
        )
      }
    })
    const overrides = await applyOverrides(zip, entries, gameDir, warnings)
    return {
      name: info.name,
      version: info.version,
      downloaded,
      overrides,
      skipped,
      warnings
    }
  } finally {
    zip.close()
  }
}

/** Import a CurseForge `.zip` modpack into an existing matching instance. */
export async function importCurseForgeZip(options: {
  store: LauncherStore
  instance: Instance
  archivePath: string
}): Promise<CoreModpackReport> {
  const { store, instance, archivePath } = options
  const zip = await open(archivePath)
  try {
    const entries = await readAllEntries(zip)
    const manifestEntry = entries.find((entry) => entry.fileName === 'manifest.json')
    if (!manifestEntry) throw new Error('整合包缺少 manifest.json')
    const manifest = await readManifest<CurseForgeManifest>(zip, manifestEntry, 'manifest.json')
    const info = inspectCurseForgeManifest(manifest, countOverrides(entries))
    ensureCompatible(info, instance)
    const gameDir = store.ensureInstanceFolders(instance)
    const modsDir = join(gameDir, 'mods')
    mkdirSync(modsDir, { recursive: true })
    let downloaded = 0
    let skipped = 0
    const warnings: string[] = []
    const items = (manifest.files || []).filter((item) => item.projectID && item.fileID)
    for (const item of items) {
      if (item.required === false) skipped += 1
    }
    const planned = new Set<string>()
    await mapLimit(
      items.filter((item) => item.required !== false),
      MODPACK_DOWNLOAD_CONCURRENCY,
      async (item) => {
        try {
          if (!item.projectID || !item.fileID) return
          const file = await getCurseForgeFile(item.projectID, item.fileID)
          const destination = join(modsDir, safeFileName(file.fileName))
          if (existsSync(destination) || planned.has(destination)) {
            skipped += 1
            return
          }
          planned.add(destination)
          await downloadFile({
            url: file.url,
            destination,
            expectedSha1: file.sha1,
            expectedSize: file.size || undefined,
            signal: new AbortController().signal,
            onChunk: () => undefined
          })
          downloaded += 1
        } catch (error) {
          warnings.push(
            'project ' + item.projectID + '/' + item.fileID + ': ' +
            (error instanceof Error ? error.message : String(error))
          )
        }
      }
    )
    const overrides = await applyOverrides(zip, entries, gameDir, warnings)
    return {
      name: info.name,
      version: info.version,
      downloaded,
      overrides,
      skipped,
      warnings
    }
  } finally {
    zip.close()
  }
}

/**
 * Import a plain ZIP (mods/, config/, resourcepacks/ ...) directly into an
 * existing instance. This format has no manifest, so no version/loader checks
 * can be made here; the UI restricts it to explicitly chosen existing targets.
 */
export async function importGenericZip(options: {
  store: LauncherStore
  instance: Instance
  archivePath: string
}): Promise<CoreModpackReport> {
  const { store, instance, archivePath } = options
  const zip = await open(archivePath)
  try {
    const entries = await readAllEntries(zip)
    const prefix = zipContentPrefix(entries)
    const gameDir = store.ensureInstanceFolders(instance)
    let overrides = 0
    let skipped = 0
    const warnings: string[] = []
    for (const entry of entries) {
      const name = zipEntryName(entry)
      if (!name || name.endsWith('/') || isJunkZipName(name)) continue
      const relative = prefix && name.startsWith(prefix) ? name.slice(prefix.length) : name
      const destination = archiveDestination(gameDir, relative)
      if (!destination) {
        warnings.push('已跳过越界路径：' + entry.fileName)
        skipped += 1
        continue
      }
      if (relative.startsWith('saves/') && existsSync(destination)) {
        warnings.push('已跳过已存在的存档：' + relative)
        skipped += 1
        continue
      }
      mkdirSync(dirname(destination), { recursive: true })
      writeFileSync(destination, await readEntry(zip, entry))
      overrides += 1
    }
    return {
      name: basename(archivePath).replace(/\.zip$/i, '') || 'ZIP 整合包',
      version: '本地 ZIP',
      downloaded: 0,
      overrides,
      skipped,
      warnings
    }
  } finally {
    zip.close()
  }
}

/** Inspect an archive, verify the target and dispatch to the right importer. */
export async function importModpackArchive(options: {
  store: LauncherStore
  instance: Instance
  archivePath: string
}): Promise<CoreModpackReport> {
  const info = await inspectModpackArchive(options.archivePath)
  ensureCompatible(info, options.instance)
  if (info.format === 'zip') return importGenericZip(options)
  return info.format === 'modrinth'
    ? importModrinthMrpack(options)
    : importCurseForgeZip(options)
}

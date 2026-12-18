import { createHash, randomBytes } from 'node:crypto'
import { createReadStream, createWriteStream, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { once } from 'node:events'
import { open as openFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { computeDownloadRanges } from '../shared/downloadRanges'
import { isOffline } from './networkPolicy'
import { withNetworkSlot } from './networkQueue'

export interface DownloadRequest {
  url: string
  destination: string
  expectedSha1?: string
  expectedSha256?: string
  expectedSize?: number
  signal?: AbortSignal
  headers?: Record<string, string>
  onChunk?: (bytes: number) => void
  onProgress?: (received: number, total: number) => void
}

export interface JsonRequest {
  url: string
  headers?: Record<string, string>
  signal?: AbortSignal
}

type ElectronNet = typeof import('electron').net

const SEGMENT_THRESHOLD = 2 * 1024 * 1024
const SEGMENT_CONCURRENCY = 16
const SEGMENT_RETRIES = 2

/**
 * Node's bundled CA store does not include corporate/user root certificates.
 * In Electron the Chromium network stack does, so use it as a TLS fallback
 * instead of surfacing the opaque `fetch failed` error to the updater.
 */
function electronNet(): ElectronNet | null {
  if (!process.versions.electron) return null
  try {
    const electron = require('electron') as typeof import('electron')
    return electron.net ?? null
  } catch {
    return null
  }
}

function isCertificateError(error: unknown): boolean {
  const cause = (error as { cause?: { code?: string } } | null)?.cause
  switch (cause?.code) {
    case 'UNABLE_TO_VERIFY_LEAF_SIGNATURE':
    case 'SELF_SIGNED_CERT_IN_CHAIN':
    case 'DEPTH_ZERO_SELF_SIGNED_CERT':
    case 'CERT_HAS_EXPIRED':
    case 'ERR_TLS_CERT_ALTNAME_INVALID':
      return true
    default:
      return false
  }
}

export async function requestResponse(url: string, init?: RequestInit): Promise<Response> {
  assertNetworkAllowed()
  return withNetworkSlot(async () => {
    try {
      return await fetch(url, init)
    } catch (error) {
      const net = electronNet()
      if (!net || !isCertificateError(error)) throw error
      return net.fetch(url, init)
    }
  })
}

function assertNetworkAllowed(): void {
  if (isOffline()) throw new Error('离线模式已开启，已阻止网络请求')
}

export async function fetchJson<T>(request: JsonRequest): Promise<T> {
  assertNetworkAllowed()
  const response = await requestResponse(request.url, {
    headers: request.headers,
    signal: request.signal,
    redirect: 'follow'
  })
  if (!response.ok) throw new Error(`HTTP ${response.status} from ${request.url}`)
  return (await response.json()) as T
}

function isReplaceConflict(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code
  return code === 'EEXIST' || code === 'EPERM' || code === 'ENOTEMPTY' || code === 'EACCES'
}

/**
 * A unique staging name means an interrupted download can never block the next
 * attempt. Windows antivirus/indexers can briefly lock a just-closed `.part`
 * file, so cleanup must also stay best-effort and must not replace the real
 * download error with EPERM.
 */
function temporaryPath(destination: string): string {
  return join(
    dirname(destination),
    `.${basename(destination)}.part-${process.pid}-${Date.now()}-${randomBytes(4).toString('hex')}`
  )
}

function safeRemove(path: string): void {
  try {
    rmSync(path, { force: true })
  } catch {
    /* locked by antivirus or another process; a later retry can remove it */
  }
}

function commitDownloadedFile(temporary: string, destination: string): void {
  try {
    renameSync(temporary, destination)
    return
  } catch (error) {
    if (!isReplaceConflict(error)) throw error
  }

  const displaced = `${destination}.replace-${process.pid}`
  safeRemove(displaced)
  let movedAside = false
  try {
    renameSync(destination, displaced)
    movedAside = true
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code !== 'ENOENT') throw error
  }

  try {
    renameSync(temporary, destination)
  } catch (error) {
    if (movedAside) {
      try {
        renameSync(displaced, destination)
      } catch {
        /* best effort restore; the original error is more useful */
      }
    }
    throw error
  }
  if (movedAside) safeRemove(displaced)
}

function abortError(): DOMException {
  return new DOMException('Aborted', 'AbortError')
}

function rangeHeaders(
  headers: Record<string, string> | undefined,
  range: string
): Record<string, string> {
  return {
    ...(headers || {}),
    Range: range,
    'Accept-Encoding': headers?.['Accept-Encoding'] ?? 'identity'
  }
}

function parseContentRange(
  value: string | null
): { start: number; end: number; total: number } | null {
  if (!value) return null
  const match = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(value.trim())
  if (!match) return null
  const start = Number(match[1])
  const end = Number(match[2])
  const total = match[3] === '*' ? -1 : Number(match[3])
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null
  if (total >= 0 && (!Number.isFinite(total) || total <= end)) return null
  return { start, end, total }
}

async function verifyDownloadedFile(path: string, request: DownloadRequest): Promise<void> {
  const size = statSync(path).size
  if (request.expectedSize && size !== request.expectedSize) {
    throw new Error(`文件大小不匹配：期望 ${request.expectedSize}，实际 ${size}`)
  }
  if (!request.expectedSha1 && !request.expectedSha256) return
  const sha1 = request.expectedSha1 ? createHash('sha1') : null
  const sha256 = request.expectedSha256 ? createHash('sha256') : null
  for await (const chunk of createReadStream(path)) {
    sha1?.update(chunk)
    sha256?.update(chunk)
  }
  if (sha1 && sha1.digest('hex') !== request.expectedSha1?.toLowerCase()) {
    throw new Error('文件 SHA1 校验失败')
  }
  if (sha256 && sha256.digest('hex') !== request.expectedSha256?.toLowerCase()) {
    throw new Error('文件 SHA256 校验失败')
  }
}

/**
 * Ask for one byte with a Range header. A 206 response tells us both that
 * segmented requests are supported and what the full size is; anything else
 * falls back to the original single-stream path.
 */
async function probeRangeSupport(request: DownloadRequest): Promise<number | null> {
  const expected = request.expectedSize
  if (!expected || expected <= SEGMENT_THRESHOLD) return null
  try {
    const response = await requestResponse(request.url, {
      headers: rangeHeaders(request.headers, 'bytes=0-0'),
      signal: request.signal,
      redirect: 'follow'
    })
    const range = parseContentRange(response.headers.get('content-range'))
    await response.body?.cancel().catch(() => undefined)
    if (response.status !== 206 || !range) return null
    if (range.total <= SEGMENT_THRESHOLD || range.total !== expected) return null
    return range.total
  } catch (error) {
    if (request.signal?.aborted) throw abortError()
    return null
  }
}

/**
 * Single-stream fallback. Kept intact for servers that ignore Range headers and
 * for small files where multi-request overhead is not worth it.
 */
async function downloadSingle(request: DownloadRequest, temporary: string): Promise<void> {
  let stream: ReturnType<typeof createWriteStream> | undefined
  try {
    const response = await requestResponse(request.url, {
      headers: request.headers,
      signal: request.signal,
      redirect: 'follow'
    })
    if (!response.ok || !response.body) {
      throw new Error(`下载失败（HTTP ${response.status}）`)
    }
    const sha1 = createHash('sha1')
    const sha256 = createHash('sha256')
    const declaredLength = Number(response.headers.get('content-length')) || 0
    const expectedTotal = request.expectedSize || declaredLength || 0
    let total = 0
    request.onProgress?.(0, expectedTotal)
    stream = createWriteStream(temporary)
    const reader = Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0])
    for await (const chunk of reader) {
      if (request.signal?.aborted) throw abortError()
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
      sha1.update(buffer)
      sha256.update(buffer)
      total += buffer.length
      if (!stream.write(buffer)) await once(stream, 'drain')
      request.onChunk?.(buffer.length)
      request.onProgress?.(total, expectedTotal || total)
    }
    stream.end()
    await once(stream, 'finish')
    stream = undefined
    request.onProgress?.(total, expectedTotal || total)
    if (request.expectedSize && total !== request.expectedSize) {
      throw new Error(`文件大小不匹配：期望 ${request.expectedSize}，实际 ${total}`)
    }
    if (request.expectedSha1 && sha1.digest('hex') !== request.expectedSha1.toLowerCase()) {
      throw new Error('文件 SHA1 校验失败')
    }
    if (request.expectedSha256 && sha256.digest('hex') !== request.expectedSha256.toLowerCase()) {
      throw new Error('文件 SHA256 校验失败')
    }
  } finally {
    if (stream) {
      stream.destroy()
      if (!stream.closed) await once(stream, 'close').catch(() => undefined)
    }
  }
}

/**
 * Download one file using several parallel byte ranges. Progress is reported
 * as net bytes written so a failed range can be retried without permanently
 * inflating the caller's progress counter. If all retries fail, the caller
 * falls back to a single stream.
 */
async function downloadSegmented(
  request: DownloadRequest,
  temporary: string,
  total: number
): Promise<void> {
  const ranges = computeDownloadRanges(total, {
    threshold: SEGMENT_THRESHOLD,
    concurrency: SEGMENT_CONCURRENCY
  })
  const handle = await openFile(temporary, 'w+')
  const inner = new AbortController()
  const signal = request.signal
    ? AbortSignal.any([request.signal, inner.signal])
    : inner.signal
  const progress = ranges.map(() => 0)
  let reported = 0

  const updateProgress = (index: number, bytes: number): void => {
    progress[index] = bytes
    const aggregate = progress.reduce((sum, value) => sum + value, 0)
    const delta = aggregate - reported
    if (delta === 0) return
    reported = aggregate
    request.onChunk?.(delta)
    request.onProgress?.(aggregate, total)
  }

  try {
    await handle.truncate(total)
    request.onProgress?.(0, total)
    const results = await Promise.allSettled(
      ranges.map(async (range, index) => {
        const expectedLength = range.end - range.start + 1
        for (let attempt = 0; ; attempt += 1) {
          try {
            const response = await requestResponse(request.url, {
              headers: rangeHeaders(
                request.headers,
                `bytes=${range.start}-${range.end}`
              ),
              signal,
              redirect: 'follow'
            })
            if (response.status !== 206 || !response.body) {
              await response.body?.cancel().catch(() => undefined)
              throw new Error(`分段下载失败（HTTP ${response.status}）`)
            }
            const contentRange = parseContentRange(response.headers.get('content-range'))
            if (contentRange && contentRange.start !== range.start) {
              throw new Error('服务器返回的分段范围不匹配')
            }
            const reader = Readable.fromWeb(
              response.body as Parameters<typeof Readable.fromWeb>[0]
            )
            let written = 0
            for await (const chunk of reader) {
              if (signal.aborted) throw abortError()
              const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
              if (written + buffer.length > expectedLength) {
                throw new Error('服务器返回的分段数据超过预期长度')
              }
              const result = await handle.write(buffer, 0, buffer.length, range.start + written)
              if (result.bytesWritten !== buffer.length) {
                throw new Error('分段写入不完整')
              }
              written += buffer.length
              updateProgress(index, written)
            }
            if (written !== expectedLength) {
              throw new Error(`分段下载不完整：期望 ${expectedLength}，实际 ${written}`)
            }
            return
          } catch (error) {
            if (request.signal?.aborted) throw abortError()
            if (inner.signal.aborted) throw error
            if (attempt >= SEGMENT_RETRIES) {
              inner.abort()
              throw error
            }
            updateProgress(index, 0)
            await new Promise((resolve) => setTimeout(resolve, 350 * (attempt + 1)))
          }
        }
      })
    )
    const failure = results.find(
      (result): result is PromiseRejectedResult => result.status === 'rejected'
    )
    if (failure) {
      if (request.signal?.aborted) throw abortError()
      if (reported > 0) request.onChunk?.(-reported)
      request.onProgress?.(0, total)
      throw failure.reason instanceof Error
        ? failure.reason
        : new Error(String(failure.reason))
    }
    if (reported !== total) {
      if (reported > 0) request.onChunk?.(-reported)
      request.onProgress?.(0, total)
      throw new Error('分段下载未覆盖完整文件')
    }
    request.onProgress?.(total, total)
  } finally {
    await handle.close().catch(() => undefined)
  }
}

/**
 * Download with parallel byte ranges for large files that advertise Range
 * support, with transparent fallback to one stream. Works for Modrinth,
 * CurseForge, assets, modpacks, skins and the updater. Proxy/IPv4 behavior
 * comes from the global undici dispatcher configured at startup.
 */
export async function downloadToFile(request: DownloadRequest): Promise<void> {
  assertNetworkAllowed()
  const temporary = temporaryPath(request.destination)
  mkdirSync(dirname(request.destination), { recursive: true })
  try {
    const total = await probeRangeSupport(request)
    let segmented = false
    if (total) {
      try {
        await downloadSegmented(request, temporary, total)
        segmented = true
      } catch {
        if (request.signal?.aborted) throw abortError()
        safeRemove(temporary)
      }
    }
    if (segmented) {
      await verifyDownloadedFile(temporary, request)
    } else {
      await downloadSingle(request, temporary)
    }
    commitDownloadedFile(temporary, request.destination)
  } catch (error) {
    safeRemove(temporary)
    if (request.signal?.aborted) throw abortError()
    throw error
  }
}

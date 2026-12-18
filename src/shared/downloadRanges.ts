export interface DownloadRange {
  /** Inclusive byte offset. */
  start: number
  /** Inclusive byte offset. */
  end: number
}

export interface DownloadRangeOptions {
  /** Files at or below this size are not split. */
  threshold?: number
  /** Upper bound on the number of parallel byte ranges. */
  concurrency?: number
}

/**
 * Split a byte range for parallel downloads. Ranges use inclusive HTTP byte
 * offsets (`Range: bytes=start-end`) and cover the file exactly once.
 */
export function computeDownloadRanges(
  total: number,
  options: DownloadRangeOptions = {}
): DownloadRange[] {
  if (!Number.isFinite(total) || total <= 0) return []
  const threshold = Math.max(1, Math.floor(options.threshold ?? 4 * 1024 * 1024))
  const concurrency = Math.max(1, Math.min(16, Math.floor(options.concurrency ?? 4)))
  if (total <= threshold || concurrency <= 1) {
    return [{ start: 0, end: total - 1 }]
  }
  const count = Math.min(concurrency, Math.ceil(total / threshold))
  const base = Math.floor(total / count)
  const remainder = total - base * count
  const ranges: DownloadRange[] = []
  let start = 0
  for (let index = 0; index < count; index += 1) {
    const length = base + (index < remainder ? 1 : 0)
    if (length <= 0) continue
    ranges.push({ start, end: start + length - 1 })
    start += length
  }
  return ranges
}

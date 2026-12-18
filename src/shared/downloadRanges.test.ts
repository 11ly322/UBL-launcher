import { describe, expect, it } from 'vitest'
import { computeDownloadRanges } from './downloadRanges'

function covered(ranges: ReturnType<typeof computeDownloadRanges>, total: number): void {
  expect(ranges.length).toBeGreaterThan(0)
  expect(ranges[0].start).toBe(0)
  expect(ranges[ranges.length - 1].end).toBe(total - 1)
  for (let index = 1; index < ranges.length; index += 1) {
    expect(ranges[index].start).toBe(ranges[index - 1].end + 1)
  }
}

describe('parallel download ranges', () => {
  it('keeps small files in one range', () => {
    expect(computeDownloadRanges(1024, { threshold: 4096, concurrency: 4 })).toEqual([
      { start: 0, end: 1023 }
    ])
  })

  it('splits a large file into contiguous non-overlapping ranges', () => {
    const total = 100 * 1024 * 1024
    const ranges = computeDownloadRanges(total, { threshold: 4 * 1024 * 1024, concurrency: 4 })
    expect(ranges).toHaveLength(4)
    covered(ranges, total)
    for (const range of ranges) {
      expect(range.end).toBeGreaterThanOrEqual(range.start)
    }
  })

  it('grows the number of ranges with the file size', () => {
    const small = computeDownloadRanges(10 * 1024 * 1024, { threshold: 4 * 1024 * 1024, concurrency: 4 })
    const large = computeDownloadRanges(64 * 1024 * 1024, { threshold: 4 * 1024 * 1024, concurrency: 4 })
    expect(small).toHaveLength(3)
    expect(large).toHaveLength(4)
    covered(small, 10 * 1024 * 1024)
    covered(large, 64 * 1024 * 1024)
  })

  it('handles empty files without producing invalid ranges', () => {
    expect(computeDownloadRanges(0)).toEqual([])
  })
})

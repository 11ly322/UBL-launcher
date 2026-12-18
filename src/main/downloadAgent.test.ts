import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { getVersion: () => '0.0.20' }
}))

import { xmclDownloadAgent } from './downloadAgent'

describe('xmcl download agent', () => {
  it('splits large files into multiple parallel ranges', () => {
    const policy = (xmclDownloadAgent as {
      rangePolicy: { computeRanges(total: number): Array<{ start: number; end: number }> }
    }).rangePolicy
    const ranges = policy.computeRanges(4 * 1024 * 1024 + 1)
    expect(ranges.length).toBeGreaterThan(1)
    expect(ranges[0].start).toBe(0)
    expect(ranges[ranges.length - 1].end).toBe(4 * 1024 * 1024)
  })

  it('uses up to sixteen ranges for very large files', () => {
    const policy = (xmclDownloadAgent as {
      rangePolicy: { computeRanges(total: number): Array<{ start: number; end: number }> }
    }).rangePolicy
    const ranges = policy.computeRanges(64 * 1024 * 1024)
    expect(ranges).toHaveLength(16)
    expect(ranges[ranges.length - 1].end).toBe(64 * 1024 * 1024 - 1)
  })

  it('keeps small files single-stream', () => {
    const policy = (xmclDownloadAgent as {
      rangePolicy: { computeRanges(total: number): Array<{ start: number; end: number }> }
    }).rangePolicy
    expect(policy.computeRanges(1024)).toEqual([{ start: 0, end: 1023 }])
  })
})

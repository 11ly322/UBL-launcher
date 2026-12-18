import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { downloadToFile } from './downloadSource'
import { setOffline } from './networkPolicy'

const servers: Array<ReturnType<typeof createServer>> = []

afterEach(() => {
  setOffline(false)
  while (servers.length) servers.pop()?.close()
})

const payload = Buffer.alloc(5 * 1024 * 1024 + 123, 0x5a)
const sha1 = createHash('sha1').update(payload).digest('hex')

function startRangeServer(acceptRanges: boolean): {
  url: () => string
  ready: Promise<void>
  ranges: string[]
  fullRequests: () => number
} {
  const ranges: string[] = []
  let full = 0
  const server = createServer((request, response) => {
    const range = typeof request.headers.range === 'string' ? request.headers.range : undefined
    if (acceptRanges && range) {
      ranges.push(range)
      const match = /^bytes=(\d+)-(\d+)$/.exec(range)
      const start = match ? Number(match[1]) : 0
      const end = match ? Math.min(Number(match[2]), payload.length - 1) : payload.length - 1
      response.writeHead(206, {
        'content-type': 'application/octet-stream',
        'accept-ranges': 'bytes',
        'content-range': `bytes ${start}-${end}/${payload.length}`,
        'content-length': String(end - start + 1)
      })
      response.end(payload.subarray(start, end + 1))
      return
    }
    full += 1
    response.writeHead(200, {
      'content-type': 'application/octet-stream',
      'content-length': String(payload.length)
    })
    response.end(payload)
  })
  servers.push(server)
  const ready = new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    url: () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      return `http://127.0.0.1:${port}/large.bin`
    },
    ready,
    ranges,
    fullRequests: () => full
  }
}

describe('parallel download', () => {
  it('downloads a large file with several byte ranges', async () => {
    const server = startRangeServer(true)
    const directory = mkdtempSync(join(tmpdir(), 'ubl-parallel-download-'))
    try {
      const destination = join(directory, 'large.bin')
      await server.ready
      const progress: number[] = []
      await downloadToFile({
        url: server.url(),
        destination,
        expectedSize: payload.length,
        expectedSha1: sha1,
        onProgress: (received) => progress.push(received)
      })
      expect(readFileSync(destination).equals(payload)).toBe(true)
      const segmentRequests = server.ranges.filter((range) => range !== 'bytes=0-0')
      expect(segmentRequests.length).toBeGreaterThanOrEqual(2)
      expect(progress[progress.length - 1]).toBe(payload.length)
      expect(readdirSync(directory).filter((name) => name.includes('.part-'))).toEqual([])
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('falls back to a single stream when ranges are ignored', async () => {
    const server = startRangeServer(false)
    const directory = mkdtempSync(join(tmpdir(), 'ubl-parallel-fallback-'))
    try {
      const destination = join(directory, 'large.bin')
      await server.ready
      await downloadToFile({
        url: server.url(),
        destination,
        expectedSize: payload.length,
        expectedSha1: sha1
      })
      expect(readFileSync(destination).equals(payload)).toBe(true)
      expect(server.fullRequests()).toBeGreaterThanOrEqual(2)
      expect(readdirSync(directory).filter((name) => name.includes('.part-'))).toEqual([])
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })
})

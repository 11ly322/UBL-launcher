// UBL download benchmark: per-file Range concurrency / split threshold / dual-file.
// Read-only against the repo; result JSON files go to the current directory.
//
// Run with:
//   node --expose-gc scripts/download-bench.mjs
//
// Uses Node 22 native fetch with the same undici Agent options as
// src/main/downloadAgent.ts (connections:64, bodyTimeout etc.), imported from
// the repo's node_modules. Every measured run gets a fresh Agent so socket
// counts are per-run.

import { pathToFileURL } from 'node:url'
import { setDefaultResultOrder } from 'node:dns'
import { subscribe } from 'node:diagnostics_channel'
import { writeFileSync, readFileSync, existsSync } from 'node:fs'
import { cpus, totalmem, platform, release } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const MIB = 1024 * 1024
const REPEATS = Number(process.env.BENCH_REPEATS || 3)
const CHUNK_TIMEOUT_MS = 60_000
const RUN_TIMEOUT_MS = 150_000
const RETRIES = 2 // same as UBL SEGMENT_RETRIES / PCL2 MaxTryAgainOnFailure
const UNDICI_PATH =
  process.env.UBL_UNDICI || join(HERE, '..', 'node_modules', 'undici', 'index.js')

const { Agent, setGlobalDispatcher } = await import(pathToFileURL(UNDICI_PATH).href)
setDefaultResultOrder('ipv4first')

const FILES = {
  modules: {
    // Java runtime modules blob, 62,149,462 bytes (verified with Range probe)
    url: 'https://piston-data.mojang.com/v1/objects/e66b18350272dd8d2f14ded1b489e4aa795b07b5/modules',
    size: 62_149_462,
    label: 'Java runtime modules'
  },
  client: {
    // Mojang client.jar 26.4.1 (the 42.6 MB object used by earlier UBL probes),
    // 42,629,497 bytes. NOTE: 1.21.10 in version_manifest_v2 is a different
    // object: 30,592,168 bytes, sha1 d3bdf582a7fa723ce199f3665588dcfe6bf9aca8.
    url: 'https://piston-data.mojang.com/v1/objects/c51ee711a01fe08367403248f57ab6be85b372ac/client.jar',
    size: 42_629_497,
    label: 'Mojang client.jar (26.4.1)'
  }
}

// ---- config matrix ---------------------------------------------------------
// 1..16 reproduces computeDownloadRanges() exactly. >16 deliberately bypasses
// the hard Math.min(16, ...) clamp to measure hypothetical headroom.
const sweep = [1, 2, 4, 8, 12, 16, 24, 32].map((concurrency) => ({
  id: `sweep-c${concurrency}-t2`,
  kind: 'sweep',
  label:
    concurrency === 4
      ? 'single file c=4, t=2MiB (PCL2 CE equivalent)'
      : concurrency === 16
        ? 'single file c=16, t=2MiB (UBL current)'
        : `single file c=${concurrency}, t=2MiB`,
  files: [{ file: 'modules', concurrency, threshold: 2 * MIB, window: null }]
}))

const threshold = [1, 2, 4].map((t) => ({
  id: `win24-c16-t${t}`,
  kind: 'threshold',
  label: `24MiB window, c=16, t=${t}MiB`,
  files: [{ file: 'modules', concurrency: 16, threshold: t * MIB, window: 24 * MIB }]
}))

const extra = {
  id: 'full-c32-t1',
  kind: 'extra',
  label: 'single file c=32, t=1MiB (whole file, 16-way cap bypassed)',
  files: [{ file: 'modules', concurrency: 32, threshold: 1 * MIB, window: null }]
}

const dual = {
  id: 'dual-2x24-c16-t2',
  kind: 'dual',
  label: 'two files at once (2 x 24MiB), c=16, t=2MiB each',
  files: [
    { file: 'modules', concurrency: 16, threshold: 2 * MIB, window: 24 * MIB },
    { file: 'client', concurrency: 16, threshold: 2 * MIB, window: 24 * MIB }
  ]
}

const ALL_CONFIGS = [...sweep, ...threshold, dual, extra]
const CONFIG_FILTER = process.env.BENCH_CONFIGS
  ? new Set(process.env.BENCH_CONFIGS.split(',').map((id) => id.trim()).filter(Boolean))
  : null
const CONFIGS = CONFIG_FILTER
  ? ALL_CONFIGS.filter((config) => CONFIG_FILTER.has(config.id))
  : ALL_CONFIGS
if (CONFIGS.length === 0) throw new Error('BENCH_CONFIGS matched no configs')
const OUT_NAME = process.env.BENCH_OUT || 'results.json'

const WINDOW_OFFSETS = [0, 8 * MIB, 16 * MIB]

// ---- helpers --------------------------------------------------------------
function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}
const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length
function stdev(values) {
  if (values.length < 2) return 0
  const m = mean(values)
  return Math.sqrt(values.reduce((sum, v) => sum + (v - m) ** 2, 0) / (values.length - 1))
}
function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b)
  if (sorted.length === 0) return null
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)
  return sorted[Math.max(0, index)]
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// Mirrors src/shared/downloadRanges.ts, EXCEPT the 16 clamp is only applied
// when requested (see clamp16) so c=24/32 rows can be measured.
function computeRanges(total, threshold, concurrency, offset, clamp16 = true) {
  const t = Math.max(1, Math.floor(threshold))
  let c = Math.max(1, Math.floor(concurrency))
  if (clamp16) c = Math.min(16, c)
  if (total <= t || c <= 1) return [{ start: offset, end: offset + total - 1 }]
  const count = Math.min(c, Math.ceil(total / t))
  const base = Math.floor(total / count)
  const remainder = total - base * count
  const ranges = []
  let cursor = 0
  for (let index = 0; index < count; index += 1) {
    const length = base + (index < remainder ? 1 : 0)
    if (length <= 0) continue
    ranges.push({ start: offset + cursor, end: offset + cursor + length - 1 })
    cursor += length
  }
  return ranges
}

// Seeded PRNG so the interleaved run order is reproducible.
function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
function shuffle(list, rng) {
  const out = [...list]
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

function createAgent() {
  return new Agent({
    connections: 64,
    connect: { timeout: 20_000, family: 4 },
    headersTimeout: 30_000,
    bodyTimeout: 120_000,
    keepAliveTimeout: 12_000,
    keepAliveMaxTimeout: 30_000
  })
}

// ---- socket / request observation -----------------------------------------
const sockets = { opened: 0, active: 0, peak: 0 }
subscribe('undici:client:connected', ({ socket }) => {
  sockets.opened += 1
  sockets.active += 1
  sockets.peak = Math.max(sockets.peak, sockets.active)
  socket.once('close', () => {
    sockets.active -= 1
  })
})
let requestsCreated = 0
subscribe('undici:request:create', () => {
  requestsCreated += 1
})

// ---- one HTTP attempt ------------------------------------------------------
function parseContentRange(value) {
  if (!value) return null
  const match = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(value.trim())
  if (!match) return null
  const start = Number(match[1])
  const end = Number(match[2])
  const total = match[3] === '*' ? -1 : Number(match[3])
  if (end < start) return null
  return { start, end, total }
}

async function fetchChunk({ url, range, runSignal, stats }) {
  const expectedLength = range.end - range.start + 1
  for (let attempt = 0; attempt <= RETRIES; attempt += 1) {
    stats.attempts += 1
    const attemptStart = performance.now()
    const timeoutSignal = AbortSignal.timeout(CHUNK_TIMEOUT_MS)
    const signal = AbortSignal.any([runSignal, timeoutSignal])
    try {
      const response = await fetch(url, {
        headers: {
          Range: `bytes=${range.start}-${range.end}`,
          'Accept-Encoding': 'identity'
        },
        redirect: 'follow',
        signal
      })
      stats.requests += 1
      const ttfb = performance.now() - attemptStart
      stats.ttfbs.push(ttfb)
      const statusKey = String(response.status)
      stats.statuses[statusKey] = (stats.statuses[statusKey] || 0) + 1
      if (response.status !== 206) {
        await response.body?.cancel().catch(() => undefined)
        throw new Error(`HTTP ${response.status} (expected 206)`)
      }
      const contentRange = parseContentRange(response.headers.get('content-range'))
      if (!contentRange) throw new Error('missing/invalid Content-Range')
      if (contentRange.start !== range.start || contentRange.end !== range.end) {
        throw new Error(
          `Content-Range mismatch: got ${contentRange.start}-${contentRange.end}, wanted ${range.start}-${range.end}`
        )
      }
      let received = 0
      for await (const chunk of response.body) {
        received += chunk.length
        stats.bytesReceived += chunk.length
        if (received > expectedLength) {
          throw new Error(`oversized body: ${received} > ${expectedLength}`)
        }
      }
      if (received !== expectedLength) {
        throw new Error(`short body: ${received} != ${expectedLength}`)
      }
      stats.chunksCompleted += 1
      return
    } catch (error) {
      const timedOut =
        timeoutSignal.aborted ||
        error?.name === 'TimeoutError' ||
        error?.name === 'AbortError'
      const abortedByRun = runSignal.aborted
      const message = timedOut
        ? `timeout after ${CHUNK_TIMEOUT_MS}ms`
        : abortedByRun
          ? 'aborted by run'
          : `${error?.name || 'Error'}: ${error?.message || error}`
      stats.attemptErrors.push(message)
      if (abortedByRun) throw error
      if (attempt >= RETRIES) {
        throw error
      }
      stats.retries += 1
      await sleep(350 * (attempt + 1))
    }
  }
}

// ---- one run ---------------------------------------------------------------
async function runConfig(config, repeatIndex) {
  if (global.gc) global.gc()
  const agent = createAgent()
  setGlobalDispatcher(agent)

  const repeat = repeatIndex + 1
  const originalOffset = config.kind === 'sweep' || config.kind === 'extra'
  const plannedFiles = config.files.map((fileSpec) => {
    const meta = FILES[fileSpec.file]
    const windowBytes = fileSpec.window ?? meta.size
    const offset = fileSpec.window === null || originalOffset ? 0 : WINDOW_OFFSETS[repeatIndex % WINDOW_OFFSETS.length]
    // Rows with concurrency > 16 bypass the current 16 clamp; rows <= 16 use
    // the exact production formula.
    const ranges = computeRanges(windowBytes, fileSpec.threshold, fileSpec.concurrency, offset, false)
    return {
      file: fileSpec.file,
      label: meta.label,
      url: meta.url,
      fileSize: meta.size,
      offset,
      windowBytes,
      concurrencySetting: fileSpec.concurrency,
      threshold: fileSpec.threshold,
      ranges
    }
  })

  const chunks = plannedFiles.flatMap((file) => file.ranges.map((range) => ({ file, range })))
  const bytesExpected = chunks.reduce((sum, chunk) => sum + (chunk.range.end - chunk.range.start + 1), 0)

  const stats = {
    configId: config.id,
    label: config.label,
    kind: config.kind,
    repeat,
    startedAt: new Date().toISOString(),
    success: false,
    bytesExpected,
    bytesReceived: 0,
    chunksTotal: chunks.length,
    chunksCompleted: 0,
    chunksFailed: 0,
    attempts: 0,
    retries: 0,
    requests: 0,
    statuses: {},
    attemptErrors: [],
    ttfbs: [],
    expectedToast: undefined
  }

  const socketsBefore = { opened: sockets.opened, active: sockets.active }
  requestsCreated = 0
  sockets.peak = sockets.active
  const memBaseline = process.memoryUsage()
  let peak = { ...memBaseline }
  const sampler = setInterval(() => {
    const m = process.memoryUsage()
    if (m.rss > peak.rss) peak.rss = m.rss
    if (m.heapUsed > peak.heapUsed) peak.heapUsed = m.heapUsed
    if (m.external > peak.external) peak.external = m.external
    if (m.arrayBuffers > peak.arrayBuffers) peak.arrayBuffers = m.arrayBuffers
  }, 20)

  const runController = new AbortController()
  const runTimeout = setTimeout(() => runController.abort(new Error(`run timeout ${RUN_TIMEOUT_MS}ms`)), RUN_TIMEOUT_MS)

  const started = performance.now()
  let wallMs = 0
  try {
    const settled = await Promise.allSettled(
      chunks.map(({ file, range }) =>
        fetchChunk({ url: file.url, range, runSignal: runController.signal, stats }).catch((error) => {
          // Cancel the other in-flight ranges, like UBL's inner.abort().
          if (!runController.signal.aborted) runController.abort(error)
          throw error
        })
      )
    )
    wallMs = performance.now() - started
    stats.chunksFailed = settled.filter((result) => result.status === 'rejected').length
    stats.success = stats.chunksFailed === 0 && stats.chunksCompleted === chunks.length
  } catch (error) {
    wallMs = performance.now() - started
    stats.chunksFailed = chunks.length - stats.chunksCompleted
    stats.success = false
    stats.attemptErrors.push(`run-level: ${error?.message || error}`)
  } finally {
    clearTimeout(runTimeout)
    clearInterval(sampler)
  }

  // Measure the final memory samples too.
  const memFinal = process.memoryUsage()
  for (const key of ['rss', 'heapUsed', 'external', 'arrayBuffers']) {
    if (memFinal[key] > peak[key]) peak[key] = memFinal[key]
  }

  let socketsPeak = sockets.peak
  let socketsActiveAtEnd = sockets.active
  await agent.close().catch(() => undefined)
  if (typeof agent.destroy === 'function') await agent.destroy().catch(() => undefined)
  // Give socket close events a tick, then record remaining idle sockets if any.
  await new Promise((resolve) => setTimeout(resolve, 20))
  socketsActiveAtEnd = Math.max(socketsActiveAtEnd, 0)

  const ttfbCount = stats.ttfbs.length
  const result = {
    configId: config.id,
    label: config.label,
    kind: config.kind,
    repeat,
    startedAt: stats.startedAt,
    wallMs: Math.round(wallMs),
    success: stats.success,
    bytesExpected,
    bytesReceived: stats.bytesReceived,
    throughputMiBps: wallMs > 0 ? Number((bytesExpected / MIB / (wallMs / 1000)).toFixed(3)) : 0,
    transferMiBps:
      ttfbCount > 0 && wallMs > 0
        ? Number((bytesExpected / MIB / (Math.max(1, wallMs - Math.min(...stats.ttfbs)) / 1000)).toFixed(3))
        : 0,
    chunksTotal: chunks.length,
    chunksCompleted: stats.chunksCompleted,
    chunksFailed: stats.chunksFailed,
    attempts: stats.attempts,
    retries: stats.retries,
    requests: stats.requests,
    statuses: stats.statuses,
    errors: stats.attemptErrors.slice(0, 12),
    ttfbMs: {
      count: ttfbCount,
      min: ttfbCount ? Number(Math.min(...stats.ttfbs).toFixed(1)) : null,
      avg: ttfbCount ? Number(mean(stats.ttfbs).toFixed(1)) : null,
      p50: ttfbCount ? Number(median(stats.ttfbs).toFixed(1)) : null,
      max: ttfbCount ? Number(Math.max(...stats.ttfbs).toFixed(1)) : null
    },
    files: plannedFiles.map((file) => ({
      file: file.file,
      label: file.label,
      url: file.url,
      fileSize: file.fileSize,
      offset: file.offset,
      windowBytes: file.windowBytes,
      concurrencySetting: file.concurrencySetting,
      threshold: file.threshold,
      chunks: file.ranges.length,
      chunkMinBytes: Math.min(...file.ranges.map((r) => r.end - r.start + 1)),
      chunkMaxBytes: Math.max(...file.ranges.map((r) => r.end - r.start + 1))
    })),
    sockets: {
      openedDuringRun: sockets.opened - socketsBefore.opened,
      peakActive: socketsPeak,
      activeBeforeRun: socketsBefore.active,
      activeAfterClose: socketsActiveAtEnd
    },
    memoryMiB: {
      baselineRss: Number((memBaseline.rss / MIB).toFixed(1)),
      peakRss: Number((peak.rss / MIB).toFixed(1)),
      deltaRss: Number(((peak.rss - memBaseline.rss) / MIB).toFixed(1)),
      peakHeapUsed: Number((peak.heapUsed / MIB).toFixed(1)),
      peakArrayBuffers: Number((peak.arrayBuffers / MIB).toFixed(1)),
      peakExternal: Number((peak.external / MIB).toFixed(1))
    }
  }
  return result
}

// ---- warmup ----------------------------------------------------------------
async function warmup() {
  for (const [file, window] of [
    ['modules', 8 * MIB],
    ['client', 8 * MIB]
  ]) {
    const agent = createAgent()
    setGlobalDispatcher(agent)
    const url = FILES[file].url
    await Promise.all(
      [0, 1, 2, 3].map(async (i) => {
        const start = i * (window / 4)
        const end = start + window / 4 - 1
        const response = await fetch(url, {
          headers: { Range: `bytes=${start}-${end}`, 'Accept-Encoding': 'identity' }
        })
        if (response.status !== 206) throw new Error(`warmup HTTP ${response.status}`)
        for await (const chunk of response.body) void chunk.length
      })
    ).catch(() => undefined)
    await agent.close().catch(() => undefined)
  }
}

// ---- range support probe ---------------------------------------------------
async function probeRangeSupport() {
  const results = []
  for (const [name, file] of Object.entries(FILES)) {
    const response = await fetch(file.url, {
      headers: { Range: 'bytes=0-0', 'Accept-Encoding': 'identity' },
      redirect: 'follow'
    })
    const range = parseContentRange(response.headers.get('content-range'))
    await response.body?.cancel().catch(() => undefined)
    results.push({
      file: name,
      url: file.url,
      expectedSize: file.size,
      status: response.status,
      contentRange: response.headers.get('content-range'),
      acceptRanges: response.headers.get('accept-ranges'),
      supportsRange: response.status === 206 && range?.total === file.size
    })
  }
  return results
}

// ---- main ------------------------------------------------------------------
async function main() {
  const environment = {
    node: process.version,
    platform: `${platform()} ${release()}`,
    cpu: cpus()[0]?.model,
    cpuCount: cpus().length,
    totalMemGiB: Number((totalmem() / 1024 ** 3).toFixed(1)),
    generatedAt: new Date().toISOString(),
    repeats: REPEATS,
    chunkTimeoutMs: CHUNK_TIMEOUT_MS,
    retries: RETRIES,
    agentOptions: {
      connections: 64,
      connect: { timeout: 20_000, family: 4 },
      headersTimeout: 30_000,
      bodyTimeout: 120_000,
      keepAliveTimeout: 12_000,
      keepAliveMaxTimeout: 30_000
    },
    undiciPath: UNDICI_PATH
  }

  console.log('range probe ...')
  const rangeSupport = await probeRangeSupport()
  console.log(JSON.stringify(rangeSupport))
  if (!rangeSupport.every((item) => item.supportsRange)) {
    throw new Error('CDN does not support ranges for all benchmark files')
  }

  console.log('warmup ...')
  await warmup()

  // Interleaved: repeat -> shuffled configs.
  const schedule = []
  for (let repeat = 0; repeat < REPEATS; repeat += 1) {
    const rng = mulberry32(0x5eed + repeat * 101)
    for (const config of shuffle(CONFIGS, rng)) {
      schedule.push({ config, repeat })
    }
  }

  const resultFile = join(HERE, OUT_NAME)
  const runs = []
  let runCounter = 0
  for (const { config, repeat } of schedule) {
    runCounter += 1
    process.stdout.write(
      `[${runCounter}/${schedule.length}] ${config.id} repeat ${repeat + 1} ... `
    )
    const result = await runConfig(config, repeat)
    runs.push(result)
    console.log(
      `${result.success ? 'OK' : 'FAIL'} ${result.throughputMiBps.toFixed(2)} MiB/s ` +
        `${(result.wallMs / 1000).toFixed(2)}s chunks=${result.chunksTotal} ` +
        `req=${result.requests} retries=${result.retries} ` +
        `sockets=${result.sockets.openedDuringRun}/${result.sockets.peakActive} ` +
        `rss=${result.memoryMiB.peakRss}MB ab=${result.memoryMiB.peakArrayBuffers}MB`
    )
    writeFileSync(
      resultFile,
      JSON.stringify({ environment, rangeSupport, configs: CONFIGS, runs }, null, 2)
    )
    await sleep(300)
  }

  // Summaries
  const summary = CONFIGS.map((config) => {
    const rows = runs.filter((run) => run.configId === config.id)
    const ok = rows.filter((run) => run.success)
    const thr = ok.map((run) => run.throughputMiBps)
    const tr = ok.map((run) => run.transferMiBps)
    return {
      configId: config.id,
      label: config.label,
      kind: config.kind,
      runs: rows.length,
      successfulRuns: ok.length,
      chunks: rows[0]?.chunksTotal,
      bytesExpected: rows[0]?.bytesExpected,
      chunkMinMiB: rows[0] ? Number((Math.min(...rows[0].files.map((f) => f.chunkMinBytes)) / MIB).toFixed(2)) : null,
      chunkMaxMiB: rows[0] ? Number((Math.max(...rows[0].files.map((f) => f.chunkMaxBytes)) / MIB).toFixed(2)) : null,
      throughputMiBps: {
        median: thr.length ? Number(median(thr).toFixed(3)) : null,
        mean: thr.length ? Number(mean(thr).toFixed(3)) : null,
        min: thr.length ? Number(Math.min(...thr).toFixed(3)) : null,
        max: thr.length ? Number(Math.max(...thr).toFixed(3)) : null,
        stdev: thr.length ? Number(stdev(thr).toFixed(3)) : null
      },
      transferMiBps: {
        median: tr.length ? Number(median(tr).toFixed(3)) : null,
        mean: tr.length ? Number(mean(tr).toFixed(3)) : null,
        min: tr.length ? Number(Math.min(...tr).toFixed(3)) : null,
        max: tr.length ? Number(Math.max(...tr).toFixed(3)) : null
      },
      wallSec: {
        median: ok.length ? Number((median(ok.map((r) => r.wallMs)) / 1000).toFixed(2)) : null,
        min: ok.length ? Number((Math.min(...ok.map((r) => r.wallMs)) / 1000).toFixed(2)) : null,
        max: ok.length ? Number((Math.max(...ok.map((r) => r.wallMs)) / 1000).toFixed(2)) : null
      },
      retries: rows.reduce((sum, run) => sum + run.retries, 0),
      errors: rows.reduce((sum, run) => sum + run.errors.length, 0),
      ttfbAvgMsMedian: ok.length ? Number(median(ok.map((r) => r.ttfbMs.avg)).toFixed(1)) : null,
      socketsOpenedMedian: ok.length ? median(ok.map((r) => r.sockets.openedDuringRun)) : null,
      socketsPeakMax: ok.length ? Math.max(...ok.map((r) => r.sockets.peakActive)) : null,
      peakRssMiBMax: ok.length ? Math.max(...ok.map((r) => r.memoryMiB.peakRss)) : null,
      peakArrayBuffersMiBMax: ok.length ? Math.max(...ok.map((r) => r.memoryMiB.peakArrayBuffers)) : null,
      statuses: rows.reduce((acc, run) => {
        for (const [status, count] of Object.entries(run.statuses)) {
          acc[status] = (acc[status] || 0) + count
        }
        return acc
      }, {})
    }
  })

  writeFileSync(
    resultFile,
    JSON.stringify(
      { environment, rangeSupport, configs: CONFIGS, runs, summary },
      null,
      2
    )
  )

  // Markdown table (numbers only, analysis lives in REPORT.md).
  const order = [
    ...sweep.map((c) => c.id),
    ...threshold.map((c) => c.id),
    'dual-2x24-c16-t2',
    'full-c32-t1'
  ]
  const sorted = [...summary].sort((a, b) => order.indexOf(a.configId) - order.indexOf(b.configId))
  const lines = []
  lines.push('| Config | Chunks | Chunk size | OK/All | Median wall MiB/s | Mean | Min–Max | Transfer MiB/s (median) | Median s | TTFB avg ms | 206 / other | Retries / errors | Sockets opened (med) | Peak RSS MiB | Peak arrayBuffers MiB |')
  lines.push('|---|---:|---|---|---:|---:|---|---:|---:|---:|---|---:|---:|---:|---:|')
  for (const row of sorted) {
    const total206 = row.statuses['206'] || 0
    const other = Object.entries(row.statuses).filter(([status]) => status !== '206').reduce((sum, [, count]) => sum + count, 0)
    lines.push(
      `| ${row.configId} | ${row.chunks} | ${row.chunkMinMiB}–${row.chunkMaxMiB} MiB | ${row.successfulRuns}/${row.runs} | ` +
        `${row.throughputMiBps.median ?? 'n/a'} | ${row.throughputMiBps.mean ?? 'n/a'} | ` +
        `${row.throughputMiBps.min ?? 'n/a'}–${row.throughputMiBps.max ?? 'n/a'} | ` +
        `${row.transferMiBps.median ?? 'n/a'} | ` +
        `${row.wallSec.median ?? 'n/a'} | ${row.ttfbAvgMsMedian ?? 'n/a'} | ` +
        `${total206} / ${other} | ${row.retries} / ${row.errors} | ${row.socketsOpenedMedian ?? 'n/a'} | ` +
        `${row.peakRssMiBMax ?? 'n/a'} | ${row.peakArrayBuffersMiBMax ?? 'n/a'} |`
    )
  }
  writeFileSync(join(HERE, OUT_NAME.replace(/\.json$/, '') + '.tables.md'), lines.join('\n') + '\n')

  console.log('\n' + lines.join('\n'))
  console.log(`\nWritten: ${resultFile}`)
}

await main()

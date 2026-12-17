import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { createWriteStream, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'

vi.mock('electron', () => ({
  app: {
    getVersion: () => '0.0.18',
    getPath: () => join(tmpdir(), 'ubl-modpack-import-test')
  },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (value: string) => Buffer.from(value),
    decryptString: (value: Buffer) => value.toString()
  }
}))

import { LauncherStore } from './store'
import { importModpackArchive, inspectModpackArchive } from './modpackImport'

const require = createRequire(import.meta.url)
const yazl = require('yazl') as {
  ZipFile: new () => {
    addBuffer(buffer: Buffer, name: string): void
    end(): void
    outputStream: unknown
  }
}

const servers: Array<ReturnType<typeof createServer>> = []
const homes: string[] = []

afterEach(() => {
  while (servers.length) servers.pop()?.close()
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true })
  delete process.env.FJ_HOME
})

async function serve(payload: Buffer): Promise<string> {
  return new Promise((resolve) => {
    const server = createServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'application/java-archive' })
      response.end(payload)
    })
    servers.push(server)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      resolve(`http://127.0.0.1:${port}/test.jar`)
    })
  })
}

async function makeArchive(directory: string, index: unknown, overrides?: Buffer): Promise<string> {
  const archive = join(directory, 'test.mrpack')
  const zip = new yazl.ZipFile()
  zip.addBuffer(Buffer.from(JSON.stringify(index)), 'modrinth.index.json')
  if (overrides) {
    zip.addBuffer(overrides, 'overrides/config/example.txt')
    zip.addBuffer(Buffer.from('client'), 'client-overrides/config/client.txt')
  }
  zip.end()
  await pipeline(zip.outputStream as never, createWriteStream(archive))
  return archive
}

async function makeZip(
  directory: string,
  fileName: string,
  files: Record<string, Buffer>
): Promise<string> {
  const archive = join(directory, fileName)
  const zip = new yazl.ZipFile()
  for (const [name, content] of Object.entries(files)) zip.addBuffer(content, name)
  zip.end()
  await pipeline(zip.outputStream as never, createWriteStream(archive))
  return archive
}

describe('Modrinth modpack import', () => {
  it('inspects and imports files into a compatible instance', async () => {
    const home = mkdtempSync(join(tmpdir(), 'ubl-modpack-import-'))
    homes.push(home)
    process.env.FJ_HOME = home
    const store = new LauncherStore()
    const instance = store.createInstanceRecord({
      name: 'Import target',
      mcVersion: '1.20.1',
      loader: 'fabric',
      versionId: '1.20.1',
      accent: '#b8e85c',
      icon: 'trees',
      memoryMb: 4096
    })
    store.ensureInstanceFolders(instance)
    const payload = Buffer.from('mod-bytes')
    const sha1 = createHash('sha1').update(payload).digest('hex')
    const url = await serve(payload)
    const archive = await makeArchive(
      home,
      {
        formatVersion: 1,
        name: 'Import test pack',
        versionId: '2.0.0',
        dependencies: { minecraft: '1.20.1', 'fabric-loader': '0.15.11' },
        files: [
          {
            path: 'mods/example.jar',
            hashes: { sha1 },
            urls: [url],
            fileSize: payload.length,
            env: { client: 'required' }
          }
        ]
      },
      Buffer.from('override')
    )

    const info = await inspectModpackArchive(archive)
    expect(info).toMatchObject({
      format: 'modrinth',
      name: 'Import test pack',
      mcVersion: '1.20.1',
      loader: 'fabric',
      fileCount: 1,
      overrideCount: 2
    })

    const report = await importModpackArchive({ store, instance, archivePath: archive })
    expect(report).toMatchObject({ downloaded: 1, overrides: 2, skipped: 0 })
    const gameDir = store.instanceGamePath(instance)
    expect(readFileSync(join(gameDir, 'mods', 'example.jar'))).toEqual(payload)
    expect(readFileSync(join(gameDir, 'config', 'example.txt'), 'utf8')).toBe('override')
    expect(readFileSync(join(gameDir, 'config', 'client.txt'), 'utf8')).toBe('client')
    expect(existsSync(join(gameDir, 'mods', 'example.jar'))).toBe(true)
  })

  it('imports a plain ZIP and strips a single wrapper folder', async () => {
    const home = mkdtempSync(join(tmpdir(), 'ubl-modpack-import-'))
    homes.push(home)
    process.env.FJ_HOME = home
    const store = new LauncherStore()
    const instance = store.createInstanceRecord({
      name: 'ZIP target',
      mcVersion: '1.21.1',
      loader: 'neoforge',
      versionId: '1.21.1',
      accent: '#b8e85c',
      icon: 'trees',
      memoryMb: 4096
    })
    store.ensureInstanceFolders(instance)
    const archive = await makeZip(home, 'plain-pack.zip', {
      'MyPack/mods/example.jar': Buffer.from('jar'),
      'MyPack/config/example.txt': Buffer.from('config'),
      'MyPack/options.txt': Buffer.from('fov:1\n')
    })

    const info = await inspectModpackArchive(archive)
    expect(info).toMatchObject({
      format: 'zip',
      name: 'plain-pack',
      mcVersion: '',
      loader: 'vanilla',
      fileCount: 3,
      overrideCount: 3
    })
    expect(info.warnings.join('')).toContain('普通 ZIP')

    const report = await importModpackArchive({ store, instance, archivePath: archive })
    expect(report).toMatchObject({ downloaded: 0, overrides: 3, skipped: 0 })
    const gameDir = store.instanceGamePath(instance)
    expect(readFileSync(join(gameDir, 'mods', 'example.jar'), 'utf8')).toBe('jar')
    expect(readFileSync(join(gameDir, 'config', 'example.txt'), 'utf8')).toBe('config')
    expect(readFileSync(join(gameDir, 'options.txt'), 'utf8')).toBe('fov:1\n')
    expect(existsSync(join(gameDir, 'MyPack'))).toBe(false)
  })

  it('rejects a pack for a different Minecraft version', async () => {
    const home = mkdtempSync(join(tmpdir(), 'ubl-modpack-import-'))
    homes.push(home)
    process.env.FJ_HOME = home
    const store = new LauncherStore()
    const instance = store.createInstanceRecord({
      name: 'Wrong target',
      mcVersion: '1.21.1',
      loader: 'fabric',
      versionId: '1.21.1',
      accent: '#b8e85c',
      icon: 'trees',
      memoryMb: 4096
    })
    store.ensureInstanceFolders(instance)
    const archive = await makeArchive(home, {
      formatVersion: 1,
      name: 'Older pack',
      versionId: '1.0.0',
      dependencies: { minecraft: '1.20.1', 'fabric-loader': '0.15.11' },
      files: []
    })
    await expect(
      importModpackArchive({ store, instance, archivePath: archive })
    ).rejects.toThrow(/不兼容/)
  })
})

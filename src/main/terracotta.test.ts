import { afterEach, describe, expect, it, vi } from 'vitest'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as tar from 'tar'

vi.mock('electron', () => ({
  app: {
    getVersion: () => '0.0.21'
  }
}))

vi.mock('./downloadSource', () => ({
  downloadToFile: vi.fn()
}))

import { downloadToFile } from './downloadSource'
import { ensureTerracotta, terracottaExecutable, TERRACOTTA_VERSION } from './terracotta'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('Terracotta component', () => {
  it('extracts the executable and runtime DLL into the launcher home', async () => {
    const root = mkdtempSync(join(tmpdir(), 'ubl-terracotta-test-'))
    roots.push(root)
    const source = join(root, 'source')
    const home = join(root, 'home')
    mkdirSync(source, { recursive: true })
    const executableFile = `terracotta-${TERRACOTTA_VERSION}-windows-x86_64.exe`
    writeFileSync(join(source, executableFile), 'exe', 'utf8')
    writeFileSync(join(source, 'VCRUNTIME140.DLL'), 'dll', 'utf8')
    const archive = join(root, 'package.tar.gz')
    await tar.c(
      { gzip: true, file: archive, cwd: source },
      [executableFile, 'VCRUNTIME140.DLL']
    )
    vi.mocked(downloadToFile).mockImplementation(async (request) => {
      cpSync(archive, request.destination)
    })

    const install = await ensureTerracotta(home)
    expect(install.version).toBe(TERRACOTTA_VERSION)
    const executable = terracottaExecutable(home)
    expect(existsSync(executable)).toBe(true)
    expect(readFileSync(executable, 'utf8')).toBe('exe')
    expect(readFileSync(join(install.directory, 'VCRUNTIME140.DLL'), 'utf8')).toBe('dll')
    expect(vi.mocked(downloadToFile).mock.calls.length).toBe(1)
  })
})

import { describe, expect, it } from 'vitest'
import { inspectCurseForgeManifest, inspectModrinthIndex } from './modpack'

describe('modpack manifest inspection', () => {
  it('reads Modrinth pack metadata, loader and client file count', () => {
    const info = inspectModrinthIndex(
      {
        formatVersion: 1,
        name: '测试整合包',
        versionId: '1.2.3',
        dependencies: { minecraft: '1.20.1', 'fabric-loader': '0.15.11' },
        files: [
          { path: 'mods/a.jar', urls: ['https://example.invalid/a.jar'], hashes: { sha1: 'aa' } },
          {
            path: 'mods/server-only.jar',
            urls: ['https://example.invalid/server-only.jar'],
            env: { client: 'unsupported' }
          },
          { path: 'mods/b.jar', urls: ['https://example.invalid/b.jar'] }
        ]
      },
      2
    )
    expect(info).toMatchObject({
      format: 'modrinth',
      name: '测试整合包',
      version: '1.2.3',
      mcVersion: '1.20.1',
      loader: 'fabric',
      loaderVersion: '0.15.11',
      fileCount: 2,
      overrideCount: 2
    })
    expect(info.warnings.some((warning) => warning.includes('SHA1'))).toBe(true)
  })

  it('reads CurseForge loader from the primary mod loader id', () => {
    const info = inspectCurseForgeManifest(
      {
        manifestType: 'minecraftModpack',
        name: 'Forge Pack',
        version: '2.0',
        minecraft: {
          version: '1.20.1',
          modLoaders: [
            { id: 'forge-47.2.0', primary: false },
            { id: 'neoforge-21.1.0', primary: true }
          ]
        },
        files: [
          { projectID: 1, fileID: 2, required: true },
          { projectID: 3, fileID: 4, required: false },
          { projectID: 5, fileID: 6 }
        ]
      },
      3
    )
    expect(info).toMatchObject({
      format: 'curseforge',
      name: 'Forge Pack',
      version: '2.0',
      mcVersion: '1.20.1',
      loader: 'neoforge',
      loaderVersion: '21.1.0',
      fileCount: 2,
      overrideCount: 3
    })
  })

  it('warns when a pack has no Minecraft version', () => {
    const info = inspectModrinthIndex({ name: 'No Version', dependencies: {} }, 0)
    expect(info.mcVersion).toBe('')
    expect(info.loader).toBe('vanilla')
    expect(info.warnings.some((warning) => warning.includes('Minecraft'))).toBe(true)
  })
})

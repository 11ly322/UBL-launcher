import { describe, expect, it } from 'vitest'
import { modpackTargetIncompatibility } from './modpack'

describe('modpack target compatibility', () => {
  it('accepts an instance with the same Minecraft version and loader', () => {
    expect(
      modpackTargetIncompatibility(
        { mcVersion: '1.20.1', loader: 'fabric' },
        { mcVersion: '1.20.1', loader: 'fabric' }
      )
    ).toBeNull()
  })

  it('rejects mismatched Minecraft versions', () => {
    const reason = modpackTargetIncompatibility(
      { mcVersion: '1.20.1', loader: 'fabric' },
      { mcVersion: '1.21.1', loader: 'fabric' }
    )
    expect(reason).toContain('1.20.1')
    expect(reason).toContain('1.21.1')
  })

  it('rejects a mismatched loader for modded packs', () => {
    const reason = modpackTargetIncompatibility(
      { mcVersion: '1.20.1', loader: 'neoforge' },
      { mcVersion: '1.20.1', loader: 'forge' }
    )
    expect(reason).toContain('neoforge')
    expect(reason).toContain('forge')
  })

  it('allows a vanilla modpack on a modded instance', () => {
    expect(
      modpackTargetIncompatibility(
        { mcVersion: '1.20.1', loader: 'vanilla' },
        { mcVersion: '1.20.1', loader: 'fabric' }
      )
    ).toBeNull()
  })

  it('does not version-check a plain ZIP without a manifest', () => {
    expect(
      modpackTargetIncompatibility(
        { mcVersion: '', loader: 'vanilla', format: 'zip' },
        { mcVersion: '1.21.1', loader: 'neoforge' }
      )
    ).toBeNull()
  })
})

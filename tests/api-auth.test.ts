import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import { loadConfig } from '../packages/cli/src/config'
import { generateKey, validateKey, revokeKey } from '../packages/cli/src/commands/key'
import { cmdApi } from '../packages/cli/src/commands/api'
import { authenticate, requiresAuth } from '../packages/cli/src/commands/serve'

describe('Esc API Key Management & Strict Authentication', () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-api-auth-test-'))
  })

  afterEach(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      // Ignore cleanup error
    }
  })

  it('generates, validates, and revokes an API key', () => {
    const { key, metadata } = generateKey('Test Key', undefined, tmpDir)

    expect(key.startsWith('esc_live_')).toBe(true)
    expect(metadata.name).toBe('Test Key')
    expect(metadata.revoked).toBe(false)

    // Validation
    expect(validateKey(key, tmpDir)).toBe(true)
    expect(validateKey('esc_live_invalid', tmpDir)).toBe(false)
    expect(validateKey('', tmpDir)).toBe(false)

    // Revocation
    const revoked = revokeKey(metadata.id, tmpDir)
    expect(revoked).toBe(true)
    expect(validateKey(key, tmpDir)).toBe(false)
  })

  it('sets and activates an API key via cmdApi set', async () => {
    const customKey = 'esc_live_abcdef1234567890abcdef1234567890'

    await cmdApi(['set', customKey], {}, tmpDir)

    const config = loadConfig({}, tmpDir)
    expect(config.apiKey).toBe(customKey)
    expect(config.requireApiKey).toBe(true)

    // Key must be in .esc/keys.json and validate
    expect(validateKey(customKey, tmpDir)).toBe(true)
  })

  it('generates and activates an API key via cmdApi generate', async () => {
    await cmdApi(['generate', '--name', 'Bot Key'], { name: 'Bot Key' }, tmpDir)

    const config = loadConfig({}, tmpDir)
    expect(config.apiKey).toBeDefined()
    expect(config.apiKey?.startsWith('esc_live_')).toBe(true)
    expect(config.requireApiKey).toBe(true)

    expect(validateKey(config.apiKey!, tmpDir)).toBe(true)
  })

  it('enforces authentication on REST server when requireApiKey is true', () => {
    // Health is public
    expect(
      requiresAuth('/api/health', 'GET', {
        localBinding: true,
        keysCount: 1,
        requireApiKey: true,
      })
    ).toBe(false)

    // Operational endpoints require auth
    expect(
      requiresAuth('/api/graph/3d', 'GET', {
        localBinding: true,
        keysCount: 1,
        requireApiKey: true,
      })
    ).toBe(true)

    expect(
      requiresAuth('/api/flows', 'GET', {
        localBinding: true,
        keysCount: 1,
        requireApiKey: true,
      })
    ).toBe(true)
  })

  it('authenticates valid bearer token and rejects invalid token', () => {
    const { key } = generateKey('Auth Test', undefined, tmpDir)

    const validReq = {
      headers: {
        authorization: `Bearer ${key}`,
      },
    } as any

    const invalidReq = {
      headers: {
        authorization: 'Bearer esc_live_wrongtoken',
      },
    } as any

    const missingReq = {
      headers: {},
    } as any

    const validAuth = authenticate(validReq, undefined, tmpDir)
    expect(validAuth.ok).toBe(true)
    expect(validAuth.keyId).toBeDefined()

    const invalidAuth = authenticate(invalidReq, undefined, tmpDir)
    expect(invalidAuth.ok).toBe(false)

    const missingAuth = authenticate(missingReq, undefined, tmpDir)
    expect(missingAuth.ok).toBe(false)
  })
})

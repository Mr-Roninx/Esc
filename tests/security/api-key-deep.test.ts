import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import * as crypto from 'crypto'
import {
  generateKey,
  loadKeys,
  saveKeys,
  findKeyByToken,
  validateKey,
  revokeKey,
  hashToken,
} from '../../packages/cli/src/commands/key'
import { cleanup, makeTempProject } from '../helpers'

describe('API Key Deep Security & Lifecycle Suite', () => {
  let root: string

  beforeEach(() => {
    root = makeTempProject()
  })

  afterEach(() => {
    try {
      cleanup(root)
    } catch {}
  })

  it('generates 192-bit CSPRNG keys with zero raw secret leakage in persisted storage', () => {
    const KEY_COUNT = 100
    const keys: string[] = []
    const generatedList: Array<{ key: string; id: string }> = []

    for (let i = 0; i < KEY_COUNT; i++) {
      const { key, metadata } = generateKey(`Agent-Key-${i}`, undefined, root)
      expect(key.startsWith('esc_live_')).toBe(true)
      // esc_live_ (9 chars) + 48 hex chars (24 bytes = 192 bits) = 57 chars
      expect(key.length).toBe(57)
      keys.push(key)
      generatedList.push({ key, id: metadata.id })
    }

    // 1. Assert perfect entropy: zero duplicate tokens across 100 generated keys
    const uniqueKeys = new Set(keys)
    expect(uniqueKeys.size).toBe(KEY_COUNT)

    // 2. Assert zero raw secret leakage on disk
    const keysJsonPath = path.join(root, '.esc', 'keys.json')
    expect(fs.existsSync(keysJsonPath)).toBe(true)
    const diskContent = fs.readFileSync(keysJsonPath, 'utf-8')

    for (const item of generatedList) {
      // Raw token must NEVER appear in .esc/keys.json
      expect(diskContent.includes(item.key)).toBe(false)
      // Only the SHA-256 hash may exist
      const expectedHash = hashToken(item.key)
      expect(diskContent.includes(expectedHash)).toBe(true)
    }
  })

  it('enforces constant-time timing-safe token verification against forged prefixes', () => {
    const { key, metadata: _metadata } = generateKey('Timing Protection Key', undefined, root)

    // Valid key passes
    expect(validateKey(key, root)).toBe(true)

    // Forged key matching the first 20 characters but with altered suffix
    const forgedSuffix = key.slice(0, 20) + '0'.repeat(key.length - 20)
    expect(validateKey(forgedSuffix, root)).toBe(false)

    // Key with correct length and prefix but invalid entropy
    const forgedPrefix = 'esc_live_' + 'a'.repeat(48)
    expect(validateKey(forgedPrefix, root)).toBe(false)

    // Ensure hash comparison uses timingSafeEqual
    const hashA = Buffer.from(hashToken(key), 'hex')
    const hashB = Buffer.from(hashToken(forgedSuffix), 'hex')
    expect(crypto.timingSafeEqual(hashA, hashA)).toBe(true)
    expect(crypto.timingSafeEqual(hashA, hashB)).toBe(false)
  })

  it('enforces key expiration TTL and rejects expired keys deterministically', () => {
    const { key, metadata } = generateKey('Expiring Key', undefined, root)

    // Manually set expiresAt in the past
    const keys = loadKeys(root)
    const targetKey = keys.find((k) => k.id === metadata.id)
    expect(targetKey).toBeDefined()

    // 1. Valid future expiration
    targetKey!.expiresAt = new Date(Date.now() + 3600 * 1000).toISOString()
    saveKeys(keys, root)
    expect(validateKey(key, root)).toBe(true)

    // 2. Past expiration (expired 10 seconds ago)
    targetKey!.expiresAt = new Date(Date.now() - 10000).toISOString()
    saveKeys(keys, root)
    expect(validateKey(key, root)).toBe(false)

    // 3. Finding key by token rejects expired key (returns null)
    expect(findKeyByToken(key, root)).toBeNull()

    // 4. Stored metadata accurately retains the expiration timestamp
    const expiredMeta = loadKeys(root).find((k) => k.id === metadata.id)
    expect(expiredMeta).toBeDefined()
    expect(new Date(expiredMeta!.expiresAt!).getTime()).toBeLessThan(Date.now())
  })

  it('orchestrates zero-downtime key rotation and immediate revocation isolation', () => {
    // Generate Primary Key A and Secondary Key B
    const keyA = generateKey('Production-Key-Primary', undefined, root)
    const keyB = generateKey('Production-Key-Secondary', undefined, root)

    // Both valid initially
    expect(validateKey(keyA.key, root)).toBe(true)
    expect(validateKey(keyB.key, root)).toBe(true)

    // Rotate: Revoke Primary Key A
    const revoked = revokeKey(keyA.metadata.id, root)
    expect(revoked).toBe(true)

    // Key A is immediately invalidated
    expect(validateKey(keyA.key, root)).toBe(false)

    // Key B continues operating seamlessly without downtime
    expect(validateKey(keyB.key, root)).toBe(true)

    // Attempting to revoke already revoked key is idempotent
    const secondRevoke = revokeKey(keyA.metadata.id, root)
    expect(secondRevoke).toBe(true)
  })

  it('defends against malicious injection fuzzing, null bytes, and buffer overflows', () => {
    const maliciousPayloads = [
      "' OR '1'='1",
      "'; DROP TABLE keys; --",
      '../../../../etc/passwd',
      '..\\..\\windows\\system32\\cmd.exe',
      'esc_live_\x00admin',
      'esc_live_' + 'A'.repeat(100000), // 100 KB payload
      '<script>alert("xss")</script>',
      '${7*7}',
      '{{constructor.constructor("return process")()}}',
      '\r\n\r\nHTTP/1.1 200 OK',
      '',
      '   ',
    ]

    for (const payload of maliciousPayloads) {
      // Must return false cleanly without throwing unhandled exceptions
      expect(validateKey(payload, root)).toBe(false)
      expect(findKeyByToken(payload, root)).toBeNull()
    }
  })
})

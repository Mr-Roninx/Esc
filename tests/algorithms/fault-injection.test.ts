import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import { loadKeys, generateKey } from '../../packages/cli/src/commands/key'
import { RateLimiter, createEscServer } from '../../packages/cli/src/commands/serve'
import { saveConfig } from '../../packages/cli/src/config'

describe('Algorithm 4: Fault Injection & Chaos Testing', () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-chaos-test-'))
    fs.mkdirSync(path.join(tmpDir, '.esc'), { recursive: true })
    saveConfig({ projectId: 'chaos-proj' }, tmpDir)
  })

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('chaos: zero-byte, partial JSON, and non-array keys.json is refused and never overwritten', () => {
    const keysFile = path.join(tmpDir, '.esc', 'keys.json')

    // Scenario A: Truncated JSON
    fs.writeFileSync(keysFile, '{"id": "broken",', 'utf-8')
    expect(() => loadKeys(tmpDir)).toThrow(/is damaged/)
    expect(() => generateKey('new', undefined, tmpDir)).toThrow(/is damaged/)
    expect(fs.readFileSync(keysFile, 'utf-8')).toBe('{"id": "broken",')

    // Scenario B: Valid JSON object but not an array
    fs.writeFileSync(keysFile, JSON.stringify({ notAnArray: true }), 'utf-8')
    expect(() => loadKeys(tmpDir)).toThrow(/is damaged/)

    // Scenario C: Completely empty file
    fs.writeFileSync(keysFile, '   \n  ', 'utf-8')
    expect(() => loadKeys(tmpDir)).toThrow(/is damaged/)
  })

  it('chaos: rate limiter sliding window bursts accurately drop excess requests with 429', () => {
    const limiter = new RateLimiter(10, 1000) // 10 requests per second
    const ip = '192.168.1.100'

    let allowedCount = 0
    let blockedCount = 0

    // Fire 25 rapid requests in instantaneous loop
    for (let i = 0; i < 25; i++) {
      if (limiter.allow(ip)) {
        allowedCount++
      } else {
        blockedCount++
      }
    }

    expect(allowedCount).toBe(10)
    expect(blockedCount).toBe(15)
  })

  it('chaos: handles missing SQLite database file gracefully on startup', async () => {
    // Specify a non-existent database path
    const fakeDbPath = path.join(tmpDir, '.esc', 'non_existent_db.sqlite')
    saveConfig({ databasePath: fakeDbPath }, tmpDir)

    // createEscServer should initialize cleanly without throwing unhandled crash
    const handle = await createEscServer({
      projectRoot: tmpDir,
      port: 0,
      host: '127.0.0.1',
    })

    expect(handle.port).toBeGreaterThan(0)
    await handle.close()
  })

  it('chaos: rejects forged authorization headers and malformed bearer tokens', async () => {
    const { key } = generateKey('Auth Chaos Key', undefined, tmpDir)
    saveConfig({ apiKey: key, requireApiKey: true }, tmpDir)

    const handle = await createEscServer({
      projectRoot: tmpDir,
      port: 0,
      host: '127.0.0.1',
    })

    const baseUrl = `http://127.0.0.1:${handle.port}`

    try {
      // 1. Missing Authorization header
      const missingRes = await fetch(`${baseUrl}/api/projects`)
      expect(missingRes.status).toBe(401)

      // 2. Malformed header (Basic instead of Bearer)
      const basicRes = await fetch(`${baseUrl}/api/projects`, {
        headers: { Authorization: 'Basic dXNlcjpwYXNz' },
      })
      expect(basicRes.status).toBe(401)

      // 3. Forged Bearer token
      const forgedRes = await fetch(`${baseUrl}/api/projects`, {
        headers: { Authorization: 'Bearer esc_live_forgedtoken1234567890abcdef' },
      })
      expect(forgedRes.status).toBe(401)

      // 4. Valid Bearer token succeeds
      const validRes = await fetch(`${baseUrl}/api/projects`, {
        headers: { Authorization: `Bearer ${key}` },
      })
      expect(validRes.status).toBe(200)
    } finally {
      await handle.close()
    }
  })
})

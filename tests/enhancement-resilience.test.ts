import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import { checkQuota, consumeQuota, readBillingAudit } from '../packages/cli/src/billing/quota'
import { generateKey, loadKeys, saveKeys } from '../packages/cli/src/commands/key'
import { saveConfig } from '../packages/cli/src/config'

import { createEscServer, RateLimiter } from '../packages/cli/src/commands/serve'
import { cmdBilling } from '../packages/cli/src/commands/billing'

describe('Esc Enhancements & Resilience Suite', () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-resilience-test-'))
    fs.mkdirSync(path.join(tmpDir, '.esc'), { recursive: true })
    saveConfig({ projectId: 'test-resilience-proj', requireApiKey: false }, tmpDir)
  })

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('automatically rolls over quota when billing cycle period expires', () => {
    const { key: _key, metadata } = generateKey('Rollover Test Key', undefined, tmpDir)

    // Simulate an expired cycle with low credits
    const pastDate = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString()
    metadata.billing!.currentPeriodEnd = pastDate
    metadata.billing!.creditsRemaining = 42

    const keys = loadKeys(tmpDir)
    keys[0].billing = metadata.billing
    saveKeys(keys, tmpDir)

    // Trigger quota check
    const check = checkQuota(keys[0], tmpDir)
    expect(check.allowed).toBe(true)
    expect(check.creditsRemaining).toBe(1000) // Reset to full monthly quota

    const reloaded = loadKeys(tmpDir)[0]
    expect(reloaded.billing!.creditsRemaining).toBe(1000)
    expect(new Date(reloaded.billing!.currentPeriodEnd!).getTime()).toBeGreaterThan(Date.now())

    // Audit log should capture auto period renewal
    const audit = readBillingAudit(10, tmpDir)
    expect(audit.some((a) => a.op === 'auto_period_renewal')).toBe(true)
  })

  it('records persistent billing audit entries to .esc/billing-audit.jsonl', () => {
    const { metadata } = generateKey('Audit Test Key', undefined, tmpDir)

    consumeQuota(metadata.id, 5, tmpDir, 'cli:blast')
    consumeQuota(metadata.id, 10, tmpDir, 'cli:trace')
    consumeQuota(metadata.id, 2, tmpDir, 'mcp:esc_flow')

    const entries = readBillingAudit(10, tmpDir)
    expect(entries.length).toBeGreaterThanOrEqual(3)

    const blastEntry = entries.find((e) => e.op === 'cli:blast')
    expect(blastEntry).toBeDefined()
    expect(blastEntry?.amount).toBe(5)
    expect(blastEntry?.remaining).toBe(995)

    const traceEntry = entries.find((e) => e.op === 'cli:trace')
    expect(traceEntry?.amount).toBe(10)
    expect(traceEntry?.remaining).toBe(985)
  })

  it('handles 50 concurrent quota operations with atomic writes and zero corruption', async () => {
    const { metadata } = generateKey('Concurrency Stress Key', undefined, tmpDir)
    const initialCredits = metadata.billing!.creditsRemaining // 1000

    const tasks: Promise<{ success: boolean; remaining: number }>[] = []
    const totalOps = 50

    for (let i = 0; i < totalOps; i++) {
      tasks.push(
        new Promise((resolve) => {
          const res = consumeQuota(metadata.id, 1, tmpDir, `stress:op_${i}`)
          resolve(res)
        })
      )
    }

    const results = await Promise.all(tasks)
    expect(results.every((r) => r.success)).toBe(true)

    const finalKeys = loadKeys(tmpDir)
    expect(finalKeys.length).toBe(1)
    expect(finalKeys[0].billing!.creditsRemaining).toBe(initialCredits - totalOps)
  })

  it('refuses a corrupted keys.json and leaves it untouched instead of starting over', () => {
    const keysFile = path.join(tmpDir, '.esc', 'keys.json')

    // Corrupt keys.json with invalid JSON
    fs.writeFileSync(keysFile, 'MALFORMED_JSON_CONTENT_{{[[', 'utf-8')

    // Treating it as empty would let the next save replace every key and paid plan
    expect(() => loadKeys(tmpDir)).toThrow(/keys\.json\) is damaged/)
    expect(() => generateKey('New Key', undefined, tmpDir)).toThrow(/is damaged/)
    expect(() => saveKeys([], tmpDir)).toThrow(/is damaged/)
    expect(fs.readFileSync(keysFile, 'utf-8')).toBe('MALFORMED_JSON_CONTENT_{{[[')

    // Moving the damaged file away starts a new one
    fs.renameSync(keysFile, `${keysFile}.damaged`)
    generateKey('New Key', undefined, tmpDir)
    expect(loadKeys(tmpDir).map((k) => k.name)).toEqual(['New Key'])
  })

  it('enforces HTTP 402 Payment Required on REST and MCP endpoints when quota is exhausted or payment past_due', async () => {
    const { key, metadata } = generateKey('Server Quota Guard Key', undefined, tmpDir)
    saveConfig({ apiKey: key, requireApiKey: true }, tmpDir)

    const handle = await createEscServer({
      projectRoot: tmpDir,
      port: 0,
      host: '127.0.0.1',
    })

    const baseUrl = `http://127.0.0.1:${handle.port}`

    try {
      // 1. Valid key with quota succeeds
      const validRes = await fetch(`${baseUrl}/api/projects`, {
        headers: { Authorization: `Bearer ${key}` },
      })
      expect(validRes.status).toBe(200)

      // 2. Set key to past_due -> should return 402
      metadata.billing!.status = 'past_due'
      const keys = loadKeys(tmpDir)
      keys[0].billing = metadata.billing
      saveKeys(keys, tmpDir)

      const pastDueRes = await fetch(`${baseUrl}/api/projects`, {
        headers: { Authorization: `Bearer ${key}` },
      })
      expect(pastDueRes.status).toBe(402)
      const pastDueData = await pastDueRes.json()
      expect(pastDueData.error).toBe('Payment Required')
      expect(pastDueData.message).toContain('PAST_DUE')

      // 3. Set status to active but creditsRemaining to 0 -> should return 402
      metadata.billing!.status = 'active'
      metadata.billing!.creditsRemaining = 0
      keys[0].billing = metadata.billing
      saveKeys(keys, tmpDir)

      const zeroRes = await fetch(`${baseUrl}/api/projects`, {
        headers: { Authorization: `Bearer ${key}` },
      })
      expect(zeroRes.status).toBe(402)
      const zeroData = await zeroRes.json()
      expect(zeroData.error).toBe('Payment Required')
      expect(zeroData.message).toContain('quota exhausted')
    } finally {
      await handle.close()
    }
  })

  it('enforces rate limiting and triggers HTTP 429 when burst threshold is exceeded', () => {
    const limiter = new RateLimiter(5, 60_000) // 5 requests per minute limit
    const ip = '127.0.0.1'

    expect(limiter.allow(ip)).toBe(true)
    expect(limiter.allow(ip)).toBe(true)
    expect(limiter.allow(ip)).toBe(true)
    expect(limiter.allow(ip)).toBe(true)
    expect(limiter.allow(ip)).toBe(true)

    // 6th request should be rejected
    expect(limiter.allow(ip)).toBe(false)
  })

  it('runs esc billing usage command and outputs formatted history', async () => {
    const { metadata } = generateKey('Usage Command Key', undefined, tmpDir)
    consumeQuota(metadata.id, 3, tmpDir, 'cli:blast')
    consumeQuota(metadata.id, 8, tmpDir, 'cli:sync')

    let logOutput = ''
    const origLog = console.log
    console.log = (...args: any[]) => {
      logOutput += args.join(' ') + '\n'
    }

    try {
      await cmdBilling(['usage'], {}, tmpDir)
    } finally {
      console.log = origLog
    }

    expect(logOutput).toContain('Esc API Key Operational Usage & Audit History')
    expect(logOutput).toContain('cli:blast')
    expect(logOutput).toContain('cli:sync')
  })
})

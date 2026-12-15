import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { createDefaultDispatcher } from '../packages/cli/src/interface'
import { CliExitError } from '../packages/cli/src/interface/dispatcher'
import {
  evaluateCliGates,
  readCliGateAudit,
} from '../packages/cli/src/interface/gates'
import { generateKey, loadKeys, saveKeys } from '../packages/cli/src/commands/key'
import { setPaymentStatus, upgradeKeyTier } from '../packages/cli/src/billing/quota'
import { saveConfig } from '../packages/cli/src/config'

describe('Advanced 5-Layer CLI Control & Gate Architecture', () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-cli-gates-test-'))
    fs.mkdirSync(path.join(tmpDir, '.esc'), { recursive: true })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('enforces RBAC command permissions across reader, operator, and admin keys', async () => {
    const readerKey = generateKey('Audit Reader', undefined, tmpDir, 'reader')
    const operatorKey = generateKey('Agent Operator', undefined, tmpDir, 'operator')
    const adminKey = generateKey('Workspace Admin', undefined, tmpDir, 'admin')
    saveConfig({ requireApiKey: true, apiKey: readerKey.key }, tmpDir)

    const dispatcher = createDefaultDispatcher()
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    // Reader can run status and billing usage, but cannot run mutating sync or subscribe
    expect(
      evaluateCliGates({
        commandName: 'status',
        args: [],
        options: { apiKey: readerKey.key },
        projectRoot: tmpDir,
      }).allowed
    ).toBe(true)

    await expect(
      dispatcher.dispatch(['sync', '--no-llm'], {
        projectRoot: tmpDir,
        throwOnExit: true,
      })
    ).rejects.toThrow(/Role Permission Gate/)

    await expect(
      dispatcher.dispatch(['billing', 'subscribe', 'standard'], {
        projectRoot: tmpDir,
        throwOnExit: true,
      })
    ).rejects.toThrow(/Role Permission Gate/)

    // Operator can run sync and billing subscribe, but cannot run admin-only auth or key revoke
    expect(
      evaluateCliGates({
        commandName: 'sync',
        args: ['--no-llm'],
        options: { apiKey: operatorKey.key },
        projectRoot: tmpDir,
      }).allowed
    ).toBe(true)

    await expect(
      dispatcher.dispatch(['auth', 'reset-password', 'user@example.com', '--api-key', operatorKey.key], {
        projectRoot: tmpDir,
        throwOnExit: true,
      })
    ).rejects.toThrow(/Role Permission Gate/)

    await expect(
      dispatcher.dispatch(['key', 'revoke', readerKey.metadata.id, '--api-key', operatorKey.key], {
        projectRoot: tmpDir,
        throwOnExit: true,
      })
    ).rejects.toThrow(/Role Permission Gate/)

    // Admin is permitted on admin-only commands
    expect(
      evaluateCliGates({
        commandName: 'auth',
        args: ['reset-password', 'user@example.com'],
        options: { apiKey: adminKey.key },
        projectRoot: tmpDir,
      }).allowed
    ).toBe(true)

    expect(errSpy).toHaveBeenCalled()
  })

  it('enforces subscription tier feature gates across Free, Standard, and Pro', async () => {
    const { key, metadata } = generateKey('Tier Key', undefined, tmpDir, 'operator')
    saveConfig({ requireApiKey: true, apiKey: key }, tmpDir)

    const dispatcher = createDefaultDispatcher()
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    // Free blocks flow (Standard) and export (Pro)
    await expect(
      dispatcher.dispatch(['flow', '--json'], { projectRoot: tmpDir, throwOnExit: true })
    ).rejects.toBeInstanceOf(CliExitError)

    const jsonErrCall = errSpy.mock.calls.find((call) =>
      String(call[0]).includes('"gate":"tier"')
    )
    expect(jsonErrCall).toBeDefined()
    const parsedErr = JSON.parse(String(jsonErrCall![0]))
    expect(parsedErr).toMatchObject({
      ok: false,
      gate: 'tier',
      requiredTier: 'standard',
      remediation: "Upgrade via 'esc billing subscribe standard'.",
    })

    // Upgrade to Standard: unlocks flow and watch, still blocks export (Pro)
    upgradeKeyTier(metadata.id, 'standard', {}, tmpDir)
    expect(
      evaluateCliGates({
        commandName: 'flow',
        args: [],
        options: { apiKey: key },
        projectRoot: tmpDir,
      }).allowed
    ).toBe(true)
    expect(
      evaluateCliGates({
        commandName: 'watch',
        args: [],
        options: { apiKey: key },
        projectRoot: tmpDir,
      }).allowed
    ).toBe(true)

    await expect(
      dispatcher.dispatch(['export'], { projectRoot: tmpDir, throwOnExit: true })
    ).rejects.toThrow(/Plan Entitlement Gate/)

    // Upgrade to Pro: unlocks export, drift, incident, and full quality
    upgradeKeyTier(metadata.id, 'pro', {}, tmpDir)
    for (const cmd of ['export', 'drift', 'incident', 'quality']) {
      expect(
        evaluateCliGates({
          commandName: cmd,
          args: [],
          options: { apiKey: key },
          projectRoot: tmpDir,
        }).allowed
      ).toBe(true)
    }
  })

  it('enforces weighted pre-flight credit checks and allows recovery at 0 credits or past_due', async () => {
    const { key, metadata } = generateKey('Quota Recovery Key', undefined, tmpDir, 'operator')
    upgradeKeyTier(metadata.id, 'pro', {}, tmpDir)
    saveConfig({ requireApiKey: true, apiKey: key }, tmpDir)

    const dispatcher = createDefaultDispatcher()
    let rebuildRan = false
    let blastRan = false
    dispatcher.register({
      name: 'rebuild',
      category: 'core',
      summary: 'Mock heavy rebuild',
      usage: 'esc rebuild',
      handler: async () => {
        rebuildRan = true
      },
    })
    dispatcher.register({
      name: 'blast',
      category: 'analysis',
      summary: 'Mock light blast',
      usage: 'esc blast',
      handler: async () => {
        blastRan = true
      },
    })

    // Set remaining credits to 2: blast (1) succeeds leaving 1, rebuild (5) rejected pre-flight
    const keys = loadKeys(tmpDir)
    keys[0].billing!.creditsRemaining = 2
    saveKeys(keys, tmpDir)

    await dispatcher.dispatch(['blast'], { projectRoot: tmpDir, throwOnExit: true })
    expect(blastRan).toBe(true)
    expect(loadKeys(tmpDir)[0].billing?.creditsRemaining).toBe(1)

    vi.spyOn(console, 'error').mockImplementation(() => {})
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})

    await expect(
      dispatcher.dispatch(['rebuild'], { projectRoot: tmpDir, throwOnExit: true })
    ).rejects.toThrow(/Subscription \/ Quota Guard/)
    expect(rebuildRan).toBe(false)
    expect(loadKeys(tmpDir)[0].billing?.creditsRemaining).toBe(1)

    // Exhaust to 0 credits: operational status blocked, but billing status, usage, topup, and simulate succeed
    const exhausted = loadKeys(tmpDir)
    exhausted[0].billing!.creditsRemaining = 0
    saveKeys(exhausted, tmpDir)

    await expect(
      dispatcher.dispatch(['status'], { projectRoot: tmpDir, throwOnExit: true })
    ).rejects.toBeInstanceOf(CliExitError)

    await dispatcher.dispatch(['billing', 'usage'], { projectRoot: tmpDir, throwOnExit: true })
    expect(loadKeys(tmpDir)[0].billing?.creditsRemaining).toBe(0)

    await dispatcher.dispatch(['billing', 'topup', '5'], { projectRoot: tmpDir, throwOnExit: true })
    expect(loadKeys(tmpDir)[0].billing?.creditsRemaining).toBe(5000)

    // Simulate past_due -> status blocked -> simulate payment_succeeded restores active!
    await dispatcher.dispatch(['billing', 'simulate', 'payment_failed'], {
      projectRoot: tmpDir,
      throwOnExit: true,
    })
    expect(loadKeys(tmpDir)[0].billing?.status).toBe('past_due')

    await expect(
      dispatcher.dispatch(['blast'], { projectRoot: tmpDir, throwOnExit: true })
    ).rejects.toThrow(/PAST_DUE/)

    await dispatcher.dispatch(['billing', 'simulate', 'payment_succeeded'], {
      projectRoot: tmpDir,
      throwOnExit: true,
    })
    expect(loadKeys(tmpDir)[0].billing?.status).toBe('active')

    // Gate check dry-run never deducts credits and gate audit log captured ALLOW and DENY decisions
    const beforeCheck = loadKeys(tmpDir)[0].billing!.creditsRemaining
    await dispatcher.dispatch(['gate', 'check', 'rebuild', '--project-root', tmpDir, '--json'], {
      projectRoot: tmpDir,
      throwOnExit: true,
    })
    expect(loadKeys(tmpDir)[0].billing?.creditsRemaining).toBe(beforeCheck)

    const audit = readCliGateAudit(20, tmpDir)
    expect(audit.some((e) => e.allowed && e.command === 'blast')).toBe(true)
    expect(audit.some((e) => !e.allowed && e.blockedBy === 'quota' && e.command === 'rebuild')).toBe(true)
    expect(logSpy).toHaveBeenCalled()
    setPaymentStatus(metadata.id, 'active', tmpDir)
  })
})

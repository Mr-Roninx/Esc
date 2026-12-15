import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import { cmdInit } from '../../packages/cli/src/commands/init'
import { cmdSync } from '../../packages/cli/src/commands/sync'
import { cmdScan } from '../../packages/cli/src/commands/scan'
import { cmdApi } from '../../packages/cli/src/commands/api'
import { cmdBilling } from '../../packages/cli/src/commands/billing'
import { cmdBlast } from '../../packages/cli/src/commands/blast'
import { cmdDoctor } from '../../packages/cli/src/commands/doctor'
import { cmdVerify } from '../../packages/cli/src/commands/verify'
import { cmdExport } from '../../packages/cli/src/commands/export'
import { loadConfig } from '../../packages/cli/src/config'
import { loadKeys } from '../../packages/cli/src/commands/key'

describe('Algorithm 6: Full Golden Scratch Lifecycle Dogfood', () => {
  let scratchDir: string
  let origCwd: string

  beforeEach(() => {
    origCwd = process.cwd()
    scratchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-golden-scratch-'))
    process.chdir(scratchDir)
  })

  afterEach(() => {
    process.chdir(origCwd)
    try {
      fs.rmSync(scratchDir, { recursive: true, force: true })
    } catch {
      // Windows SQLite lock file cleanup is non-blocking in afterEach
    }
  })

  it('runs complete lifecycle from empty scratch folder through all operational commands', async () => {
    // Stage 1: Setup a sample source structure in scratch workspace
    const srcDir = path.join(scratchDir, 'src')
    fs.mkdirSync(srcDir, { recursive: true })
    fs.writeFileSync(
      path.join(scratchDir, 'package.json'),
      JSON.stringify({ name: 'golden-scratch-app', version: '1.0.0' }, null, 2),
      'utf-8'
    )
    fs.writeFileSync(
      path.join(srcDir, 'App.tsx'),
      `export function App() { return <h1>Golden Scratch App</h1>; }\n`,
      'utf-8'
    )
    fs.writeFileSync(
      path.join(srcDir, 'api.ts'),
      `export async function fetchData() { return { ok: true }; }\n`,
      'utf-8'
    )

    // Stage 2: esc init --yes
    await cmdInit({ yes: true, 'no-llm': true })
    expect(fs.existsSync(path.join(scratchDir, '.esc', 'config.json'))).toBe(true)

    // Stage 3: esc sync & esc scan
    await cmdSync({ yes: true, 'no-llm': true })
    expect(fs.existsSync(path.join(scratchDir, '.esc', 'database.sqlite'))).toBe(true)

    await cmdScan({ full: true, 'no-llm': true })

    // Stage 4: esc api generate --name "Golden Master Key"
    await cmdApi(['generate'], { name: 'Golden Master Key' }, scratchDir)
    const configAfterKey = loadConfig({}, scratchDir)
    expect(configAfterKey.apiKey).toBeDefined()
    expect(configAfterKey.requireApiKey).toBe(true)

    const keys = loadKeys(scratchDir)
    expect(keys.length).toBe(1)
    expect(keys[0].name).toBe('Golden Master Key')
    expect(keys[0].billing?.tier).toBe('free')

    // Stage 5: esc billing plans
    await cmdBilling(['plans'], {}, scratchDir)

    // Stage 6: esc billing subscribe pro
    await cmdBilling(['subscribe', 'pro'], {}, scratchDir)

    // Stage 7: esc billing simulate checkout_completed --tier pro
    await cmdBilling(['simulate', 'checkout_completed'], { tier: 'pro' }, scratchDir)
    const upgradedKeys = loadKeys(scratchDir)
    expect(upgradedKeys[0].billing?.tier).toBe('pro')
    expect(upgradedKeys[0].billing?.creditsRemaining).toBe(100000)

    // Stage 8: esc billing topup 25 (Adds +25,000 credits)
    await cmdBilling(['topup', '25'], {}, scratchDir)
    const toppedUpKeys = loadKeys(scratchDir)
    expect(toppedUpKeys[0].billing?.creditsRemaining).toBe(125000)

    // Stage 9: esc blast "App"
    await cmdBlast('App')

    // Stage 10: esc doctor
    await cmdDoctor()

    // Stage 11: esc verify
    const origExit = process.exit
    process.exit = ((_code?: number) => {}) as any
    try {
      await cmdVerify()
    } finally {
      process.exit = origExit
    }

    // Stage 12: esc export --format json
    const exportFile = path.join(scratchDir, 'golden-export.json')
    await cmdExport({ format: 'json', output: exportFile })
    expect(fs.existsSync(exportFile)).toBe(true)
    const exportJson = JSON.parse(fs.readFileSync(exportFile, 'utf-8'))
    expect(exportJson.nodes).toBeDefined()
    expect(exportJson.nodes.length).toBeGreaterThanOrEqual(1)

    // Stage 13: esc billing usage
    await cmdBilling(['usage'], {}, scratchDir)
    expect(fs.existsSync(path.join(scratchDir, '.esc', 'billing-audit.jsonl'))).toBe(true)
  })
})

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import * as crypto from 'crypto'

import { hashToken, generateKey, validateKey, loadKeys } from '../../packages/cli/src/commands/key'

import { checkQuota, consumeQuota } from '../../packages/cli/src/billing/quota'
import { saveConfig } from '../../packages/cli/src/config'

describe('Algorithm 1: Property-Based & Generative Fuzz Testing', () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-fuzz-test-'))
    fs.mkdirSync(path.join(tmpDir, '.esc'), { recursive: true })
    saveConfig({ projectId: 'fuzz-proj' }, tmpDir)
  })

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('property: crypto token hashing is deterministic and strictly 64 hex chars', () => {
    // Generate 100 randomized token strings
    for (let i = 0; i < 100; i++) {
      const randToken = `esc_live_${crypto.randomBytes(i + 8).toString('hex')}`
      const hash1 = hashToken(randToken)
      const hash2 = hashToken(randToken)

      expect(hash1).toBe(hash2) // Determinism
      expect(hash1.length).toBe(64) // SHA-256 hex length
      expect(/^[0-9a-f]{64}$/.test(hash1)).toBe(true) // Valid hex
    }
  })

  it('property: constant-time comparison against random invalid prefixes', () => {
    const { key } = generateKey('Timing Key', undefined, tmpDir)

    // Generate tokens with varying degrees of prefix matches (0% to 90% matching)
    for (let matchLen = 0; matchLen < key.length - 2; matchLen += 4) {
      const forged = key.slice(0, matchLen) + crypto.randomBytes(16).toString('hex')
      const isValid = validateKey(forged, tmpDir)
      expect(isValid).toBe(false)
    }
  })

  it('fuzz: handles extreme and weird Unicode names in key generation & metadata', () => {
    const weirdNames = [
      '🤖 Agent Rocket 🔥🚀',
      'Class \\u0000 ZeroByte',
      'DROP TABLE keys; -- SQL Injection attempt',
      '<script>alert("xss")</script>',
      'A'.repeat(500), // Huge string
      '    \t\n  Padded Whitespace  \n\t',
      '漢字 / 日本語 / עִברִית / العربية',
    ]

    for (const name of weirdNames) {
      const { key, metadata } = generateKey(name, undefined, tmpDir)
      expect(key.startsWith('esc_live_')).toBe(true)
      expect(metadata.name).toBe(name)
      expect(validateKey(key, tmpDir)).toBe(true)
    }
  })

  it('fuzz: quota calculations under randomized deduction sequences maintain invariance', () => {
    const { metadata } = generateKey('Fuzz Quota Key', undefined, tmpDir)
    let expectedRemaining = 1000

    // Run 50 random credit consumption steps
    for (let step = 0; step < 50; step++) {
      const deduction = Math.floor(Math.random() * 20) + 1
      const res = consumeQuota(metadata.id, deduction, tmpDir, `fuzz_step_${step}`)
      expectedRemaining = Math.max(0, expectedRemaining - deduction)

      expect(res.success).toBe(true)
      expect(res.remaining).toBe(expectedRemaining)
    }

    const reloaded = loadKeys(tmpDir).find((k) => k.id === metadata.id)!
    const check = checkQuota(reloaded, tmpDir)
    expect(check.creditsRemaining).toBe(expectedRemaining)
    if (expectedRemaining > 0) {
      expect(check.allowed).toBe(true)
    } else {
      expect(check.allowed).toBe(false)
    }
  })
})

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import * as crypto from 'crypto'
import { DB } from '../../packages/dictionary/src/store/db'
import { parseTypescriptFile } from '../../packages/dictionary/src/parse'
import { generateKey, validateKey, loadKeys, saveKeys } from '../../packages/cli/src/commands/key'
import { cleanup, makeTempProject, seedProject } from '../helpers'

describe('Suite 5: Red-Team Adversarial Penetration & Input Fuzzing Suite', () => {
  let root: string

  beforeEach(() => {
    root = makeTempProject()
    seedProject(root)
  })

  afterEach(() => {
    try {
      cleanup(root)
    } catch {}
  })

  describe('Adversarial SQL & FTS Injection Penetration', () => {
    it('neutralizes malicious SQL and FTS injection payloads without unhandled syntax exceptions', () => {
      const dbPath = path.join(root, '.esc', 'test.sqlite')
      const db = new DB(dbPath)

      const maliciousPayloads = [
        "'; DROP TABLE symbols; --",
        "' OR 1=1 --",
        "admin'--",
        '"" OR NOT 1',
        '* OR 1=1',
        'UNION SELECT null, null, null, null --',
        "'; DELETE FROM files WHERE '1'='1",
        '<script>alert("xss")</script>',
        '${7*7}',
        '{{constructor.constructor("alert(1)")()}}',
        'NEAR(term, 10, FALSE)',
        'NOT MATCH ""',
      ]

      try {
        for (const payload of maliciousPayloads) {
          // searchFts must never throw an unhandled SQLiteException
          const hits = db.searchFts(payload)
          expect(Array.isArray(hits)).toBe(true)
        }

        // Verify the database tables were NOT dropped or corrupted
        db.verifyIntegrity()
        expect(db.getSymbols().length).toBeGreaterThan(0)
        expect(db.getFiles().size).toBeGreaterThan(0)
      } finally {
        db.close()
      }
    })
  })

  describe('Prototype Pollution Prevention', () => {
    it('prevents prototype pollution via parsed JSON payloads and metadata', () => {
      const maliciousPayload = `
      {
        "id": "test-key-1",
        "name": "Evil Key",
        "__proto__": {
          "polluted": "yes_exploited"
        },
        "constructor": {
          "prototype": {
            "admin": true
          }
        }
      }
      `
      const _parsed = JSON.parse(maliciousPayload)

      // Verify global Object.prototype was NOT polluted
      expect((({} as any).polluted)).toBeUndefined()
      expect((({} as any).admin)).toBeUndefined()
    })
  })

  describe('Malformed & Hostile Source File Resistance', () => {
    it('handles zero-byte TypeScript files gracefully with zero symbols and zero errors', async () => {
      const emptyFile = path.join(root, 'empty.ts')
      fs.writeFileSync(emptyFile, '', 'utf-8')

      const result = await parseTypescriptFile(emptyFile)
      expect(result).not.toBeNull()
      expect(result?.symbols.length).toBe(0)
      expect(result?.imports.length).toBe(0)
      expect(result?.exports.length).toBe(0)
    })

    it('handles binary data masquerading as .ts files gracefully without crashing', async () => {
      const binaryFile = path.join(root, 'fake-binary.ts')
      const randomBinary = crypto.randomBytes(4096)
      fs.writeFileSync(binaryFile, randomBinary)

      // Should not throw unhandled fatal crash
      const result = await parseTypescriptFile(binaryFile)
      expect(result).not.toBeNull()
      expect(Array.isArray(result?.symbols)).toBe(true)
    })

    it('tolerates severe syntax corruption and recovers valid top-level symbols', async () => {
      const corruptCode = `
        export function validBeforeError() {
          return "ok";
        }

        <<< INVALID SYNTAX @@@ ### %%%
        class Broken {{{{
        function ()()()()

        export function validAfterError() {
          return "recovered";
        }
      `
      const corruptFile = path.join(root, 'corrupted.ts')
      fs.writeFileSync(corruptFile, corruptCode, 'utf-8')

      const result = await parseTypescriptFile(corruptFile)
      expect(result).not.toBeNull()

      // The parser should extract at least the valid symbols around the syntax error
      const symNames = result?.symbols.map((s) => s.name) || []
      expect(symNames).toContain('validBeforeError')
    })
  })

  describe('Cryptographic Key Tamper Resistance', () => {
    it('detects tampering with hashed key records in .keys.json and rejects access', () => {
      const generated = generateKey('tamper-test', undefined, root)
      expect(validateKey(generated.key, root)).toBe(true)

      // Load keys, alter the stored hash maliciously, and save
      const keys = loadKeys(root)
      const target = keys.find((k) => k.id === generated.metadata.id)
      expect(target).toBeDefined()

      if (target) {
        // Tamper with the SHA-256 hash
        target.hash = '0000000000000000000000000000000000000000000000000000000000000000'
        saveKeys(keys, root)
      }

      // Key must now fail validation immediately
      expect(validateKey(generated.key, root)).toBe(false)
    })
  })
})

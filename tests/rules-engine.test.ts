import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import { ArchitectureRuleEngine, JsonlStore, Scanner } from '@esc/dictionary'

const TEST_ROOT = path.resolve(__dirname, '../.tmp-rules-test')

function cleanup(dir: string): void {
  if (fs.existsSync(dir)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      // ignore
    }
  }
}

describe('Phase 2: Architecture Rules Engine & Monorepo Scoping', () => {
  beforeEach(() => {
    cleanup(TEST_ROOT)
    fs.mkdirSync(path.join(TEST_ROOT, '.esc', 'graph'), { recursive: true })
  })

  afterEach(() => {
    cleanup(TEST_ROOT)
  })

  it('detects circular dependencies across import edges', () => {
    const store = new JsonlStore(TEST_ROOT)
    // Create cycle: a -> b -> c -> a
    store.upsertEdge({
      from: 'file:src/a.ts',
      to: 'file:src/b.ts',
      kind: 'imports',
      source: 'parsed',
      resolved: true,
    })
    store.upsertEdge({
      from: 'file:src/b.ts',
      to: 'file:src/c.ts',
      kind: 'imports',
      source: 'parsed',
      resolved: true,
    })
    store.upsertEdge({
      from: 'file:src/c.ts',
      to: 'file:src/a.ts',
      kind: 'imports',
      source: 'parsed',
      resolved: true,
    })

    const engine = new ArchitectureRuleEngine(TEST_ROOT, store)
    const violations = engine.check()

    const cycleViolations = violations.filter((v) => v.ruleId === 'no-circular-dependencies')
    expect(cycleViolations.length).toBeGreaterThan(0)
    expect(cycleViolations[0].message).toContain('Circular dependency detected')
  })

  it('evaluates declarative layer matrix boundaries and active vs expired exceptions', () => {
    const store = new JsonlStore(TEST_ROOT)

    // UI importing DB
    store.upsertEdge({
      from: 'file:src/ui/dashboard.tsx',
      to: 'file:src/db/connection.ts',
      kind: 'imports',
      source: 'parsed',
      resolved: true,
    })

    // Another UI importing DB with active exception
    store.upsertEdge({
      from: 'file:src/ui/legacy-chart.tsx',
      to: 'file:src/db/connection.ts',
      kind: 'imports',
      source: 'parsed',
      resolved: true,
    })

    // Third UI importing DB with expired exception
    store.upsertEdge({
      from: 'file:src/ui/expired-view.tsx',
      to: 'file:src/db/connection.ts',
      kind: 'imports',
      source: 'parsed',
      resolved: true,
    })

    // Write custom rules.json with exceptions
    const rulesConfig = {
      layers: {
        presentation: { patterns: ['ui'], allowed: ['application'] },
        infrastructure: { patterns: ['db'], allowed: [] },
      },
      rules: [
        {
          id: 'no-ui-database-access',
          from: 'presentation',
          forbid: 'infrastructure',
          severity: 'error',
          exceptions: [
            {
              target: 'src/ui/legacy-chart.tsx',
              reason: 'Temporary migration waiver',
              expires: '2099-01-01', // Active
            },
            {
              target: 'src/ui/expired-view.tsx',
              reason: 'Expired migration waiver',
              expires: '2020-01-01', // Expired
            },
          ],
        },
      ],
    }

    fs.writeFileSync(
      path.join(TEST_ROOT, '.esc', 'rules.json'),
      JSON.stringify(rulesConfig, null, 2),
      'utf-8'
    )

    const engine = new ArchitectureRuleEngine(TEST_ROOT, store)
    const violations = engine.check()

    // 1. src/ui/dashboard.tsx has NO exception -> should violate
    const unexempt = violations.find((v) => v.file === 'src/ui/dashboard.tsx')
    expect(unexempt).toBeDefined()
    expect(unexempt?.exceptionStatus).toBe('none')

    // 2. src/ui/legacy-chart.tsx has ACTIVE exception -> should be suppressed
    const active = violations.find((v) => v.file === 'src/ui/legacy-chart.tsx')
    expect(active).toBeUndefined()

    // 3. src/ui/expired-view.tsx has EXPIRED exception -> should violate with 'expired' status
    const expired = violations.find((v) => v.file === 'src/ui/expired-view.tsx')
    expect(expired).toBeDefined()
    expect(expired?.exceptionStatus).toBe('expired')
  })

  it('scans files restricted to a monorepo scope prefix', () => {
    // Setup nested files
    fs.mkdirSync(path.join(TEST_ROOT, 'packages', 'cli', 'src'), { recursive: true })
    fs.mkdirSync(path.join(TEST_ROOT, 'packages', 'dictionary', 'src'), { recursive: true })
    fs.writeFileSync(path.join(TEST_ROOT, 'packages', 'cli', 'src', 'index.ts'), 'export {}')
    fs.writeFileSync(path.join(TEST_ROOT, 'packages', 'dictionary', 'src', 'index.ts'), 'export {}')

    // Scanner without scope
    const fullScanner = new Scanner(TEST_ROOT)
    const fullResult = fullScanner.scan()
    expect(fullResult.all).toContain('packages/cli/src/index.ts')
    expect(fullResult.all).toContain('packages/dictionary/src/index.ts')

    // Scanner with scope
    const scopedScanner = new Scanner(TEST_ROOT, 4, 'packages/cli')
    const scopedResult = scopedScanner.scan()
    expect(scopedResult.all).toContain('packages/cli/src/index.ts')
    expect(scopedResult.all).not.toContain('packages/dictionary/src/index.ts')
  })
})

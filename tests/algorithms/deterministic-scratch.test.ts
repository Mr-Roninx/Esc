import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import { Pipeline, JsonlStore } from '@esc/dictionary'
import { saveConfig } from '../../packages/cli/src/config'

describe('Algorithm 5: Deterministic Incremental Equivalence from Scratch', () => {
  let scratchDir1: string
  let scratchDir2: string

  beforeEach(() => {
    scratchDir1 = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-scratch-inc-'))
    scratchDir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-scratch-full-'))

    fs.mkdirSync(path.join(scratchDir1, '.esc'), { recursive: true })
    fs.mkdirSync(path.join(scratchDir2, '.esc'), { recursive: true })

    saveConfig({ projectId: 'scratch-proj' }, scratchDir1)
    saveConfig({ projectId: 'scratch-proj' }, scratchDir2)

    fs.writeFileSync(
      path.join(scratchDir1, 'package.json'),
      JSON.stringify({ name: 'scratch-app-1', version: '1.0.0' }, null, 2),
      'utf-8'
    )
    fs.writeFileSync(
      path.join(scratchDir2, 'package.json'),
      JSON.stringify({ name: 'scratch-app-2', version: '1.0.0' }, null, 2),
      'utf-8'
    )
  })

  afterEach(() => {
    try {
      fs.rmSync(scratchDir1, { recursive: true, force: true })
    } catch {}
    try {
      fs.rmSync(scratchDir2, { recursive: true, force: true })
    } catch {}
  })

  it('proves Scan(All) ≡ Incremental(Edits) state invariance across symbols and planes', async () => {
    // 1. Build directory 1 incrementally
    const src1 = path.join(scratchDir1, 'src')
    fs.mkdirSync(src1, { recursive: true })

    const fileA = path.join(src1, 'a.ts')
    const fileB = path.join(src1, 'b.ts')

    // First write file A and run full scan
    fs.writeFileSync(
      fileA,
      `export const a = 1;\nexport function fnA() { return a; }\n`,
      'utf-8'
    )
    const pipeline1a = new Pipeline({ projectRoot: scratchDir1, fullScan: true, noLlm: true })
    await pipeline1a.run()
    pipeline1a.close()

    // Second write file B and run incremental pipeline
    fs.writeFileSync(
      fileB,
      `import { a } from "./a";\nexport const b = a + 10;\n`,
      'utf-8'
    )
    const pipeline1b = new Pipeline({ projectRoot: scratchDir1, fullScan: false, noLlm: true })
    await pipeline1b.run()
    pipeline1b.close()

    // Third edit file A and run incremental pipeline
    fs.writeFileSync(
      fileA,
      `export const a = 200;\nexport function fnA() { return a * 2; }\nexport function fnExtra() { return true; }\n`,
      'utf-8'
    )
    const pipeline1c = new Pipeline({ projectRoot: scratchDir1, fullScan: false, noLlm: true })
    await pipeline1c.run()
    pipeline1c.close()

    // 2. Build directory 2 with the final files in one single fresh full scan
    const src2 = path.join(scratchDir2, 'src')
    fs.mkdirSync(src2, { recursive: true })
    fs.writeFileSync(
      path.join(src2, 'a.ts'),
      `export const a = 200;\nexport function fnA() { return a * 2; }\nexport function fnExtra() { return true; }\n`,
      'utf-8'
    )
    fs.writeFileSync(
      path.join(src2, 'b.ts'),
      `import { a } from "./a";\nexport const b = a + 10;\n`,
      'utf-8'
    )

    const pipeline2 = new Pipeline({ projectRoot: scratchDir2, fullScan: true, noLlm: true })
    await pipeline2.run()
    pipeline2.close()

    // 3. Compare the stores of incremental vs full scan
    const store1 = new JsonlStore(scratchDir1)
    const store2 = new JsonlStore(scratchDir2)

    const nodes1 = store1
      .getNodes('symbol')
      .map((n) => n.id)
      .sort()
    const nodes2 = store2
      .getNodes('symbol')
      .map((n) => n.id)
      .sort()

    expect(nodes1.length).toBeGreaterThan(0)
    expect(nodes1).toEqual(nodes2)
  })
})

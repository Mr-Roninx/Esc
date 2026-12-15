import * as fs from 'fs'
import * as path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { Pipeline, JsonlStore } from '@esc/dictionary'
import { cleanup, makeTempProject } from './helpers'

describe('Incremental Equivalence (Section 13 Invariance)', () => {
  let root1: string | undefined
  let root2: string | undefined

  afterEach(() => {
    if (root1) cleanup(root1)
    if (root2) cleanup(root2)
    root1 = undefined
    root2 = undefined
  })

  it('produces identical graph via incremental edits as a fresh full scan', async () => {
    root1 = makeTempProject()

    // 1. Initial files in root1
    fs.mkdirSync(path.join(root1, 'src'), { recursive: true })
    fs.writeFileSync(path.join(root1, 'package.json'), JSON.stringify({ name: 'equiv-test' }), 'utf-8')
    fs.writeFileSync(path.join(root1, 'src', 'a.ts'), 'export const a = 1\nexport function fnA() { return a }\n', 'utf-8')
    fs.writeFileSync(path.join(root1, 'src', 'b.ts'), 'import { a } from "./a"\nexport const b = a + 1\n', 'utf-8')
    fs.writeFileSync(path.join(root1, 'src', 'c.ts'), 'export const c = 3\n', 'utf-8')

    // Initial full scan on root1
    const p1 = new Pipeline({ projectRoot: root1, noLlm: true, fullScan: true })
    await p1.run()
    p1.close()

    // 2. Incremental edits on root1:
    // Modify b.ts
    fs.writeFileSync(path.join(root1, 'src', 'b.ts'), 'import { a } from "./a"\nexport const b = a + 100\nexport const bNew = true\n', 'utf-8')
    // Delete c.ts
    fs.unlinkSync(path.join(root1, 'src', 'c.ts'))
    // Add d.ts
    fs.writeFileSync(path.join(root1, 'src', 'd.ts'), 'import { b } from "./b"\nexport const d = b * 2\n', 'utf-8')

    // Run incremental pipeline on root1
    const pIncremental = new Pipeline({ projectRoot: root1, noLlm: true, fullScan: false })
    await pIncremental.run()
    pIncremental.close()

    // 3. Now setup root2 with the exact same resulting files from scratch
    root2 = makeTempProject()
    fs.mkdirSync(path.join(root2, 'src'), { recursive: true })
    fs.writeFileSync(path.join(root2, 'package.json'), JSON.stringify({ name: 'equiv-test' }), 'utf-8')
    fs.writeFileSync(path.join(root2, 'src', 'a.ts'), 'export const a = 1\nexport function fnA() { return a }\n', 'utf-8')
    fs.writeFileSync(path.join(root2, 'src', 'b.ts'), 'import { a } from "./a"\nexport const b = a + 100\nexport const bNew = true\n', 'utf-8')
    fs.writeFileSync(path.join(root2, 'src', 'd.ts'), 'import { b } from "./b"\nexport const d = b * 2\n', 'utf-8')

    // Run full scan on root2
    const pFull = new Pipeline({ projectRoot: root2, noLlm: true, fullScan: true })
    await pFull.run()
    pFull.close()

    // 4. Compare stores
    const store1 = new JsonlStore(root1)
    const store2 = new JsonlStore(root2)

    const nodes1 = store1.getNodes().map((n) => n.id).sort()
    const nodes2 = store2.getNodes().map((n) => n.id).sort()

    expect(nodes1).toEqual(nodes2)

    // Check edges
    const edges1 = store1.getEdges().map((e) => `${e.from}->${e.to}->${e.kind}`).sort()
    const edges2 = store2.getEdges().map((e) => `${e.from}->${e.to}->${e.kind}`).sort()

    expect(edges1).toEqual(edges2)

    // Ensure deleted file is not in incremental store
    expect(store1.getNode('file:src/c.ts')).toBeUndefined()
    expect(store1.getNode('file:src/d.ts')).toBeDefined()
  })
})

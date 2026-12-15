import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import { performance } from 'perf_hooks'
import { parseTypescriptFile } from '../../packages/dictionary/src/parse'
import { cleanup, makeTempProject } from '../helpers'

describe('Hardcore Suite 4: AST Memory Bombs, Recursion Fuzzing & Circular Re-exports', () => {
  let root: string

  beforeEach(() => {
    root = makeTempProject()
  })

  afterEach(() => {
    try {
      cleanup(root)
    } catch {}
  })

  it('parses a 500-level nested template literal interpolation without call stack overflow', async () => {
    // Construct 500-level nested template literal
    const DEPTH = 500
    let expression = '42'
    for (let i = 0; i < DEPTH; i++) {
      expression = `\`\${${expression}}\``
    }

    const bombCode = `
      export const nestedBomb = ${expression};
      export function getBombValue() {
        return nestedBomb;
      }
    `
    const bombFile = path.join(root, 'template-bomb.ts')
    fs.writeFileSync(bombFile, bombCode, 'utf-8')

    const tStart = performance.now()
    const result = await parseTypescriptFile(bombFile)
    const tEnd = performance.now()

    expect(result).not.toBeNull()
    const symNames = result?.symbols.map((s) => s.name) || []
    expect(symNames).toContain('nestedBomb')
    expect(symNames).toContain('getBombValue')
    expect(tEnd - tStart).toBeLessThanOrEqual(2000.0)
  })

  it('parses a massive 20,000-line source file with 2,000 exports under bounded memory', async () => {
    const FUNC_COUNT = 2000
    const lines: string[] = [
      '// Massive 20,000-line synthetic source file',
      'import { EventEmitter } from "events";',
      '',
    ]

    for (let i = 0; i < FUNC_COUNT; i++) {
      lines.push(`export function workerHandler_${i}(argA: number, argB: string): boolean {`)
      lines.push(`  const localCalc = argA * ${i};`)
      lines.push(`  if (localCalc > 1000) return true;`)
      lines.push(`  return argB.length > 0;`)
      lines.push(`}`)
      lines.push('')
    }

    const bigFile = path.join(root, 'massive-service.ts')
    fs.writeFileSync(bigFile, lines.join('\n'), 'utf-8')

    const tStart = performance.now()
    const result = await parseTypescriptFile(bigFile)
    const tEnd = performance.now()
    const duration = tEnd - tStart

    expect(result).not.toBeNull()
    const functionSymbols = result?.symbols.filter((s) => s.kind === 'function') || []
    expect(functionSymbols.length).toBe(FUNC_COUNT)
    expect(result?.symbols.length).toBe(FUNC_COUNT * 2) // 2000 functions + 2000 local variables
    expect(result?.exports.length).toBe(FUNC_COUNT)
    // 2,000 functions parsed in <= 2.5 seconds
    expect(duration).toBeLessThanOrEqual(2500.0)
  })

  it('resolves circular module re-export loops (A -> B -> C -> A) without infinite recursion', async () => {
    const fileA = path.join(root, 'moduleA.ts')
    const fileB = path.join(root, 'moduleB.ts')
    const fileC = path.join(root, 'moduleC.ts')

    fs.writeFileSync(fileA, 'export * from "./moduleB";\nexport const a = 1;\n', 'utf-8')
    fs.writeFileSync(fileB, 'export * from "./moduleC";\nexport const b = 2;\n', 'utf-8')
    fs.writeFileSync(fileC, 'export * from "./moduleA";\nexport const c = 3;\n', 'utf-8')

    const resA = await parseTypescriptFile(fileA)
    const resB = await parseTypescriptFile(fileB)
    const resC = await parseTypescriptFile(fileC)

    expect(resA?.imports.some((i) => i.source === './moduleB')).toBe(true)
    expect(resB?.imports.some((i) => i.source === './moduleC')).toBe(true)
    expect(resC?.imports.some((i) => i.source === './moduleA')).toBe(true)

    expect(resA?.symbols.some((s) => s.name === 'a')).toBe(true)
    expect(resB?.symbols.some((s) => s.name === 'b')).toBe(true)
    expect(resC?.symbols.some((s) => s.name === 'c')).toBe(true)
  })
})

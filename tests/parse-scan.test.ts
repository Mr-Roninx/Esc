import * as fs from 'fs'
import * as path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { parseTypescriptFile, Scanner } from '@esc/dictionary'
import { cleanup, fixturePath, makeTempProject } from './helpers'

describe('parser and scanner', () => {
  let root: string | undefined

  afterEach(() => {
    if (root) cleanup(root)
    root = undefined
  })

  it('parses imports, exports, and function symbols', async () => {
    const server = await parseTypescriptFile(
      fixturePath('express-api', 'src', 'server.ts')
    )
    expect(server).not.toBeNull()
    expect(server?.imports.map((item) => item.source)).toEqual(
      expect.arrayContaining(['express', './routes/health', './routes/users', './routes/admin'])
    )
    expect(server?.exports.map((item) => item.exportedName)).toEqual(
      expect.arrayContaining(['app', 'databaseUrl', 'jwtSecret'])
    )

    const users = await parseTypescriptFile(
      fixturePath('express-api', 'src', 'services', 'users.ts')
    )
    const createUser = users?.symbols.find((symbol) => symbol.name === 'createUser')
    expect(createUser?.kind).toBe('function')
    expect(createUser?.signature).toContain('createUser')
  })

  it('detects added, modified, deleted, and unchanged files', () => {
    root = makeTempProject()
    fs.mkdirSync(path.join(root, 'src'), { recursive: true })
    fs.writeFileSync(path.join(root, 'src', 'a.ts'), 'export const a = 1\n', 'utf-8')
    fs.writeFileSync(path.join(root, 'src', 'b.ts'), 'export const b = 2\n', 'utf-8')

    const scanner = new Scanner(root, 1)
    const first = scanner.scan()
    expect(first.added).toEqual(expect.arrayContaining(['src/a.ts', 'src/b.ts']))
    expect(first.modified).toEqual([])
    expect(first.deleted).toEqual([])

    const existing = new Map<string, { hash: string }>()
    for (const rel of first.all) {
      existing.set(rel, { hash: scanner.computeHash(path.join(root, rel)) })
    }

    fs.writeFileSync(path.join(root, 'src', 'a.ts'), 'export const a = 42\n', 'utf-8')
    fs.unlinkSync(path.join(root, 'src', 'b.ts'))
    fs.writeFileSync(path.join(root, 'src', 'c.ts'), 'export const c = 3\n', 'utf-8')

    const second = scanner.scan(existing)
    expect(second.modified).toContain('src/a.ts')
    expect(second.deleted).toContain('src/b.ts')
    expect(second.added).toContain('src/c.ts')
    expect(second.unchanged).not.toContain('src/a.ts')
  })
})

import * as fs from 'fs'
import * as path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DB, isMapCurrent } from '@esc/dictionary'
import { cmdRebuild } from '../../packages/cli/src/commands/rebuild'
import { cmdSync } from '../../packages/cli/src/commands/sync'
import { cmdUpdate } from '../../packages/cli/src/commands/update'
import { cleanup, dbPath, makeTempProject } from '../helpers'

const FILES = {
  'src/keys.ts': 'export function loadKeys() { return 1 }\nexport function saveKeys() { return loadKeys() }',
  'src/shop.ts': "import { loadKeys } from './keys'\nexport const shop = () => loadKeys()",
  'app/api/orders/route.ts': `import { loadKeys } from '../../../src/keys'
export async function POST() { const session = await getSession(); return Response.json([session, loadKeys(), process.env.SHOP_MODE]) }`,
  'app/orders/page.tsx': `export default function OrdersPage() {
  return <button onClick={() => fetch('/api/orders', { method: 'POST' })}>Order</button>
}`,
}

let root: string
beforeEach(async () => {
  root = makeTempProject()
  vi.spyOn(process, 'cwd').mockReturnValue(root)
  vi.spyOn(console, 'log').mockImplementation(() => {})
  write(FILES)
  await cmdSync({ 'no-llm': true })
})
afterEach(() => {
  vi.restoreAllMocks()
  cleanup(root)
})

const write = (files: Record<string, string>) => {
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    fs.writeFileSync(path.join(root, file), content)
  }
}
const withDb = <T>(read: (db: DB) => T): T => {
  const db = new DB(dbPath(root))
  try {
    return read(db)
  } finally {
    db.close()
  }
}
const TABLES = [
  'files', 'symbols', 'routes', 'models', 'auth_signals', 'env_vars', 'edges', 'flow_definitions',
  'graph_nodes_3d', 'graph_edges_3d', 'architecture_rules', 'cards', 'fts_content',
]
/** Everything the database holds, without row numbers and times. */
const contents = () =>
  withDb(({ db }) =>
    Object.fromEntries(
      TABLES.map((table) => [
        table,
        (db.prepare(`SELECT * FROM ${table}`).all() as Array<Record<string, unknown>>)
          .map(({ id, mtime: _mtime, last_generated: _generated, ...row }) => JSON.stringify(typeof id === 'string' ? { id, ...row } : row))
          .sort(),
      ])
    )
  )

describe('updating the map', () => {
  it('keeps login checks and screens of files that did not change', async () => {
    const before = contents()
    expect(before.auth_signals).toHaveLength(1)
    expect(before.graph_nodes_3d.join()).toContain('button: Order')
    expect(before.graph_edges_3d.join()).toContain('onClick triggers POST /api/orders')

    write({ 'src/shop.ts': `${FILES['src/shop.ts']}\n// A comment` })
    await cmdUpdate({ paths: ['src/shop.ts'], 'no-llm': true })
    const after = contents()
    expect(after.auth_signals).toEqual(before.auth_signals)
    expect(after.graph_nodes_3d).toEqual(before.graph_nodes_3d)
    expect(after.graph_edges_3d).toEqual(before.graph_edges_3d)
  })

  it('ends up the same as a map built from nothing, after edits, moves and deletions', async () => {
    write({ 'src/keys.ts': 'export function loadKeys() { return 2 }\nexport function dropKeys() { return 1 }' })
    await cmdUpdate({ paths: ['src/keys.ts'], 'no-llm': true })
    fs.renameSync(path.join(root, 'src/shop.ts'), path.join(root, 'src/store.ts'))
    fs.rmSync(path.join(root, 'app/orders/page.tsx'))
    await cmdUpdate({ 'no-llm': true })
    const updated = contents()
    expect(updated.cards.join()).not.toContain('OrdersPage')
    expect(updated.symbols.join()).not.toContain('saveKeys')

    await cmdRebuild()
    expect(contents()).toEqual(updated)
  })

  it('leaves rows that did not change alone', async () => {
    const rowsOf = (file: string) =>
      withDb(({ db }) => db.prepare('SELECT id, name FROM symbols WHERE file = ? ORDER BY id').all(file))
    const before = rowsOf('src/shop.ts')
    write({ 'src/keys.ts': 'export function loadKeys() { return 3 }' })
    await cmdUpdate({ paths: ['src/keys.ts'], 'no-llm': true })
    expect(before).not.toEqual([])
    expect(rowsOf('src/shop.ts')).toEqual(before)
  })

  it('returns rows in the same order, however they were written', async () => {
    const names = () => withDb((db) => [db.getSymbols().map((s) => s.name), db.getNodes3D().map((n) => n.id), db.getFlows().map((f) => f.id)])
    write({ 'app/api/orders/route.ts': `${FILES['app/api/orders/route.ts']}\nexport async function GET() { return Response.json([]) }` })
    await cmdUpdate({ paths: ['app/api/orders/route.ts'], 'no-llm': true })
    const updated = names()
    await cmdRebuild()
    expect(names()).toEqual(updated)
  })

  it('finds login checks and screens again when a project comes from an older version', async () => {
    const before = contents()
    fs.rmSync(path.join(root, '.esc', 'cache', 'screens.json'))
    withDb(({ db }) => db.exec('DELETE FROM auth_signals; DELETE FROM graph_nodes_3d'))
    expect(isMapCurrent(root)).toBe(false)
    write({ 'src/shop.ts': `${FILES['src/shop.ts']}\n// A comment` })
    await cmdUpdate({ paths: ['src/shop.ts'], 'no-llm': true })
    expect(isMapCurrent(root)).toBe(true)
    expect(contents().auth_signals).toEqual(before.auth_signals)
    expect(contents().graph_nodes_3d).toEqual(before.graph_nodes_3d)
  })

  it('says so when the database cannot be updated', async () => {
    const complain = vi.spyOn(console, 'error').mockImplementation(() => {})
    withDb(({ db }) => db.exec("CREATE TRIGGER refuse BEFORE INSERT ON symbols BEGIN SELECT RAISE(ABORT, 'disk problem'); END"))
    write({ 'src/shop.ts': 'export const another = 1' })
    await cmdUpdate({ paths: ['src/shop.ts'], 'no-llm': true })
    expect(complain.mock.calls.join()).toMatch(/could not be updated: disk problem.*esc rebuild/)
  })
})

import * as fs from 'fs'
import * as path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CrossStackImpactAnalyzer, DB, JsonlStore } from '@esc/dictionary'
import { computeBlastRadius } from '../../packages/cli/src/commands/blast'
import { cmdSync } from '../../packages/cli/src/commands/sync'
import { cmdUpdate } from '../../packages/cli/src/commands/update'
import { cleanup, dbPath, makeTempProject } from '../helpers'

let root: string
beforeEach(() => {
  root = makeTempProject()
  vi.spyOn(process, 'cwd').mockReturnValue(root)
  vi.spyOn(console, 'log').mockImplementation(() => {})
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
const sync = async (files: Record<string, string>) => {
  write(files)
  await cmdSync({ 'no-llm': true })
}
/** What is affected, as "distance name". */
const affected = (id: string) =>
  Object.values(new CrossStackImpactAnalyzer(new JsonlStore(root)).analyze(id).itemsByClass)
    .flat()
    .map((item) => `${item.depth} ${item.id}`)
    .sort()

describe('what a change affects', () => {
  it('lists what uses a function, however it is used, and nothing the function itself uses', async () => {
    await sync({
      'src/keys.ts': `import { readFileSync } from 'fs'
import { parse } from './parse'
export function loadKeys() { console.log('x'); return parse(readFileSync('k', 'utf8')) }
export const unrelated = () => 1`,
      'src/parse.ts': 'export function parse(text: string) { return JSON.parse(text) }',
      'src/index.ts': "export * from './keys'",
      'src/assigned.ts': "import { loadKeys } from './keys'\nexport function first() { const keys = loadKeys(); return keys }",
      'src/renamed.ts': "import { loadKeys as read } from './index'\nexport const second = () => [1].map(read)",
      'src/shadowed.ts': "import { loadKeys } from './keys'\nexport const third = (loadKeys: () => void) => loadKeys()",
      'src/far.ts': "import { first } from './assigned'\nexport function far() { return first() }",
      'tests/keys.test.ts': "import * as keys from '../src/keys'\nit('works', () => { expect(keys.loadKeys()).toBe(1) })",
    })
    expect(affected('symbol:src/keys.ts#loadKeys')).toEqual([
      '1 file:tests/keys.test.ts',
      '1 symbol:src/assigned.ts#first',
      '1 symbol:src/renamed.ts#second',
      '2 symbol:src/far.ts#far',
    ])
    expect(affected('symbol:src/keys.ts#unrelated')).toEqual([])
  })

  it('follows methods through the class they belong to', async () => {
    await sync({
      'src/store.ts': 'export class Store { save() { return this.lock() } lock() { return 1 } }\nexport class Log { save() {} }',
      'src/a.ts': "import { Store } from './store'\nexport function a(store: Store) { store.save() }",
      'src/b.ts': "import { Log } from './store'\nexport function b() { const log = new Log(); log.save() }",
      'src/c.ts': "import { Store } from './store'\nexport class Service { constructor(private store: Store) {} go() { this.store.lock() } }",
      'src/d.ts': "import { Store } from './store'\nexport const d = (s: Store) => { JSON.parse('1'); return [s].map(String) }",
    })
    expect(affected('symbol:src/store.ts#lock')).toEqual([
      '1 symbol:src/c.ts#go',
      '1 symbol:src/store.ts#save',
      '2 symbol:src/a.ts#a',
      '2 symbol:src/b.ts#b',
    ])
  })

  it('reaches the route a function handles, and not the others in the file', async () => {
    await sync({
      'src/total.ts': 'export const total = () => 1',
      'app/api/orders/route.ts': `import { total } from '../../../src/total'
export async function GET() { return Response.json(total()) }
export async function POST() { return Response.json(1) }`,
    })
    const ids = affected('symbol:src/total.ts#total').map((line) => line.slice(2))
    expect(ids).toContain('route:GET:/api/orders')
    expect(ids).not.toContain('route:POST:/api/orders')
  })

  it('says nothing is affected when nothing uses it, instead of counting the whole map', async () => {
    await sync({
      'src/a.ts': 'export function used() { return 1 }\nexport function alone() { return used() }',
      'src/b.ts': "import { used } from './a'\nexport const b = () => used()",
    })
    const db = new DB(dbPath(root))
    try {
      expect(computeBlastRadius('alone', db, root)).toMatchObject({ totalImpactCount: 0, directCount: 0 })
      expect(computeBlastRadius('used', db, root)).toMatchObject({ totalImpactCount: 2, directCount: 2 })
    } finally {
      db.close()
    }
  })
})

describe('keeping links current', () => {
  it('moves links when a function moves, without touching the files that use it', async () => {
    await sync({
      'src/old.ts': 'export function price() { return 1 }',
      'src/new.ts': 'export const other = 1',
      'src/index.ts': "export { price } from './old'",
      'src/shop.ts': "import { price } from './index'\nexport function shop() { return price() }",
    })
    expect(affected('symbol:src/old.ts#price')).toEqual(['1 symbol:src/shop.ts#shop'])

    write({
      'src/old.ts': 'export const nothing = 1',
      'src/new.ts': 'export function price() { return 2 }',
      'src/index.ts': "export { price } from './new'",
    })
    await cmdUpdate({ paths: ['src/old.ts', 'src/new.ts', 'src/index.ts'], 'no-llm': true })
    expect(affected('symbol:src/new.ts#price')).toEqual(['1 symbol:src/shop.ts#shop'])
    expect(new JsonlStore(root).getEdges().filter((edge) => edge.to === 'symbol:src/old.ts#price')).toEqual([])
  })

  it('builds missing links for a project mapped by an older version', async () => {
    await sync({
      'src/a.ts': 'export function a() { return 1 }',
      'src/b.ts': "import { a } from './a'\nexport const b = () => a()",
    })
    const store = new JsonlStore(root)
    store.deleteEdges(store.getEdges().filter((edge) => edge.source === 'derived'))
    fs.rmSync(path.join(root, '.esc', 'cache', 'usages.json'))
    await cmdSync({ 'no-llm': true })
    expect(affected('symbol:src/a.ts#a')).toEqual(['1 symbol:src/b.ts#b'])
  })
})

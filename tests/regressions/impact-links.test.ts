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

  it('follows names reached through a group of exports', async () => {
    await sync({
      'src/strings.ts': 'export const text = () => 1\nexport const trim = () => 2\nexport class Box { pick() {} }',
      'src/dates.ts': 'export const day = () => 3',
      'src/util.ts': 'export const pick = () => 4',
      'src/core.ts': "export * as util from './util'\nexport * from './strings'",
      'src/all.ts': "export * from './strings'\nexport * as dates from './dates'\nexport * as core from './core'",
      'src/index.ts': "import * as z from './all'\nexport * from './all'\nexport { z, z as default }",
      'src/named.ts': "import { z } from './index'\nexport const named = () => [z.text(), z.dates.day(), z.core.util.pick()]",
      'src/standard.ts': "import z from './index'\nexport const standard = () => z.text()",
      'src/direct.ts': "import { dates } from './index'\nexport const direct = () => dates.day()",
      'src/typed.ts': "import * as core from './core'\nexport type Typed = ReturnType<typeof core.util.pick>",
      'src/local.ts': `import * as strings from './strings'
import * as inner from './dates'
const z = { ...strings, dates: inner }
export const local = () => [z.trim(), z.dates.day()]`,
      'src/shadowed.ts': "import { z } from './index'\nexport const shadowed = (z: any) => z.text()",
    })
    expect(affected('symbol:src/strings.ts#text')).toEqual(['1 symbol:src/named.ts#named', '1 symbol:src/standard.ts#standard'])
    expect(affected('symbol:src/dates.ts#day')).toEqual([
      '1 symbol:src/direct.ts#direct',
      '1 symbol:src/local.ts#local',
      '1 symbol:src/named.ts#named',
    ])
    expect(affected('symbol:src/util.ts#pick')).toEqual(['1 symbol:src/named.ts#named', '1 symbol:src/typed.ts#Typed'])
    expect(affected('symbol:src/strings.ts#trim')).toEqual(['1 symbol:src/local.ts#local'])
  })

  it('follows modules loaded inside an expression', async () => {
    await sync({
      'src/keys.ts': 'export const loadKeys = () => 1\nexport const saveKeys = () => 2\nexport class Keys {}',
      'src/then.ts': "export const later = () => import('./keys').then(({ loadKeys }) => loadKeys())",
      'src/whole.ts': "export const whole = () => import('./keys').then((keys) => keys.loadKeys())",
      'src/inline.ts': "export const inline = async () => (await import('./keys')).saveKeys()",
      'src/type.ts': "export interface Uses { keys: import('./keys').Keys }",
      'src/library.ts': `const library = process.env.X ? {} : await import('./keys')
export const { saveKeys } = library`,
      'src/reader.ts': "import { saveKeys } from './library'\nexport const reader = () => saveKeys()",
    })
    expect(affected('symbol:src/keys.ts#loadKeys')).toEqual(['1 symbol:src/then.ts#later', '1 symbol:src/whole.ts#whole'])
    expect(affected('symbol:src/keys.ts#saveKeys')).toContain('1 symbol:src/inline.ts#inline')
    expect(affected('symbol:src/keys.ts#saveKeys').some((id) => id.startsWith('1 ') && id.includes('src/library.ts'))).toBe(true)
    expect(affected('symbol:src/keys.ts#Keys')).toEqual(['1 symbol:src/type.ts#Uses'])
  })

  it('follows pages that are loaded when they are opened', async () => {
    await sync({
      'src/pages/Stock.tsx': 'export default function Stock() { return <div /> }',
      'src/App.tsx': `import React from 'react'
const Stock = React.lazy(() => import('./pages/Stock'))
export function App() { return <Stock /> }`,
    })
    expect(affected('symbol:src/pages/Stock.tsx#Stock').some((id) => id.startsWith('1 ') && id.includes('src/App.tsx'))).toBe(true)
    const shown = new JsonlStore(root).getEdges('renders').map((edge) => `${edge.from} -> ${edge.to}`)
    expect(shown).toContain('component:src/App.tsx#App -> component:src/pages/Stock.tsx#Stock')
  })

  it('does not mix up private helpers that share a name', async () => {
    const file = (other: string) =>
      `import { ${other} } from './${other}'\nexport function NAME() { const inner = () => 1; return inner() + ${other}() }`
    await sync({
      'src/one.ts': file('two').replace('NAME', 'one'),
      'src/two.ts': file('one').replace('NAME', 'two'),
    })
    const calls = new JsonlStore(root).getEdges('calls').filter((edge) => edge.to.endsWith('#inner'))
    expect(calls.map((edge) => [edge.from, edge.to].map((id) => id.replace(/^\w+:/, '').split('#')[0]))).toEqual([
      ['src/one.ts', 'src/one.ts'],
      ['src/two.ts', 'src/two.ts'],
    ])
  })

  it('tells an exported function from a method with the same name, and from the methods of Node itself', async () => {
    await sync({
      'src/box.ts': 'export class Box { meta() { return 1 } update() { return 2 } }',
      'src/api.ts': 'export function meta() { return 3 }',
      'src/index.ts': "export * from './box'\nexport * from './api'",
      'src/use.ts': "import * as core from './index'\nexport const use = () => core.meta()",
      'src/hash.ts': `import { createHash } from 'crypto'
import { Box } from './box'
export const hashed = () => createHash('sha256').update('x')
export const kept = () => { const hash = createHash('md5'); return hash.update('x') }
export const make = () => new Box()`,
    })
    expect(affected('symbol:src/api.ts#meta')).toEqual(['1 symbol:src/use.ts#use'])
    expect(affected('symbol:src/box.ts#meta')).toEqual([])
    expect(affected('symbol:src/box.ts#update')).toEqual([])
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

  /** Everything a file's components show or call. */
  const links = (kind: 'renders' | 'invokes') =>
    new JsonlStore(root)
      .getEdges(kind)
      .filter((edge) => edge.from.startsWith('component:src/Page.tsx'))
      .map((edge) => edge.to)
      .sort()
  const badge = (name = 'Badge') => `export function ${name}() { return <span /> }`
  const server = (route: string, method = 'get') =>
    `import express from 'express'\nconst app = express()\napp.${method}('${route}', (req, res) => res.json([]))\n`
  const caller = "export function Page() { fetch('/api/jobs'); return <div /> }"

  it('finds a component again when it moves behind an index file', async () => {
    await sync({
      'src/ui/a.tsx': badge(),
      'src/ui/index.ts': "export * from './a'",
      'src/Page.tsx': "import { Badge } from './ui'\nexport function Page() { return <Badge /> }",
    })
    expect(links('renders')).toEqual(['component:src/ui/a.tsx#Badge'])
    fs.rmSync(path.join(root, 'src/ui/a.tsx'))
    await sync({ 'src/ui/b.tsx': badge(), 'src/ui/index.ts': "export * from './b'" })
    expect(links('renders')).toEqual(['component:src/ui/b.tsx#Badge'])
  })

  it('does not take a component from a package for one of the project', async () => {
    await sync({
      'src/Badge.tsx': badge(),
      'src/Page.tsx': "import { Badge } from 'lucide-react'\nexport function Page() { return <Badge /> }",
    })
    expect(links('renders')).toEqual(['component:Badge'])
  })

  it('keeps the right component when another gets the same name', async () => {
    await sync({
      'src/Badge.tsx': badge(),
      'src/ui.ts': "export { Badge } from './Badge'",
      'src/Page.tsx': "import { Badge } from './ui'\nexport function Page() { return <Badge /> }",
    })
    await sync({ 'src/other/Badge.tsx': badge() })
    expect(links('renders')).toEqual(['component:src/Badge.tsx#Badge'])
  })

  it('lets go of a route that was renamed, and finds it again when it returns', async () => {
    await sync({ 'src/server.ts': server('/api/jobs'), 'src/Page.tsx': caller })
    expect(links('invokes')).toEqual(['route:GET:/api/jobs'])
    await sync({ 'src/server.ts': server('/api/other') })
    expect(links('invokes')).toEqual(['route:ANY:/api/jobs'])
    expect(new JsonlStore(root).getNode('route:GET:/api/jobs')).toBeUndefined()
    await sync({ 'src/server.ts': server('/api/jobs', 'post') })
    expect(links('invokes')).toEqual(['route:POST:/api/jobs'])
    await sync({ 'src/more.ts': server('/api/jobs') })
    expect(links('invokes')).toEqual(['route:GET:/api/jobs', 'route:POST:/api/jobs'])
  })
})

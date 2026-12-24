import * as fs from 'fs'
import * as path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { JsonlStore } from '@esc/dictionary'
import { cmdSync } from '../../packages/cli/src/commands/sync'
import { cmdUpdate } from '../../packages/cli/src/commands/update'
import { cleanup, makeTempProject } from '../helpers'

let root: string
const folders: string[] = []
const open = () => {
  root = makeTempProject()
  folders.push(root)
}
beforeEach(() => {
  open()
  vi.spyOn(process, 'cwd').mockImplementation(() => root)
  vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
  folders.splice(0).forEach(cleanup)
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
const update = async (files: Record<string, string>) => {
  write(files)
  await cmdUpdate({ paths: Object.keys(files), 'no-llm': true })
}
const edges = () =>
  new JsonlStore(root)
    .getEdges()
    .map(({ from, kind, to }) => `${from} ${kind} ${to}`)
    .filter((edge) => !edge.startsWith('project:'))
    .sort()
/** The functions a file uses in other files. */
const uses = (file: string) => [
  ...new Set(
    new JsonlStore(root)
      .getEdges()
      .filter(({ from, to, source }) => source === 'derived' && from.includes(`:${file}`) && !to.includes(`:${file}#`))
      .map(({ to }) => to.replace('symbol:', ''))
  ),
].sort()

/** A map that was updated must say the same as one made from nothing. */
const expectSameAsNew = async (files: Record<string, string>) => {
  const updated = edges()
  open()
  await sync(files)
  expect(updated).toEqual(edges())
}

describe('links that need the types', () => {
  it('maps a project that uses names every object has', async () => {
    await sync({
      'src/has.ts': `const hasOwnProperty = Object.prototype.hasOwnProperty
const toString = Object.prototype.toString
export const has = (value: object, key: string) => hasOwnProperty.call(value, key) && toString.call(value) !== ''`,
      'src/use.ts': "import { has } from './has'\nexport const use = () => has({}, 'a')",
    })
    expect(uses('src/use.ts')).toEqual(['src/has.ts#has'])
  })

  const server = {
    'src/request.ts': "export class Request {\n  param(name: string) { return name }\n  json() { return {} }\n}",
    'src/context.ts': `import { Request } from './request'
export class Context {
  #request = new Request()
  get req() { return this.#request }
  read() { return this.#request.json() }
}`,
    'src/base.ts': `import type { Context } from './context'
export class Base {
  get(path: string, handler: (c: Context) => unknown) { return this }
  close() {}
}`,
    'src/app.ts': "import { Base } from './base'\nexport class App extends Base {\n  stop() { this.close() }\n}",
    'src/decoy.ts': 'export class Decoy {\n  param() {}\n  json() {}\n  close() {}\n  get() {}\n}',
  }

  it('finds methods through types nobody wrote down', async () => {
    await sync({
      ...server,
      'src/main.ts': `import { App } from './app'
import { Decoy } from './decoy'
export const decoy = Decoy
export function main() {
  new App().get('/', (c) => c.req.param('id')).get('/b', ({ req }) => req.json())
}`,
    })
    expect(uses('src/main.ts')).toEqual([
      'src/app.ts#App',
      'src/base.ts#get',
      'src/decoy.ts#Decoy',
      'src/request.ts#json',
      'src/request.ts#param',
    ])
    expect(uses('src/app.ts')).toEqual(['src/base.ts#Base', 'src/base.ts#close'])
    expect(uses('src/context.ts')).toEqual(['src/request.ts#Request', 'src/request.ts#json'])
  })

  it('finds what a helper loads later', async () => {
    await sync({
      'src/hooks.ts': 'export function use() {}\nexport function other() {}',
      'src/load.ts': `const load = async () => import('./hooks')
export async function run() { const { use } = await load(); use() }`,
    })
    expect(uses('src/load.ts')).toContain('src/hooks.ts#use')
    expect(uses('src/load.ts')).not.toContain('src/hooks.ts#other')
  })

  it('follows a type that changed in a file two steps away', async () => {
    const files = {
      'src/one.ts': 'export class One {\n  go() {}\n}',
      'src/two.ts': 'export class Two {\n  go() {}\n}',
      'src/make.ts': "import { One } from './one'\nexport const make = () => new One()",
      'src/pass.ts': "import { make } from './make'\nexport const pass = () => make()",
      'src/use.ts': "import { pass } from './pass'\nexport const use = () => pass().go()",
    }
    await sync(files)
    expect(uses('src/use.ts')).toEqual(['src/one.ts#go', 'src/pass.ts#pass'])

    const changed = { 'src/make.ts': "import { Two } from './two'\nexport const make = () => new Two()" }
    await update(changed)
    expect(uses('src/use.ts')).toEqual(['src/pass.ts#pass', 'src/two.ts#go'])
    await expectSameAsNew({ ...files, ...changed })
  })

  it('keeps every link when only the inside of a function changed', async () => {
    const main = "import { App } from './app'\nexport const main = () => new App().get('/', (c) => c.req.param('id'))"
    const changed = { 'src/request.ts': server['src/request.ts'].replace('return name', 'const same = name; return same') }
    await sync({ ...server, 'src/main.ts': main })
    await update(changed)
    await expectSameAsNew({ ...server, 'src/main.ts': main, ...changed })
  })
})

describe('names from the settings of a project', () => {
  const db = 'export function query() {}'

  it.each([
    ['next to a pattern with stars', { 'tsconfig.json': '{ "compilerOptions": { "paths": { "@/*": ["./src/*"] } }, "include": ["**/*.ts"] }' }],
    ['with comments', { 'tsconfig.json': '{\n  // names\n  "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["src/*"], }, },\n}' }],
    ['in the file Vite adds', { 'tsconfig.json': '{ "files": [], "references": [{ "path": "./tsconfig.app.json" }] }', 'tsconfig.app.json': '{ "compilerOptions": { "paths": { "@/*": ["./src/*"] } } }' }],
    ['in a file it extends', { 'tsconfig.json': '{ "extends": "./base.json" }', 'base.json': '{ "compilerOptions": { "paths": { "@/*": ["./src/*"] } } }' }],
    ['for JavaScript', { 'jsconfig.json': '{ "compilerOptions": { "baseUrl": "src" } }' }],
  ])('finds them %s', async (_, settings) => {
    const name = 'jsconfig.json' in settings ? 'db' : '@/db'
    await sync({ ...settings, 'src/db.ts': db, 'src/a/use.ts': `import { query } from '${name}'\nexport const use = () => query()` })
    expect(uses('src/a/use.ts')).toEqual(['src/db.ts#query'])
  })

  it('uses the settings nearest to each file', async () => {
    const settings = '{ "compilerOptions": { "paths": { "@/*": ["./src/*"] } } }'
    const use = "import { query } from '@/db'\nexport const use = () => query()"
    await sync({
      'apps/a/tsconfig.json': settings, 'apps/a/src/db.ts': db, 'apps/a/src/use.ts': use,
      'apps/b/tsconfig.json': settings, 'apps/b/src/db.ts': db, 'apps/b/src/use.ts': use,
    })
    expect(uses('apps/a/src/use.ts')).toEqual(['apps/a/src/db.ts#query'])
    expect(uses('apps/b/src/use.ts')).toEqual(['apps/b/src/db.ts#query'])
  })

  it('finds a name with the star in the middle', async () => {
    await sync({
      'tsconfig.json': '{ "compilerOptions": { "paths": { "@acme/*": ["./packages/*/src"], "acme": ["./packages/all/src"] } } }',
      'packages/db/src/index.ts': db,
      'packages/all/src/index.ts': 'export function everything() {}',
      'packages/web/src/index.ts': "import { query } from '@acme/db'\nimport { everything } from 'acme'\nimport { no } from 'acme-other'\nexport const use = () => { query(); everything(); no() }",
    })
    expect(uses('packages/web/src/index.ts')).toEqual(['packages/all/src/index.ts#everything', 'packages/db/src/index.ts#query'])
  })

  it('finds the packages of a project by their own names', async () => {
    await sync({
      'libs/database/package.json': '{ "name": "@acme/db", "main": "./dist/index.js", "exports": { ".": "./dist/index.js", "./admin/*": "./dist/tools/*.js" } }',
      'libs/database/src/index.ts': db,
      'libs/database/src/tools/reset.ts': 'export function reset() {}',
      'web/use.ts': "import { query } from '@acme/db'\nimport { reset } from '@acme/db/admin/reset'\nimport { z } from 'zod'\nexport const use = () => { query(); reset(); z() }",
    })
    expect(uses('web/use.ts')).toEqual(['libs/database/src/index.ts#query', 'libs/database/src/tools/reset.ts#reset'])
  })
})

describe('an update says the same as a new map', () => {
  it('after a Java file that only names a class in its comments changed', async () => {
    const files = {
      'src/a/Builder.java': 'package a;\npublic class Builder { public void build() {} }',
      'src/b/Since.java': 'package b;\nimport a.Builder;\n/** See {@link Builder}. */\npublic @interface Since { double value(); }',
    }
    const changed = { 'src/b/Since.java': files['src/b/Since.java'].replace('See', 'Look at') }
    await sync(files)
    await update(changed)
    await expectSameAsNew({ ...files, ...changed })
  })

  it('after a table is gone, or a file stops importing it', async () => {
    const reader = (name: string) => `from app.models import ${name}\n\ndef read():\n    return ${name}\n`
    const files = {
      'app/models.py': 'class User(db.Model):\n    pass\n\nclass Order(db.Model):\n    pass\n',
      'app/one.py': reader('User'),
      'app/two.py': reader('Order'),
    }
    const changed = { 'app/models.py': 'class User(db.Model):\n    pass\n\ndef Order():\n    pass\n', 'app/two.py': 'def read():\n    return 1\n' }
    await sync(files)
    expect(edges().filter((edge) => edge.includes(' reads ')).length).toBe(4)
    await update(changed)
    expect(edges().filter((edge) => edge.includes(' reads '))).toEqual(['file:app/one.py reads datastore:User'])
    await expectSameAsNew({ ...files, ...changed })
  })

  it('after a package is no longer listed', async () => {
    const listed = () => new JsonlStore(root).getEdges('depends_on').filter((edge) => edge.from.startsWith('project:')).map((edge) => edge.to)
    await sync({ 'package.json': '{ "name": "x", "dependencies": { "zod": "4", "pg": "8" } }', 'src/a.ts': 'export const a = 1' })
    expect(listed().sort()).toEqual(['external:pg', 'external:zod'])
    await sync({ 'package.json': '{ "name": "x", "dependencies": { "zod": "4" } }' })
    expect(listed()).toEqual(['external:zod'])
  })

  const use = "import { query } from '@/db'\nexport const use = () => query()"
  const settings = (dir: string) => `{ "compilerOptions": { "paths": { "@/*": ["./${dir}/*"] } } }`

  it('after only the settings changed', async () => {
    const files = { 'tsconfig.json': settings('src'), 'src/db.ts': 'export function query() {}', 'lib/db.ts': 'export function query() {}', 'src/use.ts': use }
    await sync(files)
    await sync({ 'tsconfig.json': settings('lib') })
    expect(uses('src/use.ts')).toEqual(['lib/db.ts#query'])
    await expectSameAsNew({ ...files, 'tsconfig.json': settings('lib') })
  })

  it('after the file an import was waiting for arrives', async () => {
    const files = { 'tsconfig.json': settings('src'), 'src/use.ts': use, 'src/near.ts': "import { b } from './b'\nexport const near = () => b()" }
    const added = { 'src/db.ts': 'export function query() {}', 'src/b.ts': 'export function b() {}' }
    await sync(files)
    await sync(added)
    await expectSameAsNew({ ...files, ...added })
  })
})

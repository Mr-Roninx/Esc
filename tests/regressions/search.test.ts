import * as fs from 'fs'
import * as path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { GraphSearch, isMapCurrent } from '@esc/dictionary'
import { cmdBrief } from '../../packages/cli/src/commands/brief'
import { cmdQuery } from '../../packages/cli/src/commands/query'
import { createDefaultDispatcher } from '../../packages/cli/src/interface'
import { cmdSync } from '../../packages/cli/src/commands/sync'
import { cmdUpdate } from '../../packages/cli/src/commands/update'
import { createMcpServer } from '../../packages/cli/src/mcp'
import { cleanup, makeTempProject } from '../helpers'

const FILES = {
  'src/keys.ts': `import { readFileSync } from 'fs'
// A damaged file must stop the login instead of looking like an empty one
export function loadKeys() { const raw = readFileSync('k', 'utf8'); return JSON.parse(raw) }
export function hashToken(token: string) { return token.length }`,
  'src/report.ts': `export function buildReport() {
  const file = 'a'
  const keys = [file]
  const damaged = keys.length
  return damaged
}`,
  'src/AuthPage.ts': 'export function AuthPage() { return "Welcome back" }',
  'src/cart.ts': "import { loadKeys } from './keys'\nexport const total = () => loadKeys()",
  'tests/keys.test.ts': "import { loadKeys } from '../src/keys'\n// damaged file\nit('stops on a damaged keys file', () => { loadKeys() })",
}

let root: string
let output: string[]
beforeEach(async () => {
  root = makeTempProject()
  output = []
  vi.spyOn(process, 'cwd').mockReturnValue(root)
  vi.spyOn(console, 'log').mockImplementation((line) => void output.push(String(line)))
  for (const [file, content] of Object.entries(FILES)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    fs.writeFileSync(path.join(root, file), content)
  }
  await cmdSync({ 'no-llm': true })
  output = []
})
afterEach(() => {
  vi.restoreAllMocks()
  cleanup(root)
})
const find = (question: string) => new GraphSearch(root).search(question).map((hit) => hit.item.id)

describe('search', () => {
  it('finds code by what its comments say, ahead of variables with matching names', () => {
    const ids = find('damaged keys file')
    expect(ids[0]).toBe('file:src/keys.ts')
    expect(ids.filter((id) => /#(?:file|keys|damaged|raw)$/.test(id))).toEqual([])
  })

  it('matches other forms of a word', () => {
    expect(find('hashing tokens')[0]).toBe('file:src/keys.ts')
    expect(find('hashing tokens')).toContain('symbol:src/keys.ts#hashToken')
  })

  it('reads questions and comments in any language', async () => {
    fs.writeFileSync(path.join(root, 'src/cart.ts'), '// Prüft die Übersicht, கட்டணம்\nexport const total = () => 1')
    await cmdUpdate({ paths: ['src/cart.ts'], 'no-llm': true })
    expect(find('Übersicht')[0]).toBe('file:src/cart.ts')
    expect(find('கட்டணம்')[0]).toBe('file:src/cart.ts')
  })

  it('puts an exact name first', () => {
    expect(find('loadKeys')[0]).toBe('symbol:src/keys.ts#loadKeys')
    expect(find('where is loadkeys used')[0]).toBe('symbol:src/keys.ts#loadKeys')
  })

  it('ranks tests first only when they are asked for', () => {
    expect(find('test for damaged keys')[0]).toBe('file:tests/keys.test.ts')
  })

  it('finds nothing for words the project does not contain, or no words at all', () => {
    expect(find('kubernetes autoscaling')).toEqual([])
    expect(find('')).toEqual([])
    expect(find('?! 123')).toEqual([])
    expect(find('constructor hasOwnProperty __proto__')).toEqual([])
  })

  it('follows edits, and still works by name when the word list is missing', async () => {
    fs.writeFileSync(path.join(root, 'src/cart.ts'), '// Refunds a parcel\nexport const total = () => 1')
    await cmdUpdate({ paths: ['src/cart.ts'], 'no-llm': true })
    expect(find('refund parcels')[0]).toBe('file:src/cart.ts')

    fs.rmSync(path.join(root, '.esc', 'cache', 'words.json'))
    expect(isMapCurrent(root)).toBe(false)
    expect(find('load keys')[0]).toBe('file:src/keys.ts')
    await cmdSync({ 'no-llm': true })
    expect(find('refund parcels')[0]).toBe('file:src/cart.ts')
  })

  it('finds code that uses other words for the same thing', () => {
    // Nothing in the project says "credential" or "corrupt"
    expect(find('credential')).toContain('symbol:src/keys.ts#hashToken')
    expect(find('corrupt')).toEqual([])
    const ids = new GraphSearch(root).search('corrupt', 40, ['damaged']).map((hit) => hit.item.id)
    expect(ids[0]).toBe('file:src/keys.ts')
  })

  it('takes related words on the command line, and says so when none were given', async () => {
    const run = async (...args: string[]) => {
      output = []
      await createDefaultDispatcher().dispatch(args, { projectRoot: root })
      return output.join('\n')
    }
    expect(await run('query', 'corrupt')).toContain('--related')
    for (const command of ['query', 'context', 'brief']) {
      // With no match context lists the first items of the project, marked as a fallback
      const match = command === 'context' ? 'match:damag' : 'src/keys.ts'
      expect(await run(command, 'corrupt'), command).not.toContain(match)
      const found = await run(command, 'corrupt', '--related', 'broken, damaged')
      expect(found, command).toContain(match)
      expect(found, command).not.toContain('--related')
    }
  })

  it('counts the words of the question more than related ones', () => {
    const ids = new GraphSearch(root).search('welcome', 40, ['damaged']).map((hit) => hit.item.id)
    expect(ids[0]).toBe('file:src/AuthPage.ts')
  })

  it('lets AI tools send related words with every search', async () => {
    const [toClient, toServer] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'test', version: '1' })
    await createMcpServer({ projectRoot: root }).connect(toServer)
    await client.connect(toClient)
    const related = ['damaged']
    const ask = async (name: string, args: Record<string, unknown>) => JSON.stringify(await client.callTool({ name, arguments: args }))
    for (const [name, field] of [['esc_context', 'task'], ['esc_brief', 'goal'], ['search', 'query'], ['esc_query', 'text']]) {
      // With no match esc_context lists the first items of the project, marked as a fallback
      const found = name === 'esc_context' ? 'match:damag' : 'src/keys.ts'
      expect(await ask(name, { [field]: 'corrupt' }), name).not.toContain(found)
      expect(await ask(name, { [field]: 'corrupt', related }), name).toContain(found)
    }
    await client.close()
  })

  it('gives the same first answer everywhere', async () => {
    const server = createMcpServer({ projectRoot: root, allowWrite: false })
    const client = new Client({ name: 'search-test', version: '1.0.0' })
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
    await Promise.all([server.connect(serverSide), client.connect(clientSide)])
    try {
      const call = async (name: string, args: Record<string, unknown>) =>
        JSON.parse(((await client.callTool({ name, arguments: args })) as { content: Array<{ text: string }> }).content[0].text)
      const question = 'damaged keys file'
      expect((await call('esc_query', { text: question })).results[0].id).toBe('file:src/keys.ts')
      expect((await call('search', { query: question })).results[0]).toMatchObject({ file: 'file:src/keys.ts', type: 'file' })
      expect((await call('esc_context', { task: question })).envelope.items[0].node_id).toBe('file:src/keys.ts')
      expect((await call('esc_brief', { goal: question })).brief).toMatch(/\[START HERE\]\n- src\/keys\.ts/)
    } finally {
      await client.close()
      await server.close()
    }

    cmdQuery('damaged keys file', {})
    expect(output.join('\n').split('\n').find((line) => line.startsWith('- '))).toContain('file:src/keys.ts')
    output = []
    await cmdBrief({ goal: 'damaged keys file', 'no-llm': true })
    expect(output.join('\n')).toMatch(/\[START HERE\]\n- src\/keys\.ts/)
  })
})

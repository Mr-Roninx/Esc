import { afterEach, describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { JsonlStore } from '@esc/dictionary'
import { createMcpServer, McpServerOptions } from '../packages/cli/src/mcp'
import { cleanup, makeTempProject, seedProject } from './helpers'

describe('MCP server', () => {
  let root: string | undefined
  let client: Client | undefined
  let server: ReturnType<typeof createMcpServer> | undefined

  afterEach(async () => {
    await client?.close()
    await server?.close()
    if (root) cleanup(root)
    root = undefined
    client = undefined
    server = undefined
  })

  async function connect(options: Partial<McpServerOptions> = {}) {
    root = makeTempProject()
    seedProject(root)
    server = createMcpServer({ projectRoot: root, allowWrite: true, ...options })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await server.connect(serverTransport)
    client = new Client({ name: 'esc-test', version: '1.0.0' })
    await client.connect(clientTransport)
    return { client, server }
  }

  it('completes the initialize handshake and lists tools, resources, and prompts', async () => {
    const { client } = await connect()
    const tools = await client.listTools()
    const names = tools.tools.map((tool) => tool.name)

    expect(names).toEqual(
      expect.arrayContaining([
        'esc_context',
        'esc_lookup',
        'esc_trace',
        'esc_trace_3d',
        'esc_impact',
        'esc_history',
        'esc_brief',
        'esc_record',
        'esc_decide',
        'esc_preflight',
        'search',
        'fetch',
      ])
    )
    expect(tools.tools.every((tool) => tool.inputSchema?.type === 'object')).toBe(true)

    const resources = await client.listResources()
    expect(resources.resources.map((resource) => resource.uri)).toEqual(
      expect.arrayContaining(['esc://digest', 'esc://rules'])
    )

    const prompts = await client.listPrompts()
    expect(prompts.prompts.map((prompt) => prompt.name)).toEqual(
      expect.arrayContaining(['esc-preflight', 'esc-verify', 'esc-resume', 'esc-handoff'])
    )
  })

  it('serves the digest resource and lookup tool', async () => {
    const { client } = await connect()

    const digest = await client.readResource({ uri: 'esc://digest' })
    const digestText = (digest.contents[0] as { text: string }).text
    expect(digestText).toContain('ESC PROJECT DIGEST')

    const lookup = await client.callTool({
      name: 'esc_lookup',
      arguments: { term: 'User' },
    })
    const lookupText = (lookup.content as Array<{ text: string }>)[0].text
    expect(lookup.isError).not.toBe(true)
    expect(lookupText).toContain('User')
  })

  it('expands query matches through graph edges within the requested budget', async () => {
    const { client } = await connect()
    const store = new JsonlStore(root!)
    store.upsertNode({
      id: 'file:src/querytarget.ts',
      kind: 'file',
      path: 'src/querytarget.ts',
      language: 'typescript',
      hash: 'query-hash',
      size: 10,
      purpose: { text: '', source: 'parsed' },
      exports: [],
      imports: [],
      importedBy: [],
      reads: [],
      writes: [],
      usecases: [],
      invariants: [],
      changeRisk: 'LOW',
      lastAnalyzed: new Date().toISOString(),
      source: 'parsed',
    })
    store.upsertNode({
      id: 'symbol:src/querytarget.ts#connected',
      kind: 'symbol',
      name: 'connected',
      symbolKind: 'function',
      signature: 'function connected()',
      file: 'src/querytarget.ts',
      startLine: 1,
      endLine: 1,
      source: 'parsed',
    })
    store.upsertEdge({
      from: 'file:src/querytarget.ts',
      to: 'symbol:src/querytarget.ts#connected',
      kind: 'calls',
      source: 'parsed',
      resolved: true,
    })

    const result = await client.callTool({
      name: 'esc_query',
      arguments: { text: 'querytarget', budget: 100, depth: 1 },
    })
    const payload = JSON.parse((result.content as Array<{ text: string }>)[0].text)

    expect(result.isError).not.toBe(true)
    expect(payload.results.map((node: { id: string }) => node.id)).toEqual(
      expect.arrayContaining([
        'file:src/querytarget.ts',
        'symbol:src/querytarget.ts#connected',
      ])
    )
    expect(payload.results).toHaveLength(2)
  })

  it('traces the 3D graph and computes impact', async () => {
    const { client } = await connect()

    const trace = await client.callTool({
      name: 'esc_trace_3d',
      arguments: { target: 'ui-dashboard' },
    })
    const traceText = (trace.content as Array<{ text: string }>)[0].text
    expect(traceText).toContain('DashboardPage')
    expect(traceText).toContain('GET /api/users')

    const impact = await client.callTool({
      name: 'esc_impact',
      arguments: { target: 'api-users' },
    })
    const impactText = (impact.content as Array<{ text: string }>)[0].text
    expect(impactText).toContain('"risk"')
    expect(impactText).toContain('DashboardPage')
  })

  it('blocks writes when allowWrite is false', async () => {
    const { client } = await connect({ allowWrite: false })
    const result = await client.callTool({
      name: 'esc_record',
      arguments: { summary: 'blocked change', why: 'should not be written' },
    })

    expect(result.isError).toBe(true)
    const text = (result.content as Array<{ text: string }>)[0].text
    expect(text).toContain('--allow-write')
  })

  it('guards previously unguarded lease tools and permits reviewed reader lookups', async () => {
    const { client } = await connect({ role: 'reader', allowWrite: true })
    const lookup = await client.callTool({ name: 'esc_lookup', arguments: { term: 'User' } })
    expect(lookup.isError).not.toBe(true)
    const lease = await client.callTool({ name: 'esc_acquire_lease', arguments: { resourcePath: 'src/a.ts', agentId: 'reader', sessionId: 'session' } })
    expect(lease.isError).toBe(true)
    const repair = await client.callTool({ name: 'esc_repair', arguments: { auto: true } })
    expect(repair.isError).toBe(true)
  })

  it('records and reads ledger history', async () => {
    const { client } = await connect()

    const record = await client.callTool({
      name: 'esc_record',
      arguments: { summary: 'Added users endpoint', why: 'Needed by dashboard' },
    })
    expect(record.isError).not.toBe(true)

    const history = await client.callTool({
      name: 'esc_history',
      arguments: { target: 'users endpoint' },
    })
    const text = (history.content as Array<{ text: string }>)[0].text
    expect(text).toContain('Added users endpoint')
  })

  it('exposes prompt content with the task and files', async () => {
    const { client } = await connect()
    const prompt = await client.getPrompt({
      name: 'esc-preflight',
      arguments: { task: 'Add billing', files: 'src/a.ts,src/b.ts' },
    })
    const content = prompt.messages[0].content as { type: string; text: string }
    expect(content.text).toContain('Add billing')
    expect(content.text).toContain('src/a.ts')
  })
})

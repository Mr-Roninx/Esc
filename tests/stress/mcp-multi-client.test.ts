import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createMcpServer } from '../../packages/cli/src/mcp'
import { createEscServer, ServeHandle } from '../../packages/cli/src/commands/serve'
import { generateKey, loadKeys } from '../../packages/cli/src/commands/key'
import { getOrInitBilling } from '../../packages/cli/src/billing/quota'
import { cleanup, makeTempProject, seedProject } from '../helpers'

describe('Suite 1: MCP Multi-Client Concurrency & Session Isolation', () => {
  let root: string
  let serverHandle: ServeHandle | undefined
  const activeClients: Client[] = []
  const activeServers: Array<ReturnType<typeof createMcpServer>> = []

  beforeEach(() => {
    root = makeTempProject()
    seedProject(root)
  })

  afterEach(async () => {
    for (const c of activeClients) {
      try {
        await c.close()
      } catch {}
    }
    activeClients.length = 0

    for (const s of activeServers) {
      try {
        await s.close()
      } catch {}
    }
    activeServers.length = 0

    if (serverHandle) {
      await serverHandle.close()
      serverHandle = undefined
    }

    try {
      cleanup(root)
    } catch {}
  })

  it('connects 10 simultaneous AI agent client sessions concurrently', async () => {
    const clientCount = 10
    const agents = [
      'claude-desktop',
      'cursor-ide',
      'windsurf',
      'copilot-workspace',
      'cline-bot',
      'roo-code',
      'aider-agent',
      'devin-clone',
      'gemini-code',
      'deepseek-coder',
    ]

    const connectPromises = agents.map(async (agentName, index) => {
      const server = createMcpServer({ projectRoot: root, allowWrite: true })
      activeServers.push(server)

      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
      await server.connect(serverTransport)

      const client = new Client({ name: `${agentName}-${index}`, version: '1.0.0' })
      activeClients.push(client)
      await client.connect(clientTransport)

      const tools = await client.listTools()
      return { agentName, toolCount: tools.tools.length }
    })

    const results = await Promise.all(connectPromises)

    expect(results.length).toBe(clientCount)
    for (const res of results) {
      expect(res.toolCount).toBeGreaterThanOrEqual(10)
    }
  })

  it('handles 50 burst parallel tool invocations across concurrent clients without error', async () => {
    const clientCount = 5
    const clients: Client[] = []

    for (let i = 0; i < clientCount; i++) {
      const server = createMcpServer({ projectRoot: root, allowWrite: true })
      activeServers.push(server)

      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
      await server.connect(serverTransport)

      const client = new Client({ name: `burst-agent-${i}`, version: '1.0.0' })
      activeClients.push(client)
      await client.connect(clientTransport)
      clients.push(client)
    }

    // Fire 50 concurrent tool calls distributed across clients
    const burstPromises = Array.from({ length: 50 }, async (_, index) => {
      const client = clients[index % clients.length]
      const toolIndex = index % 3

      if (toolIndex === 0) {
        return client.callTool({
          name: 'esc_lookup',
          arguments: { term: 'User' },
        })
      } else if (toolIndex === 1) {
        return client.callTool({
          name: 'esc_trace_3d',
          arguments: { target: 'ui-dashboard' },
        })
      } else {
        return client.callTool({
          name: 'esc_impact',
          arguments: { target: 'api-users' },
        })
      }
    })

    const results = await Promise.all(burstPromises)

    expect(results.length).toBe(50)
    for (const res of results) {
      expect(res.isError).not.toBe(true)
      const text = (res.content as Array<{ text: string }>)[0]?.text
      expect(text).toBeDefined()
      expect(text.length).toBeGreaterThan(0)
    }
  })

  it('isolates multi-tenant API key quota deduction over HTTP MCP endpoints', async () => {
    // Start live HTTP server
    serverHandle = await createEscServer({ port: 0, projectRoot: root, allowWrite: true })
    const baseUrl = `http://127.0.0.1:${serverHandle.port}`

    // Create Key A (Pro tier with 25,000 credits)
    const keyA = generateKey('Agent-Alpha', undefined, root)
    const billingA = getOrInitBilling(keyA.metadata, root)
    expect(billingA.creditsRemaining).toBeGreaterThanOrEqual(1000)

    // Create Key B (Free tier)
    const keyB = generateKey('Agent-Beta', undefined, root)
    const billingB = getOrInitBilling(keyB.metadata, root)

    const initialA = billingA.creditsRemaining
    const initialB = billingB.creditsRemaining

    // Concurrently send 5 MCP tool calls using Key A and 5 using Key B
    const sendMcpCall = async (token: string, id: number) => {
      const response = await fetch(`${baseUrl}/api/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id,
          method: 'tools/call',
          params: {
            name: 'esc_lookup',
            arguments: { term: 'User' },
          },
        }),
      })
      expect(response.status).toBe(200)
      return response.json()
    }

    const promisesA = Array.from({ length: 5 }, (_, i) => sendMcpCall(keyA.key, 100 + i))
    const promisesB = Array.from({ length: 5 }, (_, i) => sendMcpCall(keyB.key, 200 + i))

    await Promise.all([...promisesA, ...promisesB])

    // Verify credits remaining were deducted cleanly and independently
    const reloadedKeys = loadKeys(root)
    const updatedA = reloadedKeys.find((k) => k.id === keyA.metadata.id)
    const updatedB = reloadedKeys.find((k) => k.id === keyB.metadata.id)

    expect(updatedA?.billing?.creditsRemaining).toBe(initialA - 5)
    expect(updatedB?.billing?.creditsRemaining).toBe(initialB - 5)
  })

  it('recovers cleanly from abrupt client transport termination without hanging server', async () => {
    const server = createMcpServer({ projectRoot: root, allowWrite: true })
    activeServers.push(server)

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await server.connect(serverTransport)

    const client = new Client({ name: 'abrupt-client', version: '1.0.0' })
    await client.connect(clientTransport)

    // Execute tool call successfully
    const call1 = await client.callTool({
      name: 'esc_lookup',
      arguments: { term: 'User' },
    })
    expect(call1.isError).not.toBe(true)

    // Abruptly kill client transport
    await client.close()

    // Subsequent server interaction or new client connection functions seamlessly
    const server2 = createMcpServer({ projectRoot: root, allowWrite: true })
    activeServers.push(server2)
    const [clientTransport2, serverTransport2] = InMemoryTransport.createLinkedPair()
    await server2.connect(serverTransport2)

    const client2 = new Client({ name: 'next-client', version: '1.0.0' })
    activeClients.push(client2)
    await client2.connect(clientTransport2)

    const call2 = await client2.callTool({
      name: 'esc_lookup',
      arguments: { term: 'User' },
    })
    expect(call2.isError).not.toBe(true)
  })
})

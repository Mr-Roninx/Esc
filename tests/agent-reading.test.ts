import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { execFileSync } from 'child_process'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { cmdInit } from '../packages/cli/src/commands/init'
import { cmdScan } from '../packages/cli/src/commands/scan'
import { cmdSync } from '../packages/cli/src/commands/sync'
import { createEscServer } from '../packages/cli/src/commands/serve'
import { DB } from '@esc/dictionary'

function parseToolJson(res: Awaited<ReturnType<Client['callTool']>>) {
  const first = Array.isArray(res.content) ? res.content[0] : undefined
  const text = first && 'text' in first ? String(first.text) : ''
  return JSON.parse(text)
}

describe('AI Agent Reading Surfaces (MCP Stdio, HTTP /mcp, CLI & FTS5)', () => {
  let tmpDir: string
  let origCwd: string

  beforeEach(async () => {
    origCwd = process.cwd()
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-agent-read-'))
    process.chdir(tmpDir)

    fs.mkdirSync(path.join(tmpDir, 'app', 'api', 'orders'), { recursive: true })
    fs.mkdirSync(path.join(tmpDir, 'app', 'orders'), { recursive: true })
    fs.mkdirSync(path.join(tmpDir, 'src', 'services'), { recursive: true })
    fs.mkdirSync(path.join(tmpDir, 'prisma'), { recursive: true })

    fs.writeFileSync(
      path.join(tmpDir, 'prisma', 'schema.prisma'),
      `model Order {\n  id String @id\n  status String\n  total Int\n}\n`
    )
    fs.writeFileSync(
      path.join(tmpDir, 'src', 'services', 'orderService.ts'),
      `export function createOrderRecord(total: number) {\n  if (total <= 0) throw new Error('Invalid total')\n  return { id: 'ord_1', status: 'pending', total }\n}\n`
    )
    fs.writeFileSync(
      path.join(tmpDir, 'app', 'api', 'orders', 'route.ts'),
      `import { createOrderRecord } from '../../../src/services/orderService'\nexport async function POST() {\n  const order = createOrderRecord(250)\n  return Response.json(order)\n}\n`
    )
    fs.writeFileSync(
      path.join(tmpDir, 'app', 'orders', 'page.tsx'),
      `export default function OrdersPage() {\n  async function handleCheckout() {\n    await fetch('/api/orders', { method: 'POST' })\n  }\n  return <button onClick={handleCheckout}>Place Order</button>\n}\n`
    )

    await cmdInit({ yes: true, 'no-llm': true })
    fs.writeFileSync(
      path.join(tmpDir, '.esc', 'rules.yml'),
      `rules:\n  - id: require-order-auth\n    description: All /api/orders routes must verify auth\n    severity: error\n`
    )
    await cmdScan({ 'no-llm': true })
    await cmdSync({ 'no-llm': true })
  })

  afterEach(() => {
    process.chdir(origCwd)
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      // ignore transient Windows file locks
    }
  })

  it('supports natural-language multi-word FTS5 search and file/path normalized MCP reads', async () => {
    const db = new DB(path.join(tmpDir, '.esc', 'database.sqlite'))
    try {
      const ftsMulti = db.searchFts('add auth to orders')
      expect(ftsMulti.length).toBeGreaterThan(0)
    } finally {
      db.close()
    }

    const cliDist = path.resolve(origCwd, 'packages/cli/dist/index.mjs')
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [cliDist, 'mcp', '--project-root', tmpDir],
      cwd: tmpDir,
    })
    const client = new Client({ name: 'vitest-agent', version: '1.0.0' })
    await client.connect(transport)

    try {
      const digest = await client.readResource({ uri: 'esc://digest' })
      expect((digest.contents[0] as { text?: string })?.text).toContain('ESC PROJECT DIGEST')

      const rules = await client.readResource({ uri: 'esc://rules' })
      expect((rules.contents[0] as { text?: string })?.text).toContain('require-order-auth')

      const lookupByFile = parseToolJson(
        await client.callTool({ name: 'esc_lookup', arguments: { term: 'orderService.ts' } })
      )
      expect(lookupByFile.files.length).toBe(1)
      expect(lookupByFile.symbols.some((s: { name: string }) => s.name === 'createOrderRecord')).toBe(true)

      const fileDotSlash = parseToolJson(
        await client.callTool({ name: 'esc_file', arguments: { path: './app/orders/page.tsx' } })
      )
      expect(fileDotSlash.success).toBe(true)
      expect(fileDotSlash.file.path).toBe('app/orders/page.tsx')

      const searchMulti = parseToolJson(
        await client.callTool({ name: 'search', arguments: { query: 'add auth to orders' } })
      )
      expect(searchMulti.results.length).toBeGreaterThan(0)

      const blast = parseToolJson(
        await client.callTool({ name: 'esc_blast', arguments: { symbol: 'createOrderRecord' } })
      )
      expect(blast.success).toBe(true)
      expect(blast.totalImpactCount).toBeGreaterThan(0)

      const trace3d = parseToolJson(
        await client.callTool({ name: 'esc_trace_3d', arguments: { target: 'OrdersPage' } })
      )
      expect(trace3d.success).toBe(true)
      expect(trace3d.chain.length).toBeGreaterThanOrEqual(2)
    } finally {
      await client.close()
    }
  })

  it('serves Streamable HTTP MCP on both /api/mcp and /mcp and handles esc context --task --json CLI flags', async () => {
    const cliDist = path.resolve(origCwd, 'packages/cli/dist/index.mjs')
    const cliContextRaw = execFileSync(
      process.execPath,
      [cliDist, 'context', '--task', 'Add auth check to /api/orders', '--json'],
      { cwd: tmpDir, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] }
    )
    const cliContext = JSON.parse(cliContextRaw)
    expect(cliContext.revision).toBe(1)
    expect(cliContext.items.length).toBeGreaterThan(0)

    const srv = await createEscServer({ projectRoot: tmpDir, port: 0, host: '127.0.0.1', allowWrite: false })
    try {
      for (const endpoint of ['/api/mcp', '/mcp']) {
        const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${srv.port}${endpoint}`))
        const client = new Client({ name: 'vitest-http-agent', version: '1.0.0' })
        await client.connect(transport)
        try {
          const status = parseToolJson(await client.callTool({ name: 'esc_status', arguments: {} }))
          expect(status.success).toBe(true)
          expect(status.revision).toBe('rev-1')
        } finally {
          await client.close()
        }
      }
    } finally {
      await srv.close()
    }
  })
})

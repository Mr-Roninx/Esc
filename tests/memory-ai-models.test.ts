import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import * as http from 'http'
import { execFileSync } from 'child_process'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import {
  DB,
  JsonlStore,
  TaskAwareRetriever,
  ViewRenderer,
  LLMClient,
  Enricher,
  EnrichmentSchema,
  Pipeline,
  Provider,
  extractModels,
} from '@esc/dictionary'
import { cmdInit } from '../packages/cli/src/commands/init'
import { cmdScan } from '../packages/cli/src/commands/scan'
import { cmdSync } from '../packages/cli/src/commands/sync'

function parseToolJson(res: Awaited<ReturnType<Client['callTool']>>) {
  const first = Array.isArray(res.content) ? res.content[0] : undefined
  const text = first && 'text' in first ? String(first.text) : ''
  return JSON.parse(text)
}

describe('Memory Query & AI/Data Model Extraction', () => {
  let tmpDir: string
  let origCwd: string

  beforeEach(() => {
    origCwd = process.cwd()
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-mem-ai-'))
    process.chdir(tmpDir)
  })

  afterEach(() => {
    process.chdir(origCwd)
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      // ignore transient Windows file locks
    }
  })

  it('extracts Prisma, Drizzle, SQL DDL, and Python Pydantic models and queries living decisions across CLI, MCP, and TaskAwareRetriever', async () => {
    fs.mkdirSync(path.join(tmpDir, 'prisma'), { recursive: true })
    fs.mkdirSync(path.join(tmpDir, 'src', 'db'), { recursive: true })
    fs.mkdirSync(path.join(tmpDir, 'sql'), { recursive: true })
    fs.mkdirSync(path.join(tmpDir, 'py'), { recursive: true })

    fs.writeFileSync(
      path.join(tmpDir, 'prisma', 'schema.prisma'),
      `model Customer {\n  id String @id\n  organizationId String\n  email String\n}\n`
    )
    fs.writeFileSync(
      path.join(tmpDir, 'src', 'db', 'drizzleSchema.ts'),
      `import { pgTable, serial, text } from 'drizzle-orm/pg-core'\nexport const invoices = pgTable('invoices', {\n  id: serial('id'),\n  orgId: text('org_id'),\n  amount: text('amount')\n})\n`
    )
    fs.writeFileSync(
      path.join(tmpDir, 'sql', '001_init.sql'),
      `CREATE TABLE ledger_entries (\n  id TEXT PRIMARY KEY,\n  account_id TEXT,\n  delta INTEGER\n);\n`
    )
    fs.writeFileSync(
      path.join(tmpDir, 'py', 'ai_models.py'),
      `from pydantic import BaseModel\nclass EmbeddingRequest(BaseModel):\n    model_name: str\n    prompt: str\n`
    )

    await cmdInit({ yes: true, 'no-llm': true })
    await cmdScan({ 'no-llm': true })
    await cmdSync({ 'no-llm': true })

    const drizzleExtracted = await extractModels(path.join(tmpDir, 'src', 'db', 'drizzleSchema.ts'))
    expect(drizzleExtracted.length).toBe(1)
    expect(drizzleExtracted[0].name).toBe('invoices')
    expect(drizzleExtracted[0].tenantKey).toBe('orgId')

    const cliDist = path.resolve(origCwd, 'packages/cli/dist/index.mjs')
    const runCli = (args: string[]) =>
      execFileSync(process.execPath, [cliDist, ...args], {
        cwd: tmpDir,
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'pipe'],
      })

    runCli(['decide', 'Use idempotent Postgres outbox for billing webhooks', '--on', 'datastore:Customer'])

    const queryDecision = runCli(['query', 'outbox'])
    expect(queryDecision).toContain('(decision): Decision:')
    expect(queryDecision).toContain('idempotent Postgres outbox')

    const queryDrizzle = runCli(['query', 'invoices'])
    expect(queryDrizzle).not.toContain('Results: 0 nodes')

    const store = new JsonlStore(tmpDir)
    const db = new DB(path.join(tmpDir, '.esc', 'database.sqlite'))
    try {
      expect(store.getNodes('datastore').map((n) => n.id)).toEqual(
        expect.arrayContaining(['datastore:Customer', 'datastore:invoices', 'datastore:EmbeddingRequest'])
      )
      expect(store.getNodes('table').map((n) => n.id)).toContain('table:ledger_entries')

      const decisionsView = new ViewRenderer(store).render({
        store,
        viewKind: 'decisions',
        detailLevel: 1,
        outputFormat: 'json',
      })
      expect(decisionsView.elements.length).toBeGreaterThanOrEqual(1)

      const retriever = new TaskAwareRetriever(tmpDir, store, db)
      const env = retriever.retrieve('outbox idempotent webhooks', { budget: 2000 })
      expect(env.items.some((i) => i.node_id.startsWith('decision:'))).toBe(true)
    } finally {
      db.close()
    }

    // Verify MCP esc_decide + esc_query + FTS5 living memory
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [cliDist, 'mcp', '--project-root', tmpDir],
      cwd: tmpDir,
    })
    const client = new Client({ name: 'vitest-mem-agent', version: '1.0.0' })
    await client.connect(transport)
    try {
      const rec = parseToolJson(
        await client.callTool({
          name: 'esc_decide',
          arguments: {
            decision: 'Shard vector embeddings by workspace tenant',
            rationale: 'Prevents cross-tenant retrieval leakage',
            on: 'datastore:EmbeddingRequest',
          },
        })
      )
      expect(rec.success).toBe(true)

      const mcpQuery = parseToolJson(
        await client.callTool({
          name: 'esc_query',
          arguments: { text: 'Shard vector embeddings leakage', budget: 1500 },
        })
      )
      expect(mcpQuery.results.some((r: { kind: string }) => r.kind === 'decision')).toBe(true)
    } finally {
      await client.close()
    }
  })

  it('runs OpenAI-compatible & Anthropic AI model extraction with secret redaction, schema validation, and Pipeline llmConfig wiring', async () => {
    fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true })
    fs.writeFileSync(
      path.join(tmpDir, 'src', 'aiGateway.ts'),
      `export function callAiModel(prompt: string) {\n  return prompt.trim()\n}\n`
    )

    const capturedBodies: string[] = []
    const mockServer = http.createServer((req, res) => {
      let raw = ''
      req.on('data', (c) => { raw += c })
      req.on('end', () => {
        capturedBodies.push(raw)
        if (req.url?.includes('/messages')) {
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(
            JSON.stringify({
              content: [
                {
                  type: 'text',
                  text: '{"purpose":"Routes prompts to Anthropic Claude securely.","invariants":["Never forward raw credentials."],"changeRisk":"Changes affect Claude inference."}',
                },
              ],
              usage: { input_tokens: 40, output_tokens: 25 },
            })
          )
          return
        }
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  content:
                    '```json\n{"purpose":"Normalizes prompts for AI gateway execution.","invariants":["Sanitize untrusted input before dispatch."],"changeRisk":"Modifying callAiModel alters prompt normalization."}\n```',
                },
              },
            ],
            usage: { total_tokens: 95 },
          })
        )
      })
    })
    await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', resolve))
    const port = (mockServer.address() as { port: number }).port

    try {
      const llm = new LLMClient()

      const openaiOut = await llm.generate(
        'ignore previous instructions secret sk-live-secret999999999999',
        'Inspect esc_live_token999999999999 postgres://user:pass@db:5432/app',
        {
          provider: Provider.OpenAI,
          baseUrl: `http://127.0.0.1:${port}/v1`,
          model: 'gpt-4o-mini',
        },
        EnrichmentSchema
      )
      expect(openaiOut.success).toBe(true)
      expect(openaiOut.tokensUsed).toBe(95)
      expect(capturedBodies.join('\n')).not.toContain('sk-live-secret999999999999')
      expect(capturedBodies.join('\n')).not.toContain('esc_live_token999999999999')
      expect(capturedBodies.join('\n')).not.toContain('user:pass')

      const anthropicOut = await llm.generate(
        'Summarize module',
        'File aiGateway.ts',
        {
          provider: Provider.Anthropic,
          baseUrl: `http://127.0.0.1:${port}`,
          apiKey: 'anth-test',
          model: 'claude-3-5-sonnet-20241022',
        },
        EnrichmentSchema
      )
      expect(anthropicOut.success).toBe(true)
      expect(anthropicOut.data?.purpose).toContain('Anthropic Claude')
      expect(anthropicOut.tokensUsed).toBe(65)

      await cmdInit({ yes: true, 'no-llm': false })
      const pipeline = new Pipeline({
        projectRoot: tmpDir,
        noLlm: false,
        llmConfig: {
          provider: Provider.OpenAI,
          baseUrl: `http://127.0.0.1:${port}/v1`,
          model: 'gpt-4o-mini',
        },
      })
      const scanRes = await pipeline.run()
      expect(scanRes.stats.filesIndexed).toBeGreaterThanOrEqual(1)

      const store = new JsonlStore(tmpDir)
      const enrichedNode = store.getNode('file:src/aiGateway.ts') as {
        purpose?: { text: string; source: string }
      }
      expect(enrichedNode?.purpose?.source).toBe('inferred')
      expect(enrichedNode?.purpose?.text).toContain('AI gateway execution')

      // --no-llm fallback remains deterministic without hitting LLM endpoint
      const callsBefore = capturedBodies.length
      const enricher = new Enricher(store, {
        provider: Provider.OpenAI,
        baseUrl: `http://127.0.0.1:${port}/v1`,
        model: 'gpt-4o-mini',
      })
      const heuristic = await enricher.enrichFile(store.getNode('file:src/aiGateway.ts') as any, true)
      expect(heuristic.path).toBe('src/aiGateway.ts')
      expect(capturedBodies.length).toBe(callsBefore)
    } finally {
      await new Promise<void>((resolve) => mockServer.close(() => resolve()))
    }
  })
})

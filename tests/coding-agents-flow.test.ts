import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { execFileSync } from 'child_process'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { GraphTransactionService, TaskCoordinator } from '@esc/dictionary'

function parseToolJson(res: Awaited<ReturnType<Client['callTool']>>) {
  const first = Array.isArray(res.content) ? res.content[0] : undefined
  const text = first && 'text' in first ? String(first.text) : ''
  return JSON.parse(text)
}

describe('End-to-End Coding Agents Flow (CLI, MCP, Leases, Jobs & Coordinator)', () => {
  let tmpDir: string
  const cliDist = path.resolve(__dirname, '../packages/cli/dist/index.mjs')

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-coding-flow-'))
  })

  afterEach(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      // ignore transient Windows locks
    }
  })

  function runCli(args: string[]) {
    return execFileSync(process.execPath, [cliDist, ...args], {
      cwd: tmpDir,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  }

  it('executes full CLI coding-agent lifecycle from init through verified completion gate', () => {
    fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true })
    fs.writeFileSync(
      path.join(tmpDir, 'src', 'auth.ts'),
      'export function verifyToken(token: string) { return Boolean(token) }\n'
    )

    runCli(['init', '--yes', '--no-llm'])
    runCli(['scan', '--no-llm'])
    runCli(['sync', '--no-llm'])

    const startOut = runCli(['task', 'start', 'Require Bearer prefix in verifyToken', '--no-llm'])
    const taskId = startOut.match(/Task\s+(task:[^\s]+)\s+opened/)?.[1]
    expect(taskId).toBeDefined()

    const blastOut = runCli(['blast', 'src/auth.ts'])
    expect(blastOut).toContain('verifyToken')

    // Simulated coding agent edit
    fs.writeFileSync(
      path.join(tmpDir, 'src', 'auth.ts'),
      'export function verifyToken(token: string) { return token.startsWith("Bearer ") }\n'
    )

    const updateOut = runCli(['update', 'src/auth.ts', '--no-llm'])
    expect(updateOut).toContain('Revision:')

    runCli(['task', 'note', 'Enforced Bearer token prefix'])
    runCli(['decide', 'Require Bearer prefix on all incoming tokens', '--on', 'file:src/auth.ts'])

    const handoffOut = runCli(['handoff'])
    expect(handoffOut).toContain('src/auth.ts')
    expect(handoffOut).toContain('decision:')

    const doneOut = runCli(['task', 'done', taskId!, '--summary', 'Enforced Bearer check in verifyToken'])
    expect(doneOut).toContain('successfully closed')
    expect(doneOut).toContain('Completion Checklist (10/10 passed)')
  })

  it('executes full MCP coding-agent lifecycle, lease fencing, multi-agent DAG jobs, and TaskCoordinator transitions', async () => {
    fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true })
    fs.writeFileSync(
      path.join(tmpDir, 'src', 'orders.ts'),
      'export function createOrder(amount: number) { return amount > 0 }\n'
    )

    runCli(['init', '--yes', '--no-llm'])
    runCli(['scan', '--no-llm'])
    runCli(['sync', '--no-llm'])

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [cliDist, 'mcp', '--project-root', tmpDir],
      cwd: tmpDir,
    })
    const client = new Client({ name: 'vitest-coding-agent', version: '1.0.0' })
    await client.connect(transport)

    try {
      const started = parseToolJson(
        await client.callTool({ name: 'esc_task_start', arguments: { request: 'Validate positive orders' } })
      )
      expect(started.success).toBe(true)

      const lease1 = parseToolJson(
        await client.callTool({
          name: 'esc_acquire_lease',
          arguments: { resourcePath: 'src/orders.ts', agentId: 'coder-1', sessionId: 'sess-1', ttlSeconds: 120 },
        })
      )
      expect(lease1.success).toBe(true)
      expect(lease1.lease?.fencingToken).toBeGreaterThanOrEqual(1)

      // Conflicting agent cannot acquire same file lease
      const leaseConflict = parseToolJson(
        await client.callTool({
          name: 'esc_acquire_lease',
          arguments: { resourcePath: 'src/orders.ts', agentId: 'coder-2', sessionId: 'sess-2', ttlSeconds: 120 },
        })
      )
      expect(leaseConflict.success).toBe(false)
      expect(leaseConflict.conflict?.agentId).toBe('coder-1')

      const preflight = parseToolJson(
        await client.callTool({
          name: 'esc_preflight',
          arguments: { task: 'Validate order amounts', files: ['src/orders.ts'] },
        })
      )
      expect(preflight.success).toBe(true)

      fs.writeFileSync(
        path.join(tmpDir, 'src', 'orders.ts'),
        'export function createOrder(amount: number) { if (amount <= 0) throw new Error("invalid"); return true }\n'
      )

      const updated = parseToolJson(
        await client.callTool({ name: 'esc_update', arguments: { paths: ['src/orders.ts'] } })
      )
      expect(updated.success).toBe(true)

      await client.callTool({ name: 'esc_task_note', arguments: { text: 'Added positive check' } })
      await client.callTool({
        name: 'esc_decide',
        arguments: { decision: 'Throw on non-positive amounts', rationale: 'Fail fast on invalid totals' },
      })

      const released = parseToolJson(
        await client.callTool({
          name: 'esc_release_lease',
          arguments: { resourcePath: 'src/orders.ts', agentId: 'coder-1' },
        })
      )
      expect(released.success).toBe(true)

      const handoff = parseToolJson(await client.callTool({ name: 'esc_handoff', arguments: {} }))
      expect(handoff.brief).toContain('src/orders.ts')
      expect(handoff.brief).toContain('decision:')

      const done = parseToolJson(
        await client.callTool({
          name: 'esc_task_done',
          arguments: { id: started.taskId, summary: 'Added non-positive order validation' },
        })
      )
      expect(done.success).toBe(true)
      expect(done.checks.length).toBe(10)

      // Multi-agent DAG job execution (builder -> builder -> reviewer)
      const jobCreated = parseToolJson(
        await client.callTool({ name: 'esc_job_create', arguments: { goal: 'Harden order API' } })
      )
      expect(jobCreated.success).toBe(true)
      expect(jobCreated.tasks.length).toBe(3)

      for (const role of ['builder', 'builder', 'reviewer'] as const) {
        const claimed = parseToolJson(
          await client.callTool({
            name: 'esc_job_claim',
            arguments: { agentId: `agent-${role}`, role },
          })
        )
        expect(claimed.success).toBe(true)
        const completed = parseToolJson(
          await client.callTool({
            name: 'esc_job_complete',
            arguments: { claimId: claimed.claim.id },
          })
        )
        expect(completed.success).toBe(true)
      }

      const jobStatus = parseToolJson(
        await client.callTool({ name: 'esc_job_status', arguments: { jobId: jobCreated.job.id } })
      )
      expect(jobStatus.job?.status).toBe('completed')

      // Durable TaskCoordinator transition chain
      const tx = new GraphTransactionService(tmpDir)
      const coordinator = new TaskCoordinator({ projectRoot: tmpDir, transactionService: tx })
      const tCreated = await coordinator.createTask(
        'Durable order hardening',
        { id: 'agent:coder-1', principalType: 'agent' },
        'coord-op-1'
      )
      expect(tCreated.status).toBe('planned')

      const tStarted = await coordinator.startTask(
        tCreated.taskId,
        { id: 'agent:coder-1', principalType: 'agent' },
        'coord-op-2'
      )
      expect(tStarted.status).toBe('in_progress')

      const tSubmitted = await coordinator.submitTask(
        tCreated.taskId,
        ['src/orders.ts'],
        ['ref:orders'],
        { id: 'agent:coder-1', principalType: 'agent' },
        'coord-op-3'
      )
      expect(tSubmitted.status).toBe('ready_for_verification')

      const tVerified = await coordinator.verifyTask(
        tCreated.taskId,
        {
          touchedFiles: ['src/orders.ts'],
          sourceFingerprintMatchesCommitted: true,
          ruleViolations: [],
          testEvidence: [{ testId: 'test:orders', status: 'passed', runner: 'vitest' }],
        },
        { id: 'agent:reviewer-1', principalType: 'agent' },
        'coord-op-4'
      )
      expect(tVerified.evaluation.passed).toBe(true)
      expect(tVerified.task.status).toBe('completed_verified')
    } finally {
      await client.close()
    }
  })
})

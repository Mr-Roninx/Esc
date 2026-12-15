import * as fs from 'fs'
import * as path from 'path'
import * as http from 'http'
import { z } from 'zod'
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { Agent, DB, Graph, JobManager, Ledger, Packer, Preflight, Source, Confidence, JsonlStore, ViewRenderer, Pipeline, ArchitectureRuleEngine, TestIntelligenceEngine, TaskAwareRetriever, ConcurrencyManager, GraphRepairService, GraphDiffEngine, ArchitectureCorrelationService, SyncOrchestrator, AgentBridge, TaskCoordinator, GraphTransactionService, AgentProtocol, WorkHistoryService } from '@esc/dictionary'
import { computeBlastRadius } from './commands/blast'
import { loadConfig } from './config'
import type { KeyRole } from './commands/key'
import { workspacePath } from './workspace-boundary'
import { findOpenTask } from './commands/task-utils'
import {
  commitProjectRevision,
  recordOpenTaskTouchedFiles,
  resolveUpdateTargets,
} from './commands/revision-helper'








export interface McpServerOptions {
  projectRoot?: string
  allowWrite?: boolean
  version?: string
  role?: KeyRole
}

interface Services {
  projectRoot: string
  db: DB
  graph: Graph
  ledger: Ledger
  packer: Packer
  preflight: Preflight
  jobManager: JobManager
}

function resolveFromRoot(projectRoot: string, target: string): string {
  return workspacePath(projectRoot, target)
}

interface CachedGraphEntry {
  signature: string
  graph: Graph
}

const mcpGraphCache = new Map<string, CachedGraphEntry>()

export function invalidateMcpGraphCache(projectRoot?: string): void {
  if (projectRoot) {
    mcpGraphCache.delete(path.resolve(projectRoot))
  } else {
    mcpGraphCache.clear()
  }
}

function getDbSignature(dbPath: string, projectRoot: string): string {
  const safeStat = (p: string): string => {
    try {
      const s = fs.statSync(p)
      return `${s.mtimeMs}:${s.size}`
    } catch {
      return '0:0'
    }
  }
  const walPath = `${dbPath}-wal`
  const revPath = path.join(projectRoot, '.esc', 'history', 'revisions.jsonl')
  return `${safeStat(dbPath)}|${safeStat(walPath)}|${safeStat(revPath)}`
}

function createServices(options: McpServerOptions): Services {
  const projectRoot = path.resolve(options.projectRoot ?? process.cwd())
  const config = loadConfig({}, projectRoot)
  for (const target of [config.databasePath, config.ledgerPath, config.rulesPath]) {
    workspacePath(projectRoot, target)
  }
  const dbPath = resolveFromRoot(projectRoot, config.databasePath)
  const db = new DB(dbPath)
  const ledger = new Ledger(resolveFromRoot(projectRoot, config.ledgerPath))

  const signature = getDbSignature(dbPath, projectRoot)
  const cached = mcpGraphCache.get(projectRoot)
  let graph: Graph
  if (cached && cached.signature === signature) {
    graph = cached.graph
  } else {
    graph = new Graph()
    for (const node of db.getNodes3D()) {
      let metadata: Record<string, unknown> = {}
      try {
        metadata = JSON.parse(node.metadata || '{}')
      } catch {
        metadata = {}
      }
      graph.addNode3D({
        id: node.id,
        layer: node.layer,
        type: node.type,
        label: node.label,
        coordinates: { x: node.x, y: node.y, z: node.z },
        filePath: node.file,
        line: node.line,
        metadata,
      })
    }

    for (const edge of db.getEdges3D()) {
      graph.addEdge3D({
        from: edge.from_id,
        to: edge.to_id,
        kind: edge.kind,
        label: edge.label,
      })
    }
    if (mcpGraphCache.size > 32) {
      const oldest = mcpGraphCache.keys().next().value
      if (oldest) mcpGraphCache.delete(oldest)
    }
    mcpGraphCache.set(projectRoot, { signature, graph })
  }

  return {
    projectRoot,
    db,
    graph,
    ledger,
    packer: new Packer(graph, db, projectRoot),
    preflight: new Preflight(),
    jobManager: new JobManager(db, ledger, projectRoot),
  }
}

function withServices<T>(options: McpServerOptions, fn: (services: Services) => T): T {
  const services = createServices(options)
  try {
    return fn(services)
  } finally {
    services.db.close()
  }
}

function textResult(data: unknown): CallToolResult {
  const text = typeof data === 'string' ? data : JSON.stringify(data, null, 2)
  return { content: [{ type: 'text', text }] }
}

function errorResult(message: string): CallToolResult {
  return { isError: true, content: [{ type: 'text', text: message }] }
}

function writeGuard(options: McpServerOptions): string | null {
  if (options.allowWrite === false) {
    return 'Write operations are disabled. Restart with: esc serve --allow-write'
  }
  return null
}

const readOnlyAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
}

const writeAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
}

function readRules(projectRoot: string): string {
  const config = loadConfig({}, projectRoot)
  const rulesPath = resolveFromRoot(projectRoot, config.rulesPath)
  try {
    return fs.readFileSync(rulesPath, 'utf-8')
  } catch {
    return '# No Esc rules configured yet.\n# Add rules to .esc/rules.yml to expose them here.\n'
  }
}

function lookupEntry(services: Services, name: string): string {
  const lower = name.toLowerCase()
  const symbols = services.db
    .getSymbols()
    .filter(
      (s) =>
        String(s.name).toLowerCase().includes(lower) ||
        String(s.file).toLowerCase().includes(lower)
    )
  const routes = services.db
    .getRoutes()
    .filter(
      (r) =>
        String(r.path).toLowerCase().includes(lower) ||
        String(r.file).toLowerCase().includes(lower)
    )
  const models = services.db
    .getModels()
    .filter(
      (m) =>
        String(m.name).toLowerCase().includes(lower) ||
        String(m.file).toLowerCase().includes(lower)
    )
  const files = [...services.db.getFiles().keys()].filter((f) =>
    f.toLowerCase().includes(lower)
  )
  const flows = services.db
    .getFlows()
    .filter(
      (f) =>
        String(f.name).toLowerCase().includes(lower) ||
        String(f.file).toLowerCase().includes(lower)
    )

  const lines: string[] = [`# Esc entry: ${name}`, '']
  lines.push(`Files (${files.length}):`)
  for (const file of files.slice(0, 20)) lines.push(`- ${file}`)
  lines.push('', `Symbols (${symbols.length}):`)
  for (const symbol of symbols.slice(0, 20)) {
    lines.push(`- ${symbol.name} (${symbol.kind}) at ${symbol.file}:${symbol.line}`)
  }
  lines.push('', `Routes (${routes.length}):`)
  for (const route of routes.slice(0, 20)) {
    lines.push(`- ${route.method} ${route.path} at ${route.file}:${route.line}`)
  }
  lines.push('', `Models (${models.length}):`)
  for (const model of models.slice(0, 20)) {
    lines.push(`- ${model.name} at ${model.file}:${model.line}`)
  }
  lines.push('', `Flows (${flows.length}):`)
  for (const flow of flows.slice(0, 20)) lines.push(`- ${flow.name} at ${flow.file}:${flow.line}`)

  if (
    files.length === 0 &&
    symbols.length === 0 &&
    routes.length === 0 &&
    models.length === 0 &&
    flows.length === 0
  ) {
    lines.push('', 'No matching entries found. Run `esc sync` to index the project.')
  }

  return lines.join('\n')
}

function safeEscFileName(id: string, ext: string): string {
  return `${id.replace(/[^a-zA-Z0-9_-]/g, '_')}${ext}`
}

function resolveContainedRoot(options: McpServerOptions): string {
  const root = path.resolve(options.projectRoot ?? process.cwd())
  workspacePath(root, '.esc')
  return root
}

export function createMcpServer(options: McpServerOptions = {}): McpServer {
  if (options.projectRoot) workspacePath(options.projectRoot, '.esc')
  const version = options.version ?? '0.0.1'
  const server = new McpServer(
    { name: 'esc', version },
    {
      instructions:
        'Esc is a local project-memory server. Call esc_context before coding, esc_preflight before editing files, and esc_record after meaningful changes. Use esc_trace or esc_impact to understand cross-layer effects.',
    }
  )

  // Explicitly reviewed read-only tools. Unclassified/mutating tools fail closed in reader or read-only mode.
  const readerTools = new Set([
    'esc_context',
    'esc_lookup',
    'esc_trace',
    'esc_trace_3d',
    'esc_flow',
    'esc_impact',
    'esc_blast',
    'esc_graph_3d',
    'esc_history',
    'esc_brief',
    'esc_status',
    'esc_query',
    'esc_file',
    'esc_view',
    'esc_preflight',
    'esc_diff',
    'esc_rules_check',
    'esc_test_impact',
    'esc_drift_check',
    'esc_job_status',
    'esc_sync_status',
    'esc_sync_pending',
    'esc_handoff',
    'search',
    'fetch',
  ])
  const register = server.registerTool.bind(server)
  server.registerTool = ((name: string, config: any, callback: any) => {
    return register(name, config, async (...args: any[]) => {
      if ((options.role === 'reader' || options.allowWrite === false) && !readerTools.has(name)) {
        return errorResult('Tool requires operator access and --allow-write')
      }
      return callback(...args)
    })
  }) as typeof server.registerTool

  server.registerTool(
    'esc_context',
    {
      description:
        'Get a compact context card for a coding task, or the project digest when no task is provided.',
      inputSchema: {
        task: z.string().optional().describe('Task or feature to build context for'),
        budget: z.number().int().positive().max(8000).optional().describe('Token budget'),
      },
      annotations: readOnlyAnnotations,
    },
    async ({ task, budget }) =>
      withServices(options, (services) => {
        if (task) {
          const card = services.packer.packTaskContext(task, budget ?? 500)
          const retriever = new TaskAwareRetriever(services.projectRoot, undefined, services.db)
          const envelope = retriever.retrieve(task, { budget: budget ?? 2000 })
          return textResult({
            success: true,
            title: card.title,
            card: card.content,
            envelope,
          })
        }
        return textResult({ success: true, digest: services.packer.packDigest() })
      })
  )

  server.registerTool(
    'esc_lookup',
    {
      description: 'Look up exact symbols, routes, models, files, or flows in the project.',
      inputSchema: {
        term: z.string().min(1).describe('Name, path, or keyword to find'),
        kind: z
          .enum(['symbol', 'route', 'model', 'file', 'flow'])
          .optional()
          .describe('Restrict results to one kind'),
      },
      annotations: readOnlyAnnotations,
    },
    async ({ term, kind }) =>
      withServices(options, (services) => {
        const lowerTerm = term.toLowerCase()
        const symbols =
          kind && kind !== 'symbol'
            ? []
            : services.db
                .getSymbols()
                .filter(
                  (s) =>
                    String(s.name).toLowerCase().includes(lowerTerm) ||
                    String(s.file).toLowerCase().includes(lowerTerm) ||
                    String(s.signature || '').toLowerCase().includes(lowerTerm)
                )
        const routes =
          kind && kind !== 'route'
            ? []
            : services.db
                .getRoutes()
                .filter(
                  (r) =>
                    String(r.path).toLowerCase().includes(lowerTerm) ||
                    String(r.file).toLowerCase().includes(lowerTerm)
                )
        const models =
          kind && kind !== 'model'
            ? []
            : services.db
                .getModels()
                .filter((m) => String(m.name).toLowerCase().includes(term.toLowerCase()))
        const files =
          kind && kind !== 'file'
            ? []
            : [...services.db.getFiles().keys()].filter((f) =>
                f.toLowerCase().includes(term.toLowerCase())
              )
        const flows =
          kind && kind !== 'flow'
            ? []
            : services.db
                .getFlows()
                .filter(
                  (f) =>
                    String(f.name).toLowerCase().includes(term.toLowerCase()) ||
                    String(f.file).toLowerCase().includes(term.toLowerCase())
                )

        return textResult({ success: true, term, symbols, routes, models, files, flows })
      })
  )

  server.registerTool(
    'esc_flow',
    {
      description:
        'Get the step-by-step logic decision tree and Mermaid flowchart for a function or feature.',
      inputSchema: {
        target: z.string().min(1).describe('Function, feature, or flow name'),
      },
      annotations: readOnlyAnnotations,
    },
    async ({ target }) =>
      withServices(options, (services) => {
        let flow = services.db.getFlow(target)
        if (!flow) {
          const needle = target.toLowerCase()
          flow =
            services.db
              .getFlows()
              .find(
                (f) =>
                  String(f.name || '').toLowerCase().includes(needle) ||
                  String(f.id || '').toLowerCase().includes(needle) ||
                  String(f.file || '').toLowerCase().includes(needle)
              ) ?? null
        }
        if (!flow) return errorResult(`No flow found for target: ${target}`)
        return textResult({
          success: true,
          name: flow.name,
          file: flow.file,
          line: flow.line,
          trigger: flow.trigger,
          mermaid: flow.mermaid_chart,
          steps: JSON.parse(flow.steps_json || '[]'),
        })
      })
  )

  server.registerTool(
    'esc_trace_3d',
    {
      description:
        'Trace a 3D cross-layer path from a UI button/page down to the database model and column.',
      inputSchema: {
        target: z.string().min(1).describe('UI element, route, symbol, or model to trace'),
      },
      annotations: readOnlyAnnotations,
    },
    async ({ target }) =>
      withServices(options, (services) => {
        const chain = services.graph.traceEndToEnd(target)
        const flowchart = services.graph.generateFlowchartForTrace(target)
        return textResult({ success: chain.length > 0, target, chain, flowchart })
      })
  )

  server.registerTool(
    'esc_trace',
    {
      description:
        'Trace a cross-layer path. With only `from`, returns the end-to-end chain; with `to`, returns the shortest path.',
      inputSchema: {
        from: z.string().min(1).describe('Starting node id or label'),
        to: z.string().min(1).optional().describe('Optional destination node id or label'),
      },
      annotations: readOnlyAnnotations,
    },
    async ({ from, to }) =>
      withServices(options, (services) => {
        if (to) {
          const chain = services.graph.findPath(from, to)
          if (!chain) return errorResult(`No path found from ${from} to ${to}`)
          return textResult({ success: true, from, to, path: chain })
        }
        const chain = services.graph.traceEndToEnd(from)
        const flowchart = services.graph.generateFlowchartForTrace(from)
        return textResult({ success: chain.length > 0, from, chain, flowchart })
      })
  )

  server.registerTool(
    'esc_graph_3d',
    {
      description:
        'Export the 3D coordinate graph of nodes across Frontend (Z=0), API (Z=1), and Backend (Z=2).',
      inputSchema: {
        layer: z
          .enum(['frontend', 'api', 'backend'])
          .optional()
          .describe('Optional layer filter'),
      },
      annotations: readOnlyAnnotations,
    },
    async ({ layer }) =>
      withServices(options, (services) => {
        const nodes = services.db.getNodes3D(layer)
        const edges = services.db.getEdges3D()
        return textResult({
          success: true,
          nodesCount: nodes.length,
          edgesCount: edges.length,
          nodes,
          edges,
        })
      })
  )

  server.registerTool(
    'esc_blast',
    {
      description:
        'Compute the cross-plane semantic blast radius (downstream and upstream impacts across Z=0 UI, Z=1 API, Z=2 DB).',
      inputSchema: {
        symbol: z.string().min(1).describe('Symbol, route, model, or file to analyze'),
      },
      annotations: readOnlyAnnotations,
    },
    async ({ symbol }) =>
      withServices(options, (services) => {
        const result = computeBlastRadius(symbol, services.db, services.projectRoot)
        if (!result) {
          return errorResult(`No symbol matching '${symbol}' found in the 3D graph`)
        }
        return textResult({ success: true, ...result })
      })
  )

  server.registerTool(
    'esc_impact',
    {
      description:
        'Assess change risk and list everything that depends on the target across AST dependencies and 3D planes.',
      inputSchema: {
        target: z.string().min(1).describe('Symbol, route, model, or file to assess'),
      },
      annotations: readOnlyAnnotations,
    },
    async ({ target }) =>
      withServices(options, (services) => {
        const blastResult = computeBlastRadius(target, services.db, services.projectRoot)
        const store = new JsonlStore(services.projectRoot)
        const normalized = target.startsWith('file:') ? target : `file:${target}`
        const edges = store.getEdges()
        const dependents = edges
          .filter((e) => e.to === normalized)
          .map((e) => ({ from: e.from, kind: e.kind }))

        if (blastResult) {
          const risk =
            blastResult.totalImpactCount >= 20
              ? 'high'
              : blastResult.totalImpactCount >= 5
                ? 'medium'
                : 'low'
          return textResult({ success: true, target, risk, dependents, ...blastResult })
        }

        if (dependents.length > 0) {
          const risk = dependents.length >= 10 ? 'high' : dependents.length >= 3 ? 'medium' : 'low'
          return textResult({ success: true, target, risk, dependents, totalImpactCount: dependents.length })
        }

        return textResult({
          success: true,
          target,
          risk: 'low',
          dependents: [],
          totalImpactCount: 0,
          message: `No active dependents recorded for ${target}`,
        })
      })
  )

  server.registerTool(
    'esc_history',
    {
      description: 'Read unified chronological agent work history (ledger events, revisions, tasks, decisions, and handoffs).',
      inputSchema: {
        target: z.string().optional().describe('Filter events by this keyword'),
        agentId: z.string().optional().describe('Filter by agent identifier'),
        taskId: z.string().optional().describe('Filter by task identifier'),
        kind: z.enum(['ledger', 'revision', 'task', 'decision', 'handoff']).optional().describe('Optional history kind filter'),
        limit: z.number().int().positive().max(200).optional().describe('Max events'),
      },
      annotations: readOnlyAnnotations,
    },
    async ({ target, agentId, taskId, kind, limit }) =>
      withServices(options, (services) => {
        const needle = target?.toLowerCase()
        const events = services.ledger
          .replay()
          .filter(
            (event) =>
              (!needle ||
                event.evidence.toLowerCase().includes(needle) ||
                event.branch.toLowerCase().includes(needle)) &&
              (!agentId || event.agentId === agentId) &&
              (!taskId || event.taskId === taskId)
          )
          .slice(-(limit ?? 20))
        const timeline = new WorkHistoryService(services.projectRoot).query({
          target,
          agentId,
          taskId,
          kind,
          limit: limit ?? 50,
        })
        return textResult({
          success: true,
          count: events.length,
          events,
          workHistory: timeline,
        })
      })
  )

  server.registerTool(
    'esc_preflight',
    {
      description:
        'Run a preflight safety check and verify multi-agent file locks before editing files.',
      inputSchema: {
        task: z.string().min(1).describe('Task description'),
        files: z.array(z.string()).optional().describe('Files you intend to edit'),
      },
      annotations: readOnlyAnnotations,
    },
    async ({ task, files }) =>
      withServices(options, (services) => {
        const analysis = services.preflight.analyze(files)
        const activeClaims = services.db.getActiveClaims()
        const conflicts: string[] = []

        if (files) {
          for (const claim of activeClaims) {
            const locked = JSON.parse(claim.locked_files || '[]') as string[]
            for (const file of files) {
              if (locked.includes(file)) {
                conflicts.push(
                  `File ${file} is currently locked by active lease ${claim.id} (Agent: ${claim.agent_id})`
                )
              }
            }
          }
        }

        return textResult({
          success: true,
          task,
          allowed: analysis.allowed && conflicts.length === 0,
          classification: analysis.taskClassification,
          filesToTouch: analysis.filesToTouch,
          conflicts: [...analysis.conflicts, ...conflicts],
        })
      })
  )

  server.registerTool(
    'esc_brief',
    {
      description:
        'Generate a task brief with L0-L3 classification, likely files, routes, tables, and actions.',
      inputSchema: {
        goal: z.string().min(1).describe('Goal to plan for'),
        budget: z.number().int().positive().max(32000).optional().describe('Token budget'),
      },
      annotations: readOnlyAnnotations,
    },
    async ({ goal, budget }) =>
      withServices(options, (services) => {
        const card = services.packer.packTaskContext(goal, budget ?? 800)
        return textResult({
          success: true,
          goal,
          budget: budget ?? 800,
          title: card.title,
          brief: card.content,
          confidence: card.confidence,
        })
      })
  )

  server.registerTool(
    'esc_record',
    {
      description:
        'Record an authored ledger event describing a meaningful change and why it was made.',
      inputSchema: {
        summary: z.string().min(1).describe('What changed'),
        why: z.string().min(1).describe('Why it changed'),
        branch: z.string().optional().describe('Git branch (default: main)'),
        commit: z.string().optional().describe('Git commit (default: agent-session)'),
      },
      annotations: writeAnnotations,
    },
    async ({ summary, why, branch, commit }) => {
      const blocked = writeGuard(options)
      if (blocked) return errorResult(blocked)
      return withServices(options, (services) => {
        const id = services.ledger.append({
          branch: branch ?? 'main',
          commit: commit ?? 'agent-session',
          source: Source.Agent,
          confidence: Confidence.High,
          evidence: `CHANGE: ${summary} | WHY: ${why}`,
        })
        return textResult({ success: true, eventId: id })
      })
    }
  )

  server.registerTool(
    'esc_decide',
    {
      description:
        'Record an architecture decision with its rationale, linked node, and review conditions.',
      inputSchema: {
        decision: z.string().min(1).describe('Decision made'),
        rationale: z.string().min(1).describe('Why this decision was made'),
        on: z.string().optional().describe('Linked node id'),
        reviewIf: z.string().optional().describe('Conditions that should trigger review'),
        branch: z.string().optional().describe('Git branch (default: main)'),
      },
      annotations: writeAnnotations,
    },
    async ({ decision, rationale, on, reviewIf, branch }) => {
      const blocked = writeGuard(options)
      if (blocked) return errorResult(blocked)
      return withServices(options, (services) => {
        const projectRoot = services.projectRoot
        const decisionsDir = path.join(projectRoot, '.esc', 'decisions')
        fs.mkdirSync(decisionsDir, { recursive: true })

        const decisionId = `decision:${Date.now().toString(36)}-${Math.random().toString(16).slice(2, 6)}`
        const dateIso = new Date().toISOString()
        const content = `# Decision: ${decisionId}\n\n${decision}\n\n**Rationale:** ${rationale}\n**Linked node:** ${
          on ?? '(none)'
        }\n**Date:** ${dateIso}\n**Status:** proposed\n${
          reviewIf ? `**Review if:** ${reviewIf}\n` : ''
        }`
        const decisionPath = workspacePath(decisionsDir, safeEscFileName(decisionId, '.md'))
        fs.writeFileSync(decisionPath, content)

        const store = new JsonlStore(projectRoot)
        store.upsertNode({
          id: decisionId,
          kind: 'decision',
          text: `${decision} (${rationale})`,
          date: dateIso,
          status: 'proposed',
          linkedNodes: on ? [on] : [],
          source: 'declared',
        })
        if (on && store.getNode(on)) {
          store.upsertEdge({
            from: decisionId,
            to: on,
            kind: 'explains',
            source: 'declared',
            resolved: true,
          })
        }
        services.db.insertCard(
          decisionId,
          'decision',
          decisionId,
          content,
          path.relative(projectRoot, decisionPath).replace(/\\/g, '/'),
          1.0
        )

        const openTaskFile = findOpenTask(path.join(projectRoot, '.esc', 'tasks'))
        let linkedTaskId: string | undefined
        if (openTaskFile) {
          try {
            const task = JSON.parse(fs.readFileSync(openTaskFile, 'utf-8'))
            linkedTaskId = task.id
            task.decisions = Array.isArray(task.decisions) ? task.decisions : []
            if (!task.decisions.includes(decisionId)) task.decisions.push(decisionId)
            fs.writeFileSync(openTaskFile, JSON.stringify(task, null, 2))
          } catch {
            // ignore task link failure
          }
        }

        const id = services.ledger.append({
          branch: branch ?? 'main',
          commit: 'decision',
          source: Source.Agent,
          confidence: Confidence.High,
          evidence: `DECISION: ${decision} | RATIONALE: ${rationale}${
            on ? ` | ON: ${on}` : ''
          }${reviewIf ? ` | REVIEW IF: ${reviewIf}` : ''}`,
          taskId: linkedTaskId,
          eventType: 'decision',
        })
        return textResult({ success: true, decisionId, eventId: id })
      })
    }
  )

  server.registerTool(
    'esc_job_create',
    {
      description: 'Create a decomposed job for multiple AI agents to work on.',
      inputSchema: {
        goal: z.string().min(1).describe('Job goal'),
      },
      annotations: writeAnnotations,
    },
    async ({ goal }) => {
      const blocked = writeGuard(options)
      if (blocked) return errorResult(blocked)
      return withServices(options, (services) => {
        const result = services.jobManager.createJob(goal)
        return textResult({ success: true, job: result.job, tasks: result.tasks })
      })
    }
  )

  server.registerTool(
    'esc_job_claim',
    {
      description: 'Claim the next available task lease for an agent without conflict.',
      inputSchema: {
        agentId: z.string().min(1).describe('Agent identifier'),
        role: z
          .enum(['planner', 'builder', 'reviewer', 'tester'])
          .optional()
          .describe('Agent role (default: builder)'),
      },
      annotations: writeAnnotations,
    },
    async ({ agentId, role }) => {
      const blocked = writeGuard(options)
      if (blocked) return errorResult(blocked)
      return withServices(options, (services) => {
        const agent: Agent = {
          id: agentId,
          name: agentId,
          role: role ?? 'builder',
        }
        return textResult(services.jobManager.claimNextTask(agent))
      })
    }
  )

  server.registerTool(
    'esc_job_complete',
    {
      description: 'Complete a claimed task lease and unlock files for dependent tasks.',
      inputSchema: {
        claimId: z.string().min(1).describe('Claim id returned by esc_job_claim'),
      },
      annotations: writeAnnotations,
    },
    async ({ claimId }) => {
      const blocked = writeGuard(options)
      if (blocked) return errorResult(blocked)
      return withServices(options, (services) =>
        textResult(services.jobManager.completeTask(claimId))
      )
    }
  )

  server.registerTool(
    'esc_job_status',
    {
      description: 'View active multi-agent jobs, task states, and active claims.',
      inputSchema: {
        jobId: z.string().optional().describe('Optional job id'),
      },
      annotations: readOnlyAnnotations,
    },
    async ({ jobId }) =>
      withServices(options, (services) => {
        if (jobId) {
          return textResult(services.jobManager.getJobStatus(jobId))
        }
        return textResult({
          jobs: services.db.getJobs(),
          activeClaims: services.db.getActiveClaims(),
        })
      })
  )

  server.registerTool(
    'esc_drift_check',
    {
      description:
        'Check architectural drift between declared (code/contracts), deployed (infrastructure), and observed (telemetry/traces) layers.',
      inputSchema: {
        environment: z.string().optional().describe('Target environment to check (e.g. production, staging)'),
      },
      annotations: readOnlyAnnotations,
    },
    async ({ environment }) =>
      withServices(options, (services) => {
        const store = new JsonlStore(services.projectRoot)
        const correlationService = new ArchitectureCorrelationService(store)
        const report = correlationService.detectDrift({ environment })
        return textResult({ success: true, ...report })
      })
  )

  server.registerTool(
    'search',
    {
      description: 'ChatGPT-style connector alias for full-text search over indexed Esc content.',
      inputSchema: {
        query: z.string().min(1).describe('Search query'),
      },
      annotations: readOnlyAnnotations,
    },
    async ({ query }) =>
      withServices(options, (services) => {
        const results = services.db.searchFts(query)
        return textResult({ success: true, query, results })
      })
  )

  server.registerTool(
    'fetch',
    {
      description:
        'ChatGPT-style connector alias that fetches an Esc record by id, label, or file path.',
      inputSchema: {
        id: z.string().min(1).describe('Record id, label, or file path'),
      },
      annotations: readOnlyAnnotations,
    },
    async ({ id }) =>
      withServices(options, (services) => {
        const nodes = services.db
          .getNodes3D()
          .filter((n) => n.id === id || n.label === id || n.file === id)
        if (nodes.length > 0) return textResult({ success: true, id, type: 'node', nodes })

        const symbols = services.db
          .getSymbols()
          .filter((s) => s.name === id || s.file === id)
        if (symbols.length > 0) {
          return textResult({ success: true, id, type: 'symbol', symbols })
        }

        const routes = services.db.getRoutes().filter((r) => r.path === id || r.file === id)
        if (routes.length > 0) {
          return textResult({ success: true, id, type: 'route', routes })
        }

        const models = services.db.getModels().filter((m) => m.name === id || m.file === id)
        if (models.length > 0) {
          return textResult({ success: true, id, type: 'model', models })
        }

        const flows = services.db.getFlows().filter((f) => f.name === id || f.file === id)
        if (flows.length > 0) {
          return textResult({ success: true, id, type: 'flow', flows })
        }

        const file = services.db.getFiles().get(id)
        if (file) return textResult({ success: true, id, type: 'file', file })

        const cards = services.db.getCards().filter((c) => c.title === id || c.file === id)
        if (cards.length > 0) {
          return textResult({ success: true, id, type: 'card', cards })
        }

        return errorResult(`No Esc record found for id: ${id}`)
      })
  )

  server.registerResource(
    'esc-digest',
    'esc://digest',
    {
      title: 'Esc project digest',
      description: 'Compact project overview generated from the 3D knowledge graph.',
      mimeType: 'text/plain',
    },
    async (uri) =>
      withServices(options, (services) => ({
        contents: [
          {
            uri: uri.href,
            mimeType: 'text/plain',
            text: services.packer.packDigest(),
          },
        ],
      }))
  )

  server.registerResource(
    'esc-rules',
    'esc://rules',
    {
      title: 'Esc project rules',
      description: 'Project rules and conventions from .esc/rules.yml.',
      mimeType: 'text/plain',
    },
    async (uri) => {
      const projectRoot = path.resolve(options.projectRoot ?? process.cwd())
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'text/plain',
            text: readRules(projectRoot),
          },
        ],
      }
    }
  )

  server.registerResource(
    'esc-entry',
    new ResourceTemplate('esc://entry/{name}', { list: undefined }),
    {
      title: 'Esc entry',
      description: 'Symbols, routes, models, files, and flows matching a name.',
      mimeType: 'text/plain',
    },
    async (uri, variables) => {
      const name = String(variables.name)
      return withServices(options, (services) => ({
        contents: [
          {
            uri: uri.href,
            mimeType: 'text/plain',
            text: lookupEntry(services, name),
          },
        ],
      }))
    }
  )

  server.registerResource(
    'esc-feature',
    new ResourceTemplate('esc://feature/{name}', { list: undefined }),
    {
      title: 'Esc feature context',
      description: 'Task context card for a feature name.',
      mimeType: 'text/plain',
    },
    async (uri, variables) => {
      const name = String(variables.name)
      return withServices(options, (services) => ({
        contents: [
          {
            uri: uri.href,
            mimeType: 'text/plain',
            text: services.packer.packTaskContext(name, 800).content,
          },
        ],
      }))
    }
  )

  server.registerPrompt(
    'esc-preflight',
    {
      title: 'Esc preflight',
      description: 'Ask the agent to run Esc preflight checks before editing files.',
      argsSchema: {
        task: z.string().describe('Task being started'),
        files: z.string().optional().describe('Comma-separated files to edit'),
      },
    },
    async ({ task, files }) => {
      const fileList = files
        ? files
            .split(',')
            .map((file) => file.trim())
            .filter(Boolean)
        : []
      return {
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: [
                `Before starting "${task}", call esc_preflight with this task and files:`,
                fileList.length > 0 ? fileList.map((file) => `- ${file}`).join('\n') : '- (no files specified)',
                '',
                'Summarize any conflicts, locked files, or risky cross-layer impacts before editing.',
              ].join('\n'),
            },
          },
        ],
      }
    }
  )

  server.registerPrompt(
    'esc-verify',
    {
      title: 'Esc verify',
      description: 'Ask the agent to verify a change against Esc facts and project checks.',
      argsSchema: {
        task: z.string().optional().describe('Task or change being verified'),
      },
    },
    async ({ task }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `Verify the completed work${task ? ` for "${task}"` : ''}.`,
              'Use esc_context, esc_lookup, and esc_trace to confirm the change matches indexed facts.',
              'Then run the repository test, typecheck, and lint commands and report exact failures.',
            ].join('\n'),
          },
        },
      ],
    })
  )

  server.registerPrompt(
    'esc-resume',
    {
      title: 'Esc resume',
      description: 'Resume work with a digest and task context already loaded.',
      argsSchema: {
        task: z.string().optional().describe('Task to resume'),
      },
    },
    async ({ task }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              'Resume work using Esc memory.',
              `Read the esc://digest resource${task ? ` and esc://feature/${task}` : ''} first.`,
              task ? `Task: ${task}` : 'Ask me for the task if it is not clear.',
              'State what is already implemented, what remains, and the next concrete step.',
            ].join('\n'),
          },
        },
      ],
    })
  )

  server.registerPrompt(
    'esc-handoff',
    {
      title: 'Esc handoff',
      description: 'Write a concise handoff for the next agent using Esc memory.',
      argsSchema: {
        summary: z.string().optional().describe('Summary of completed work'),
      },
    },
    async ({ summary }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              'Prepare a handoff for the next agent.',
              summary ? `Completed work: ${summary}` : 'Summarize the completed work first.',
              'Include: files changed, contracts/interfaces introduced, verification performed,',
              'open risks, and the exact next task. Record durable decisions with esc_decide.',
            ].join('\n'),
          },
        },
      ],
    })
  )

  // --- Document-specified MCP tools ---

  server.registerTool(
    'esc_status',
    {
      description: 'Show revision, stale cards, unverified items, unfinished task, last scan time.',
      inputSchema: {},
      annotations: readOnlyAnnotations,
    },
    async () =>
      withServices(options, (services) => {
        const store = new JsonlStore(services.projectRoot)
        const stats = store.getStats()
        const revisions = store.getRevisions()
        const latestRevision = revisions.at(-1)

        const tasksDir = path.join(services.projectRoot, '.esc', 'tasks')
        let openTask: { id: string; request: string; status: string } | null = null
        if (fs.existsSync(tasksDir)) {
          for (const f of fs.readdirSync(tasksDir)) {
            if (!f.endsWith('.json')) continue
            try {
              const task = JSON.parse(fs.readFileSync(path.join(tasksDir, f), 'utf-8'))
              if (task.status !== 'done') {
                openTask = { id: task.id, request: task.request, status: task.status }
                break
              }
            } catch {
              // ignore malformed task files
            }
          }
        }

        return textResult({
          success: true,
          revision: latestRevision?.id ?? 'rev-0',
          lastScanTime: latestRevision?.timestamp ?? null,
          totalNodes: stats.totalNodes,
          totalEdges: stats.totalEdges,
          filesIndexed: stats.filesIndexed,
          openTask,
        })
      })
  )

  server.registerTool(
    'esc_query',
    {
      description: 'Return the relevant slice of the graph within a token budget.',
      inputSchema: {
        text: z.string().min(1).describe('Search query'),
        budget: z.number().int().positive().max(8000).optional().describe('Token budget'),
        depth: z.number().int().positive().max(5).optional().describe('Graph expansion depth'),
      },
      annotations: readOnlyAnnotations,
    },
    async ({ text, budget, depth }) =>
      withServices(options, (services) => {
        const store = new JsonlStore(services.projectRoot)
        const nodes: any[] = [
          ...store.getNodes(),
          ...store.getClaims().map((c) => ({
            ...c,
            kind: 'claim',
            text: `${c.predicate}: ${typeof c.value === 'string' ? c.value : JSON.stringify(c.value ?? '')}`,
          })),
        ]
        const queryTerms = text.toLowerCase().split(/\s+/).filter(Boolean)
        const scored = nodes.map((node) => {
          let score = 0
          const searchable = [
            node.id,
            node.kind,
            (node as any).name || '',
            (node as any).path || '',
            (node as any).purpose?.text || (node as any).purpose?.value || '',
            (node as any).actor || '',
            (node as any).text || '',
            (node as any).rationale || '',
            (node as any).description || '',
            (node as any).predicate || '',
            (node as any).subject_id || '',
            Array.isArray((node as any).linkedNodes) ? (node as any).linkedNodes.join(' ') : '',
          ].join(' ').toLowerCase()
          for (const term of queryTerms) {
            if (searchable.includes(term)) score += 1
            if (searchable.startsWith(term)) score += 2
          }
          return { node, score }
        })
        scored.sort((a, b) => b.score - a.score)
        const maxResults = Math.max(1, Math.floor((budget ?? 2000) / 50))
        const expansionDepth = depth ?? 1
        const seedLimit = Math.max(1, Math.ceil(maxResults / (expansionDepth + 1)))
        const selected = new Map<string, any>()
        let frontier = scored
          .filter((item) => item.score > 0)
          .slice(0, seedLimit)
          .map((item) => item.node)

        for (const node of frontier) selected.set(node.id, node)

        const adjacency = new Map<string, string[]>()
        for (const edge of store.getEdges()) {
          adjacency.set(edge.from, [...(adjacency.get(edge.from) ?? []), edge.to])
          adjacency.set(edge.to, [...(adjacency.get(edge.to) ?? []), edge.from])
        }

        for (let level = 0; level < expansionDepth && selected.size < maxResults; level++) {
          const nextFrontier: (typeof nodes)[number][] = []
          for (const node of frontier) {
            for (const neighborId of adjacency.get(node.id) ?? []) {
              if (selected.size >= maxResults) break
              const neighbor = store.getNode(neighborId)
              if (neighbor && !selected.has(neighbor.id)) {
                selected.set(neighbor.id, neighbor)
                nextFrontier.push(neighbor)
              }
            }
          }
          frontier = nextFrontier
        }
        return textResult({
          success: true,
          query: text,
          results: [...selected.values()],
        })
      })
  )

  server.registerTool(
    'esc_file',
    {
      description: 'Show one file card with callers and callees.',
      inputSchema: {
        path: z.string().min(1).describe('File path'),
      },
      annotations: readOnlyAnnotations,
    },
    async ({ path: filePath }) =>
      withServices(options, (services) => {
        const store = new JsonlStore(services.projectRoot)
        const rawInput = filePath.trim().replace(/^file:/i, '')
        const relPath = path.isAbsolute(rawInput)
          ? path.relative(services.projectRoot, resolveFromRoot(services.projectRoot, rawInput))
          : rawInput
        const normalized = relPath.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '')
        let node = store.getNode(`file:${normalized}`)
        if (!node) {
          const lowerNorm = normalized.toLowerCase()
          node = store
            .getNodes('file')
            .find((n) => String((n as any).path || '').replace(/\\/g, '/').toLowerCase() === lowerNorm)
        }
        if (!node) return errorResult(`No file card found for: ${filePath}`)
        return textResult({ success: true, file: node })
      })
  )

  server.registerTool(
    'esc_view',
    {
      description: 'Render any core or extended view.',
      inputSchema: {
        kind: z.string().describe('View kind: graph, flow, dataflow, structure, file, usecases, matrix, sequence, layers, routes, data, risk, coverage, externals, config, timeline, decisions, ownership'),
        level: z.number().int().min(0).max(2).optional().default(0).describe('Detail level'),
        format: z.enum(['mermaid', 'json', 'html']).optional().default('mermaid').describe('Output format'),
        target: z.string().optional().describe('Target file, flow, or usecase'),
      },
      annotations: readOnlyAnnotations,
    },
    async ({ kind, level, format, target }) =>
      withServices(options, (services) => {
        const store = new JsonlStore(services.projectRoot)
        const renderer = new ViewRenderer(store)
        const result = renderer.render({
          store,
          viewKind: kind as any,
          detailLevel: level as 0 | 1 | 2,
          outputFormat: format as 'mermaid' | 'json' | 'html',
          target,
        })
        return textResult({ success: true, view: result })
      })
  )

  server.registerTool(
    'esc_task_start',
    {
      description: 'Open a task and record the request with the current graph revision.',
      inputSchema: {
        request: z.string().min(1).describe('User request'),
      },
      annotations: writeAnnotations,
    },
    async ({ request }) => {
      const blocked = writeGuard(options)
      if (blocked) return errorResult(blocked)
      return withServices(options, (services) => {
        const projectRoot = services.projectRoot
        const tasksDir = workspacePath(projectRoot, '.esc/tasks')
        fs.mkdirSync(tasksDir, { recursive: true })

        const taskId = `task:${Date.now().toString(36)}-${Math.random().toString(16).slice(2, 6)}`
        const taskRecord = {
          id: taskId,
          request,
          status: 'in_progress',
          plan: [],
          done: [],
          next: [],
          touched: [],
          touchedFiles: [],
          decisions: [],
          openQuestions: [],
          agent: { model: process.env.ESC_AGENT_MODEL || 'unknown', started: new Date().toISOString() },
        }
        const taskFile = workspacePath(tasksDir, safeEscFileName(taskId, '.json'))
        fs.writeFileSync(taskFile, JSON.stringify(taskRecord, null, 2))

        const store = new JsonlStore(projectRoot)
        const revision = store.getRevisions().at(-1)?.id ?? 'rev-0'
        services.ledger.append({
          branch: 'main',
          commit: 'task-start',
          source: Source.Agent,
          confidence: Confidence.High,
          evidence: `TASK START ${taskId}: ${request}`,
          agentId: taskRecord.agent.model,
          taskId,
          revision,
          eventType: 'task_start',
        })

        return textResult({
          success: true,
          taskId,
          request,
          revision,
          message: `Task ${taskId} opened`,
        })
      })
    }
  )

  server.registerTool(
    'esc_task_note',
    {
      description: 'Write a checkpoint to the open task.',
      inputSchema: {
        text: z.string().min(1).describe('Checkpoint text'),
      },
      annotations: writeAnnotations,
    },
    async ({ text }) => {
      const blocked = writeGuard(options)
      if (blocked) return errorResult(blocked)
      return withServices(options, (services) => {
        const projectRoot = services.projectRoot
        const tasksDir = workspacePath(projectRoot, '.esc/tasks')
        const taskFile = findOpenTask(tasksDir)
        if (!taskFile) return errorResult('No open task found')
        let task: any
        try {
          task = JSON.parse(fs.readFileSync(taskFile, 'utf-8'))
        } catch {
          return errorResult('Open task file is corrupted JSON')
        }
        task.notes = task.notes || []
        task.notes.push({ text, timestamp: new Date().toISOString() })
        fs.writeFileSync(taskFile, JSON.stringify(task, null, 2))
        services.ledger.append({
          branch: 'main',
          commit: 'task-note',
          source: Source.Agent,
          confidence: Confidence.High,
          evidence: `TASK NOTE ${task.id}: ${text}`,
          agentId: task.agent?.model,
          taskId: task.id,
          eventType: 'task_note',
        })
        invalidateMcpGraphCache(projectRoot)
        return textResult({ success: true, taskId: task.id })
      })
    }
  )

  server.registerTool(
    'esc_update',
    {
      description: 'Incremental refresh after code changes.',
      inputSchema: {
        paths: z.array(z.string()).optional().describe('File paths to update'),
      },
      annotations: writeAnnotations,
    },
    async ({ paths }) => {
      const blocked = writeGuard(options)
      if (blocked) return errorResult(blocked)
      return withServices(options, async (services) => {
        const projectRoot = services.projectRoot
        const config = loadConfig({}, projectRoot)
        const validatedPaths = (paths ?? []).map((p) => workspacePath(projectRoot, p))
        const { scope, targetFiles } = resolveUpdateTargets(projectRoot, validatedPaths)
        const pipeline = new Pipeline({
          projectRoot,
          fullScan: false,
          noLlm: Boolean(config.noLlm),
          scope,
          targetFiles,
          skipRevisionAppend: true,
        })
        let result
        try {
          result = await pipeline.run()
        } finally {
          pipeline.close()
        }
        const commit = await commitProjectRevision(
          projectRoot,
          'esc:mcp:update',
          'agent',
          result.revisionId,
          scope ?? 'main'
        )
        recordOpenTaskTouchedFiles(projectRoot, validatedPaths)
        invalidateMcpGraphCache(projectRoot)
        return textResult({
          success: true,
          revision: `rev-${commit.revision}`,
          filesIndexed: result.stats.filesIndexed,
          symbolsExtracted: result.stats.symbolsExtracted,
          edgesCreated: result.stats.edgesCreated,
          paths: paths ?? [],
        })
      })
    }
  )

  server.registerTool(
    'esc_task_done',
    {
      description: 'Close a task: update the map, log touched files and handoff note.',
      inputSchema: {
        id: z.string().min(1).max(128).regex(/^[a-zA-Z0-9_:-]+$/, 'Invalid task id').describe('Task id'),
        summary: z.string().min(1).describe('One-line summary'),
      },
      annotations: writeAnnotations,
    },
    async ({ id, summary }) => {
      const blocked = writeGuard(options)
      if (blocked) return errorResult(blocked)
      return withServices(options, (services) => {
        const projectRoot = services.projectRoot
        const tasksDir = workspacePath(projectRoot, '.esc/tasks')
        const sanitizedFile = workspacePath(tasksDir, safeEscFileName(id, '.json'))
        const legacyFile = workspacePath(tasksDir, `${path.basename(id)}.json`)
        const taskFile = fs.existsSync(sanitizedFile)
          ? sanitizedFile
          : fs.existsSync(legacyFile)
            ? legacyFile
            : null
        if (!taskFile) return errorResult(`Task not found: ${id}`)
        let task: any
        try {
          task = JSON.parse(fs.readFileSync(taskFile, 'utf-8'))
        } catch {
          return errorResult(`Task file is corrupted JSON: ${id}`)
        }
        const protocol = new AgentProtocol(projectRoot)
        const gate = protocol.completionGate()
        if (!gate.ok) {
          return errorResult(`Task completion gate failed at step ${gate.failingStep}: ${gate.reason}`)
        }
        task.status = 'done'
        task.summary = summary
        task.completedAt = new Date().toISOString()
        task.lastVerifiedRevision = gate.revisionId
        fs.writeFileSync(taskFile, JSON.stringify(task, null, 2))
        services.ledger.append({
          branch: 'main',
          commit: 'task-done',
          source: Source.Agent,
          confidence: Confidence.High,
          evidence: `TASK DONE ${id}: ${summary}`,
          agentId: task.agent?.model,
          taskId: id,
          revision: gate.revisionId,
          eventType: 'task_done',
        })
        invalidateMcpGraphCache(projectRoot)
        return textResult({ success: true, taskId: id, summary, revisionId: gate.revisionId, checks: gate.checks })
      })
    }
  )

  server.registerTool(
    'esc_handoff',
    {
      description: 'Render the open task as a short brief for the next model.',
      inputSchema: {},
      annotations: readOnlyAnnotations,
    },
    async () =>
      withServices(options, (services) => {
        const projectRoot = services.projectRoot
        const tasksDir = workspacePath(projectRoot, '.esc/tasks')
        const taskFile = findOpenTask(tasksDir)
        if (!taskFile) return errorResult('No open task found')
        let task: any
        try {
          task = JSON.parse(fs.readFileSync(taskFile, 'utf-8'))
        } catch {
          return errorResult('Open task file is corrupted JSON')
        }
        const lines = [
          '# Task Handoff',
          '',
          `**Task:** ${task.id}`,
          `**Request:** ${task.request}`,
          `**Status:** ${task.status}`,
          '',
          '## Done',
          ...(task.done ?? []).map((d: string) => `- ${d}`),
          '',
          '## Next',
          ...(task.next ?? []).map((n: string) => `- ${n}`),
          '',
          '## Touched Files',
          ...(task.touchedFiles ?? task.touched ?? []).map((f: string) => `- ${f}`),
          '',
          '## Decisions',
          ...(task.decisions ?? []).map((d: string) => `- ${d}`),
          '',
          '## Open Questions',
          ...(task.openQuestions ?? []).map((q: string) => `- ${q}`),
          '',
        ]
        return textResult({ success: true, brief: lines.join('\n') })
      })
  )

  server.registerTool(
    'esc_rules_check',
    {
      description: 'Evaluate declarative architecture rules, layer matrices, forbidden imports, and cycle bans.',
      inputSchema: {},
      annotations: readOnlyAnnotations,
    },
    async () =>
      withServices(options, (services) => {
        const engine = new ArchitectureRuleEngine(services.projectRoot)
        const violations = engine.check()
        return textResult({
          success: true,
          violationsCount: violations.length,
          errorsCount: violations.filter((v) => v.severity === 'error' || v.severity === 'critical').length,
          violations,
        })
      })
  )

  server.registerTool(
    'esc_test_impact',
    {
      description: 'Compute test-impact analysis (TIA) for a target file, symbol, or route.',
      inputSchema: {
        target: z.string().describe('Target file path, symbol ID, or route path'),
      },
      annotations: readOnlyAnnotations,
    },
    async ({ target }) =>
      withServices(options, (services) => {
        const engine = new TestIntelligenceEngine(services.projectRoot, undefined, services.db)
        const report = engine.getImpactedTests(target)
        return textResult({
          success: true,
          target: report.target,
          directTestsCount: report.directTests.length,
          transitiveTestsCount: report.transitiveTests.length,
          directTests: report.directTests,
          transitiveTests: report.transitiveTests,
          uncoveredFlows: report.uncoveredFlows,
          recommendedCommand: report.recommendedCommand,
        })
      })
  )

  server.registerTool(
    'esc_acquire_lease',
    {
      description: 'Acquire an advisory multi-agent resource reservation lock on a file or module.',
      inputSchema: {
        resourcePath: z.string().min(1).describe('File path or resource to lock'),
        agentId: z.string().min(1).describe('Unique ID of the requesting agent'),
        sessionId: z.string().min(1).describe('Session ID'),
        ttlSeconds: z.number().int().positive().max(86400).optional().describe('Lease duration in seconds (default 300, max 86400)'),
      },
      annotations: writeAnnotations,
    },
    async ({ resourcePath, agentId, sessionId, ttlSeconds }) => {
      const blocked = writeGuard(options)
      if (blocked) return errorResult(blocked)
      const root = resolveContainedRoot(options)
      const manager = new ConcurrencyManager(root)
      const res = manager.acquireLease({ resourcePath, agentId, sessionId, ttlSeconds })
      return textResult(res)
    }
  )

  server.registerTool(
    'esc_release_lease',
    {
      description: 'Release an advisory multi-agent resource lock.',
      inputSchema: {
        resourcePath: z.string().min(1).describe('File path or resource to release'),
        agentId: z.string().min(1).describe('Agent ID holding the lock'),
      },
      annotations: writeAnnotations,
    },
    async ({ resourcePath, agentId }) => {
      const blocked = writeGuard(options)
      if (blocked) return errorResult(blocked)
      const root = resolveContainedRoot(options)
      const manager = new ConcurrencyManager(root)
      const released = manager.releaseLease(agentId, resourcePath)
      return textResult({ success: released, message: released ? 'Lease released' : 'No active lease to release' })
    }
  )

  server.registerTool(
    'esc_repair',
    {
      description: 'Run self-healing graph repair to prune dangling edges and refresh stale cards.',
      inputSchema: {
        dryRun: z.boolean().optional().describe('Preview repair operations without modifying disk'),
        auto: z.boolean().optional().describe('Automatically apply structural fixes'),
      },
      annotations: writeAnnotations,
    },
    async ({ dryRun, auto }) => {
      const blocked = writeGuard(options)
      if (blocked) return errorResult(blocked)
      const root = resolveContainedRoot(options)
      const service = new GraphRepairService(root)
      const report = service.repair({ dryRun, auto })
      return textResult({ success: true, report })
    }
  )

  server.registerTool(
    'esc_diff',
    {
      description: 'Compute temporal graph diff between two revisions or from previous revision.',
      inputSchema: {
        from: z.string().optional().describe('Base revision ID'),
        to: z.string().optional().describe('Target revision ID'),
      },
      annotations: readOnlyAnnotations,
    },
    async ({ from, to }) => {
      const root = resolveContainedRoot(options)
      const engine = new GraphDiffEngine(root)
      const diffResult = engine.diff(from, to)
      return textResult({ success: true, diff: diffResult })
    }
  )

  // v1.3 Hybrid Live Sync & AgentBridge Tools
  server.registerTool(
    'esc_sync_status',
    {
      description: 'Get live sync and repository watcher status, revision, and source fingerprint.',
      inputSchema: {},
      annotations: readOnlyAnnotations,
    },
    async () => {
      const root = resolveContainedRoot(options)
      const orchestrator = new SyncOrchestrator({ projectRoot: root })
      const status = orchestrator.getStatus()
      return textResult(status)
    }
  )

  server.registerTool(
    'esc_sync_pending',
    {
      description: 'List pending changes and semantic assessment requests.',
      inputSchema: {
        limit: z.number().int().positive().max(500).optional().describe('Max number of requests to return'),
      },
      annotations: readOnlyAnnotations,
    },
    async ({ limit }) => {
      const root = resolveContainedRoot(options)
      const tx = new GraphTransactionService(root)
      const bridge = new AgentBridge({ projectRoot: root, transactionService: tx })
      const requests = bridge.getPendingRequests().slice(0, limit ?? 20)
      return textResult({ pendingRequests: requests, count: requests.length })
    }
  )

  server.registerTool(
    'esc_agent_attach',
    {
      description: 'Register an active coding agent session for semantic enrichment (ADR-013).',
      inputSchema: {
        agentId: z.string().min(1).describe('Agent identifier (e.g. agent:user-coding-agent)'),
        repoId: z.string().min(1).describe('Repository identifier'),
        worktreeId: z.string().min(1).describe('Worktree identifier'),
        taskId: z.string().optional().describe('Optional task identifier'),
        capabilities: z.array(z.enum(['assessment.pull', 'assessment.submit', 'task.hooks'])).describe('Agent capabilities'),
        ttlSeconds: z.number().int().min(60).max(3600).optional().describe('Requested TTL in seconds (60-3600)'),
      },
      annotations: writeAnnotations,
    },
    async ({ agentId, repoId, worktreeId, taskId, capabilities, ttlSeconds }) => {
      const blocked = writeGuard(options)
      if (blocked) return errorResult(blocked)
      const root = resolveContainedRoot(options)
      const tx = new GraphTransactionService(root)
      const bridge = new AgentBridge({ projectRoot: root, transactionService: tx })
      const session = bridge.register({
        agentId,
        repoId,
        worktreeId,
        taskId,
        capabilities,
        ttlSecondsRequested: ttlSeconds,
      })
      return textResult({ success: true, session })
    }
  )

  server.registerTool(
    'esc_sync_pull_assessment',
    {
      description: 'Pull pending semantic assessment requests for attached agent session.',
      inputSchema: {
        sessionId: z.string().min(1).describe('Agent session ID returned by esc_agent_attach'),
        limit: z.number().int().positive().max(50).optional().describe('Maximum number of requests to pull'),
      },
      annotations: writeAnnotations,
    },
    async ({ sessionId, limit }) => {
      const blocked = writeGuard(options)
      if (blocked) return errorResult(blocked)
      const root = resolveContainedRoot(options)
      const tx = new GraphTransactionService(root)
      const bridge = new AgentBridge({ projectRoot: root, transactionService: tx })
      const requests = bridge.pullPending(sessionId, limit ?? 5)
      return textResult({ requests, count: requests.length })
    }
  )

  server.registerTool(
    'esc_sync_submit_assessment',
    {
      description: 'Submit semantic assessment response from agent without second model bill.',
      inputSchema: {
        requestId: z.string().min(1).describe('Assessment request ID'),
        changeSetId: z.string().min(1).describe('ChangeSet ID'),
        agentSessionId: z.string().min(1).describe('Agent session ID'),
        sourceFingerprint: z.string().min(1).describe('Source fingerprint matching the request'),
        operationId: z.string().min(1).describe('Idempotent operation ID'),
        behaviorSummary: z.string().min(1).describe('Human/agent summary of behavior changes'),
        intent: z.string().optional().describe('Intent behind changes'),
        candidateAffectedFlows: z.array(z.string()).optional(),
        rationale: z.string().optional(),
        proposedDecisions: z.array(z.string()).optional(),
        reportedTestCommands: z.array(z.string()).optional(),
        risks: z.array(z.string()).optional(),
        openQuestions: z.array(z.string()).optional(),
      },
      annotations: writeAnnotations,
    },
    async ({
      requestId,
      changeSetId,
      agentSessionId,
      sourceFingerprint,
      operationId,
      behaviorSummary,
      intent,
      candidateAffectedFlows,
      rationale,
      proposedDecisions,
      reportedTestCommands,
      risks,
      openQuestions,
    }) => {
      const blocked = writeGuard(options)
      if (blocked) return errorResult(blocked)
      const root = resolveContainedRoot(options)
      const tx = new GraphTransactionService(root)
      const bridge = new AgentBridge({ projectRoot: root, transactionService: tx })
      const result = await bridge.submit(
        {
          requestId,
          changeSetId,
          sourceFingerprint,
          agentSessionId,
          behaviorSummary,
          intent,
          candidateAffectedFlows,
          rationale,
          proposedDecisions,
          reportedTestCommands,
          risks,
          openQuestions,
        },
        operationId
      )
      return textResult(result)
    }
  )

  server.registerTool(
    'esc_task_implementation_submitted',
    {
      description: 'Submit task implementation and transition task to ready_for_verification.',
      inputSchema: {
        taskId: z.string().min(1).describe('Task identifier'),
        touchedFiles: z.array(z.string()).describe('List of touched file paths'),
        evidenceRefs: z.array(z.string()).optional().describe('Evidence references'),
        operationId: z.string().min(1).describe('Idempotent operation ID'),
        agentId: z.string().optional().describe('Agent submitting the task'),
      },
      annotations: writeAnnotations,
    },
    async ({ taskId, touchedFiles, evidenceRefs, operationId, agentId }) => {
      const blocked = writeGuard(options)
      if (blocked) return errorResult(blocked)
      const root = resolveContainedRoot(options)
      const tx = new GraphTransactionService(root)
      const coordinator = new TaskCoordinator({ projectRoot: root, transactionService: tx })
      const task = await coordinator.submitTask(
        taskId,
        touchedFiles,
        evidenceRefs ?? [],
        { id: agentId ?? 'agent:user', principalType: 'agent' },
        operationId
      )
      return textResult({ success: true, task })
    }
  )

  return server
}

export async function stdioHandler(options: McpServerOptions = {}): Promise<void> {
  const server = createMcpServer(options)
  const transport = new StdioServerTransport()
  await server.connect(transport)
}

export async function handleHttpRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  options: McpServerOptions = {}
): Promise<void> {
  const server = createMcpServer(options)
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
    maxRequestBodySize: 4 * 1024 * 1024,
  })

  const close = () => {
    void transport.close().catch(() => undefined)
    void server.close().catch(() => undefined)
  }
  res.on('close', close)

  try {
    await server.connect(transport)
    await transport.handleRequest(req, res)
  } catch (_error) {
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          error: {
            code: -32603,
            message: 'Internal MCP error',
          },
          id: null,
        })
      )
    }
  }
}

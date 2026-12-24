/**
 * Esc CLI Interface Module
 */

import { CliDispatcher } from './dispatcher';
import { startInteractiveShell } from './interactive';

export * from './terminal';
export * from './visualizer';
export * from './fuzzy';
export * from './dispatcher';
export * from './interactive';

/** Each command loads its own code when it runs, so starting Esc stays fast. */
export function createDefaultDispatcher(): CliDispatcher {
  const d = new CliDispatcher();

  // 1. CORE
  d.register({
    name: 'init',
    category: 'core',
    summary: 'Initialize Esc living memory in this project',
    usage: 'esc init [--yes] [--no-llm]',
    options: [
      {
        name: 'yes',
        short: '-y',
        type: 'boolean',
        description: 'Overwrite existing configuration without confirmation',
      },
      {
        name: 'no-llm',
        type: 'boolean',
        description: 'Disable LLM calls, use offline models only',
      },
    ],
    examples: ['esc init --yes', 'esc init --no-llm'],
    handler: async (_args, opts) => {
      const { cmdInit } = await import('../commands/init');
      await cmdInit({
        yes: Boolean(opts.yes || opts.y),
        'no-llm': Boolean(opts['no-llm']),
      });
    },
  });

  d.register({
    name: 'sync',
    category: 'core',
    summary:
      'Sync 3D graph (frontend UI, API routes, DB models, and logic flowcharts)',
    usage: 'esc sync [--yes] [--no-llm]',
    options: [
      { name: 'no-llm', type: 'boolean', description: 'Disable LLM enrichment' },
      { name: 'yes', short: '-y', type: 'boolean', description: 'Auto-confirm actions' },
      { name: 'format', type: 'string', description: 'Output format (json) for pending' },
    ],
    examples: ['esc sync', 'esc sync --no-llm', 'esc sync pending --format json'],
    handler: async (args, opts) => {
      const { cmdSync } = await import('../commands/sync');
      await cmdSync({
        'no-llm': Boolean(opts['no-llm']),
        yes: Boolean(opts.yes || opts.y),
        subcommand: args[0],
        format: opts.format ? String(opts.format) : undefined,
      });
    },
  });

  d.register({
    name: 'scan',
    category: 'core',
    summary: 'Build or rebuild project memory map from source code',
    usage: 'esc scan [--full] [--no-llm]',
    options: [
      { name: 'full', type: 'boolean', description: 'Run complete full scan ignoring cache' },
      { name: 'no-llm', type: 'boolean', description: 'Disable LLM enrichment' },
    ],
    examples: ['esc scan --full --no-llm'],
    handler: async (_args, opts) => {
      const { cmdScan } = await import('../commands/scan');
      await cmdScan({
        full: Boolean(opts.full),
        'no-llm': Boolean(opts['no-llm']),
      });
    },
  });

  d.register({
    name: 'update',
    category: 'core',
    summary: 'Incremental refresh after specific code changes',
    usage: 'esc update [paths...] [--no-llm] [--agent <id>]',
    options: [
      { name: 'no-llm', type: 'boolean', description: 'Disable LLM enrichment' },
      { name: 'agent', type: 'string', description: 'Agent identifier performing the update' },
    ],
    examples: ['esc update src/index.ts src/server.ts'],
    handler: async (args, opts) => {
      const { cmdUpdate } = await import('../commands/update');
      await cmdUpdate({
        paths: args,
        'no-llm': Boolean(opts['no-llm']),
        agent: opts.agent ? String(opts.agent) : undefined,
      });
    },
  });

  d.register({
    name: 'rebuild',
    category: 'core',
    summary: 'Recreate derived data and 3D graph from code and ledger',
    usage: 'esc rebuild',
    examples: ['esc rebuild'],
    handler: async () => {
      const { cmdRebuild } = await import('../commands/rebuild');
      await cmdRebuild();
    },
  });

  // 2. REAL-TIME
  d.register({
    name: 'watch',
    category: 'realtime',
    summary: 'Real-time daemon watching file changes and updating the map',
    usage: 'esc watch [enable|disable|status|reconcile] [--scope <dir>]',
    options: [
      {
        name: 'scope',
        type: 'string',
        description: 'Project scope directory to watch (default: .)',
      },
      { name: 'format', type: 'string', description: 'Output format (json)' },
    ],
    examples: [
      'esc watch',
      'esc watch status',
      'esc watch enable --scope .',
      'esc watch reconcile',
    ],
    handler: async (args, opts) => {
      const extraArgs: string[] = [];
      if (opts.scope) extraArgs.push('--scope', String(opts.scope));
      if (opts.format) extraArgs.push('--format', String(opts.format));
      const { cmdWatch } = await import('../commands/watch');
      await cmdWatch(args[0], extraArgs);
    },
  });

  d.register({
    name: 'serve',
    category: 'realtime',
    summary: 'Start local REST API daemon for live UI and MCP over HTTP',
    usage: 'esc serve [--port <n>] [--host <h>] [--daemon] [--stop] [--tunnel]',
    options: [
      {
        name: 'port',
        short: '-p',
        type: 'number',
        description: 'Port to bind (default: 3100)',
      },
      { name: 'host', type: 'string', description: 'Host address to bind' },
      {
        name: 'daemon',
        short: '-d',
        type: 'boolean',
        description: 'Run detached in background',
      },
      { name: 'stop', type: 'boolean', description: 'Stop running background daemon' },
      { name: 'tunnel', type: 'boolean', description: 'Network bind with bearer token auth' },
      { name: 'allow-write', type: 'boolean', description: 'Permit write operations' },
      { name: 'token', type: 'string', description: 'Bearer token for API access' },
      { name: 'project-root', type: 'string', description: 'Workspace directory' },
    ],
    examples: [
      'esc serve --port 3100',
      'esc serve --daemon',
      'esc serve --stop',
    ],
    handler: async (args, opts) => {
      const envPort = process.env.PORT ? Number(process.env.PORT) : undefined;
      const resolvedPort = opts.port ?? opts.p ?? (envPort && Number.isFinite(envPort) ? envPort : 3100);
      const port = Number(resolvedPort);
      const { cmdServe } = await import('../commands/serve');
      await cmdServe({
        port,
        host: opts.host ? String(opts.host) : process.env.HOST?.trim() || undefined,
        tunnel: Boolean(opts.tunnel),
        allowWrite: Boolean(opts['allow-write']),
        token: opts.token ? String(opts.token) : undefined,
        projectRoot: opts['project-root']
          ? String(opts['project-root'])
          : undefined,
        daemon: Boolean(opts.daemon || opts.d),
        stop: Boolean(opts.stop || args.includes('stop')),
      });
    },
  });

  d.register({
    name: 'mcp',
    category: 'realtime',
    summary: 'Start Model Context Protocol (MCP) stdio server for AI agents',
    usage: 'esc mcp [--project-root <dir>]',
    options: [
      { name: 'project-root', type: 'string', description: 'Workspace directory' },
    ],
    examples: ['esc mcp'],
    handler: async (_args, opts) => {
      const { stdioHandler } = await import('../mcp');
      await stdioHandler({
        projectRoot: opts['project-root']
          ? String(opts['project-root'])
          : undefined,
        allowWrite: true,
      });
    },
  });

  d.register({
    name: 'hooks',
    category: 'realtime',
    summary: 'Manage Git hooks integration with automatic fallback',
    usage: 'esc hooks [status|install|uninstall] [--project-root <dir>]',
    options: [
      { name: 'project-root', type: 'string', description: 'Workspace directory' },
    ],
    examples: ['esc hooks status', 'esc hooks install'],
    handler: async (args, opts) => {
      const { cmdHooks } = await import('../commands/hooks');
      await cmdHooks(args[0] ?? 'status', {
        projectRoot: opts['project-root']
          ? String(opts['project-root'])
          : undefined,
      });
    },
  });

  // 3. ANALYSIS
  d.register({
    name: 'blast',
    category: 'analysis',
    summary: 'Compute cross-plane semantic blast radius of an AST symbol',
    usage: 'esc blast "<target>"',
    examples: ['esc blast "RepositoryWatcher"', 'esc blast "watcher.ts"'],
    handler: async (args) => {
      const { cmdBlast } = await import('../commands/blast');
      await cmdBlast(args.join(' '));
    },
  });

  d.register({
    name: 'impact',
    category: 'analysis',
    summary: 'List everything that depends on a target file or symbol',
    usage: 'esc impact <target> [--class <class>] [--json] [--max-depth <n>]',
    options: [
      { name: 'class', type: 'string', description: 'Filter by dependency class' },
      { name: 'json', type: 'boolean', description: 'Output JSON' },
      { name: 'max-depth', type: 'number', description: 'Maximum traversal depth' },
    ],
    examples: ['esc impact packages/cli/src/index.ts', 'esc impact DB --json'],
    handler: async (args, opts) => {
      const { cmdImpact } = await import('../commands/impact');
      await cmdImpact(args[0] ?? '', {
        class: opts.class,
        json: Boolean(opts.json),
        maxDepth: opts['max-depth'] ? Number(opts['max-depth']) : undefined,
      });
    },
  });

  d.register({
    name: 'flow',
    category: 'analysis',
    summary: 'View extracted logic flowcharts and decision trees',
    usage: 'esc flow [name]',
    examples: ['esc flow', 'esc flow handleClaimPending'],
    handler: async (args) => {
      const { cmdFlow } = await import('../commands/flow');
      await cmdFlow(args[0]);
    },
  });

  d.register({
    name: 'trace',
    category: 'analysis',
    summary: 'Trace 3D cross-layer path from UI button to DB model',
    usage: 'esc trace "<target>"',
    examples: ['esc trace "App.tsx -> database.sqlite"'],
    handler: async (args) => {
      const { cmdTrace } = await import('../commands/flow');
      await cmdTrace(args.join(' '));
    },
  });

  d.register({
    name: 'view',
    category: 'analysis',
    summary:
      'Render architectural views (graph, flow, structure, matrix, layers)',
    usage: 'esc view <kind> [--level <n>] [--format mermaid|json|html] [--target <id>]',
    options: [
      { name: 'level', type: 'number', description: 'Detail level (0-2)' },
      { name: 'format', type: 'string', description: 'Output format (mermaid|json|html)' },
      { name: 'target', type: 'string', description: 'Target file, flow, or usecase' },
    ],
    examples: ['esc view layers', 'esc view routes --format json'],
    handler: async (args, opts) => {
      const { cmdView } = await import('../commands/view');
      await cmdView(args[0] ?? '', {
        level: Number(opts.level ?? 0),
        format: opts.format as any,
        target: opts.target ? String(opts.target) : undefined,
      });
    },
  });

  d.register({
    name: 'diff',
    category: 'analysis',
    summary:
      'Temporal graph diff comparing architectural changes between revisions',
    usage: 'esc diff [fromRev] [toRev] [--from <rev>] [--to <rev>]',
    options: [
      { name: 'from', type: 'string', description: 'Base revision ID' },
      { name: 'to', type: 'string', description: 'Target revision ID' },
    ],
    examples: ['esc diff --from rev-1 --to rev-2', 'esc diff rev-1 rev-2'],
    handler: async (args, opts) => {
      const fromArg = opts.from ? String(opts.from) : args[0] ? String(args[0]) : undefined;
      const toArg = opts.to ? String(opts.to) : args[1] ? String(args[1]) : undefined;
      const { cmdDiff } = await import('../commands/diff');
      await cmdDiff({
        from: fromArg,
        to: toArg,
      });
    },
  });

  d.register({
    name: 'rules',
    category: 'analysis',
    summary: 'Evaluate declarative architecture rules, layers, and cycle bans',
    usage: 'esc rules [check] [--json]',
    options: [
      { name: 'json', type: 'boolean', description: 'Output JSON report' },
    ],
    examples: ['esc rules check', 'esc rules check --json'],
    handler: async (args, opts) => {
      const { cmdRules } = await import('../commands/rules');
      await cmdRules(args[0] ?? 'check', { json: Boolean(opts.json) });
    },
  });

  d.register({
    name: 'tests',
    category: 'analysis',
    summary: 'Test intelligence discovery and test-impact analysis',
    usage: 'esc tests [--impact <path>] [--run]',
    options: [
      { name: 'impact', type: 'string', description: 'Analyze impacted tests for a file path' },
      { name: 'run', type: 'boolean', description: 'Execute impacted or recommended test command' },
    ],
    examples: ['esc tests', 'esc tests --impact src/index.ts'],
    handler: async (_args, opts) => {
      const { cmdTests } = await import('../commands/tests');
      await cmdTests({
        impact: opts.impact ? String(opts.impact) : undefined,
        run: Boolean(opts.run),
      });
    },
  });

  d.register({
    name: 'query',
    category: 'analysis',
    summary: 'Search the graph within a token budget using BM25',
    usage: 'esc query "<text>" [--related "<words>"] [--budget <n>] [--depth <n>]',
    options: [
      { name: 'budget', type: 'number', description: 'Token budget limit' },
      { name: 'depth', type: 'number', description: 'Graph neighbor traversal depth' },
      { name: 'related', type: 'string', description: 'Other words the code may use, separated by commas' },
    ],
    examples: ['esc query "ChangeJournal" --budget 1000', 'esc query "only one at a time" --related "lock, mutex"'],
    handler: async (args, opts) => {
      const { cmdQuery, relatedWordsFrom } = await import('../commands/query');
      await cmdQuery(args.join(' '), {
        budget: Number(opts.budget ?? 2000),
        depth: Number(opts.depth ?? 1),
        related: relatedWordsFrom(opts.related),
      });
    },
  });

  d.register({
    name: 'file',
    category: 'analysis',
    summary: 'Show file card with callers and callees',
    usage: 'esc file <path>',
    examples: ['esc file packages/cli/src/index.ts'],
    handler: async (args) => {
      const { cmdFile } = await import('../commands/file');
      await cmdFile(args[0] ?? '');
    },
  });

  d.register({
    name: 'usecase',
    category: 'analysis',
    summary: 'View extracted use case card and related flows',
    usage: 'esc usecase [name]',
    examples: ['esc usecase'],
    handler: async (args) => {
      const { cmdUsecase } = await import('../commands/usecase');
      await cmdUsecase(args[0]);
    },
  });

  // 4. AGENT
  d.register({
    name: 'context',
    category: 'agent',
    summary: 'Generate token-budgeted context cards for the current task',
    usage: 'esc context [task] [--task <text>] [--related "<words>"] [--budget <n>] [--json] [--no-llm]',
    options: [
      { name: 'task', type: 'string', description: 'Task description to generate context for' },
      { name: 'related', type: 'string', description: 'Other words the code may use, separated by commas' },
      { name: 'budget', type: 'number', description: 'Token budget (default: 2000)' },
      { name: 'json', type: 'boolean', description: 'Output JSON envelope' },
      { name: 'no-llm', type: 'boolean', description: 'Disable LLM calls' },
    ],
    examples: ['esc context "Add OpenTelemetry tracing" --budget 1500'],
    handler: async (args, opts) => {
      const taskArg = typeof opts.task === 'string' && opts.task.trim()
        ? opts.task.trim()
        : args.join(' ').trim()
      const { cmdContext } = await import('../commands/context');
      const { relatedWordsFrom } = await import('../commands/query');
      await cmdContext({
        'no-llm': Boolean(opts['no-llm']),
        task: taskArg || undefined,
        related: relatedWordsFrom(opts.related),
        budget: opts.budget !== undefined ? Number(opts.budget) : undefined,
        json: Boolean(opts.json),
      });
    },
  });

  d.register({
    name: 'brief',
    category: 'agent',
    summary: 'Generate a task brief with L0-L3 complexity classification',
    usage: 'esc brief "<goal>" [--related "<words>"] [--no-llm]',
    options: [
      { name: 'related', type: 'string', description: 'Other words the code may use, separated by commas' },
      { name: 'no-llm', type: 'boolean', description: 'Disable LLM calls' },
    ],
    examples: ['esc brief "Add rate limiting to REST server"'],
    handler: async (args, opts) => {
      const { cmdBrief } = await import('../commands/brief');
      const { relatedWordsFrom } = await import('../commands/query');
      await cmdBrief({
        goal: args.join(' '),
        related: relatedWordsFrom(opts.related),
        'no-llm': Boolean(opts['no-llm']),
      });
    },
  });

  d.register({
    name: 'task',
    category: 'agent',
    summary: 'Manage open agent task lifecycle (start, note, done)',
    usage: 'esc task <start|note|done> [args] [--agent <id>] [--as <type>]',
    options: [
      { name: 'no-llm', type: 'boolean', description: 'Disable LLM calls' },
      { name: 'summary', type: 'string', description: 'Task completion summary' },
      { name: 'as', type: 'string', description: 'What a note is: note (default), done, next, question, answered' },
      { name: 'agent', type: 'string', description: 'Agent identifier' },
    ],
    examples: [
      'esc task start "Fix login bug" --agent agent-1',
      'esc task note "Identified session token issue" --agent agent-1',
      'esc task note "Add a test for expired tokens" --as next',
      'esc task done task-123 --summary "Resolved session issue" --agent agent-1',
    ],
    handler: async (args, opts) => {
      const sub = args[0];
      const agent = opts.agent ? String(opts.agent) : undefined;
      if (sub === 'start') {
        const { cmdTaskStart } = await import('../commands/task');
        await cmdTaskStart(args.slice(1).join(' '), {
          'no-llm': Boolean(opts['no-llm']),
          agent,
        });
      } else if (sub === 'note') {
        const { cmdTaskNote } = await import('../commands/task');
        await cmdTaskNote(args.slice(1).join(' '), {
          agent,
          as: opts.as !== undefined ? String(opts.as) : undefined,
        });
      } else if (sub === 'done') {
        const { cmdTaskDone } = await import('../commands/task');
        await cmdTaskDone(
          args[1] ?? '',
          opts.summary ? String(opts.summary) : '',
          { agent },
        );
      } else {
        console.error('Unknown task subcommand. Use: start, note, done');
        process.exit(1);
      }
    },
  });

  d.register({
    name: 'handoff',
    category: 'agent',
    summary: 'Render open task context as a brief for the next model',
    usage: 'esc handoff [--agent <id>]',
    options: [{ name: 'agent', type: 'string', description: 'Show only the task of this agent' }],
    examples: ['esc handoff'],
    handler: async (_args, opts) => {
      const { cmdHandoff } = await import('../commands/handoff');
      await cmdHandoff({ agent: opts.agent ? String(opts.agent) : undefined });
    },
  });

  d.register({
    name: 'decide',
    category: 'agent',
    summary: 'Record an architectural design decision linked to a node',
    usage: 'esc decide "<decision text>" [--on <nodeId>] [--agent <id>]',
    options: [
      { name: 'on', type: 'string', description: 'Linked node ID' },
      { name: 'agent', type: 'string', description: 'Authoring agent ID' },
    ],
    examples: [
      'esc decide "Use SQLite WAL for fast concurrent writes" --on DB --agent agent-1',
    ],
    handler: async (args, opts) => {
      const { cmdDecide } = await import('../commands/decide');
      await cmdDecide(args.join(' '), {
        on: opts.on ? String(opts.on) : '',
        agent: opts.agent ? String(opts.agent) : undefined,
      });
    },
  });

  d.register({
    name: 'history',
    category: 'agent',
    summary: 'Inspect unified chronological agent work history (ledger, revisions, tasks, decisions, handoffs)',
    usage: 'esc history [--target <q>] [--agent <id>] [--task <id>] [--kind <k>] [--limit <n>] [--json]',
    options: [
      { name: 'target', type: 'string', description: 'Filter events by keyword' },
      { name: 'agent', type: 'string', description: 'Filter by agent ID or model' },
      { name: 'task', type: 'string', description: 'Filter by task ID' },
      { name: 'kind', type: 'string', description: 'Filter by kind: ledger|revision|task|decision|handoff' },
      { name: 'limit', type: 'number', description: 'Maximum entries (default 30)' },
      { name: 'json', type: 'boolean', description: 'Output JSON report' },
    ],
    examples: ['esc history --limit 20', 'esc history --kind task --json'],
    handler: async (_args, opts) => {
      const { cmdHistory } = await import('../commands/history');
      cmdHistory({
        target: opts.target ? String(opts.target) : undefined,
        agent: opts.agent ? String(opts.agent) : undefined,
        task: opts.task ? String(opts.task) : undefined,
        kind: opts.kind ? String(opts.kind) : undefined,
        limit: opts.limit !== undefined ? Number(opts.limit) : undefined,
        json: Boolean(opts.json),
      });
    },
  });

  d.register({
    name: 'record',
    category: 'agent',
    summary: 'Record an authored work-history event into .esc/ledger',
    usage: 'esc record "<summary>" [--why "<reason>"] [--agent <id>] [--task <id>]',
    options: [
      { name: 'why', type: 'string', description: 'Reason for the change' },
      { name: 'agent', type: 'string', description: 'Agent identifier' },
      { name: 'task', type: 'string', description: 'Task identifier' },
      { name: 'branch', type: 'string', description: 'Branch name' },
    ],
    examples: ['esc record "Hardened webhook verification" --why "Prevent replay attacks"'],
    handler: async (args, opts) => {
      const { cmdRecord } = await import('../commands/history');
      cmdRecord(args.join(' '), {
        why: opts.why ? String(opts.why) : undefined,
        agent: opts.agent ? String(opts.agent) : undefined,
        task: opts.task ? String(opts.task) : undefined,
        branch: opts.branch ? String(opts.branch) : undefined,
      });
    },
  });

  d.register({
    name: 'job',
    category: 'agent',
    summary: 'Multi-agent job coordinator (create, list, claim, complete, status)',
    usage: 'esc job <create|list|claim|complete|status> [args]',
    options: [
      { name: 'agent', type: 'string', description: 'Agent identifier when claiming' },
      { name: 'role', type: 'string', description: 'Agent role when claiming' },
      { name: 'tasks', type: 'string', description: 'Semicolon-separated subtasks when creating a job' },
    ],
    examples: ['esc job list', 'esc job claim --agent agent-1 --role builder'],
    handler: async (args, opts) => {
      const { cmdJob } = await import('../commands/job');
      await cmdJob(args, {
        agent: opts.agent ? String(opts.agent) : undefined,
        role: opts.role ? String(opts.role) : undefined,
        tasks: opts.tasks ? String(opts.tasks) : undefined,
      });
    },
  });

  d.register({
    name: 'locks',
    category: 'agent',
    summary: 'Multi-agent advisory file locks and lease management',
    usage: 'esc locks [list|release] [path]',
    examples: ['esc locks list', 'esc locks release src/index.ts'],
    handler: async (args) => {
      const { cmdLocks } = await import('../commands/locks');
      await cmdLocks(args[0] ?? 'list', args[1]);
    },
  });

  d.register({
    name: 'key',
    category: 'agent',
    summary: 'Manage MCP connector API keys (generate, list, revoke)',
    usage: 'esc key [generate|list|revoke] [args]',
    examples: ['esc key list', 'esc key generate --name "Cursor"'],
    options: [
      { name: 'name', type: 'string', description: 'Key display name' },
      { name: 'role', type: 'string', description: 'reader, operator (default), or admin' },
    ],
    handler: async (args, opts) => {
      const { cmdKey } = await import('../commands/key');
      await cmdKey(args, opts);
    },
  });

  d.register({
    name: 'api',
    category: 'realtime',
    summary:
      'Manage Esc API key authentication (set, disconnect, generate, get, verify, list, revoke)',
    usage: 'esc api <set|disconnect|generate|get|verify|list|revoke> [args]',
    options: [
      { name: 'name', type: 'string', description: 'Name identifier for generated key' },
      { name: 'role', type: 'string', description: 'reader, operator (default), or admin' },
    ],
    examples: [
      'esc api set <api-key>',
      'esc api disconnect',
      'esc api generate',
      'esc api get',
      'esc api verify',
      'esc api list',
      'esc api revoke <keyId>',
    ],
    handler: async (args, opts) => {
      const { cmdApi } = await import('../commands/api');
      await cmdApi(args, opts);
    },
  });

  d.register({
    name: 'auth',
    category: 'realtime',
    summary: 'Manage local user account recovery and password resets',
    usage: 'esc auth <reset-password|delete-account> <email> [--set-password <pwd>] [--url <origin>] [--yes]',
    options: [
      { name: 'set-password', type: 'string', description: 'Set a new password directly (8+ chars)' },
      { name: 'url', type: 'string', description: 'Base origin URL for the reset link' },
      { name: 'yes', type: 'boolean', description: 'Confirm deleting an account' },
    ],
    examples: [
      'esc auth reset-password builder@example.com',
      'esc auth reset-password builder@example.com --set-password "new-strong-password"',
    ],
    handler: async (args, opts) => {
      const rootArg = typeof opts['project-root'] === 'string' ? opts['project-root'] : undefined;
      const { cmdAuth } = await import('../commands/auth');
      await cmdAuth(args, opts, rootArg);
    },
  });

  d.register({
    name: 'billing',
    aliases: ['pay', 'sub', 'upgrade'],
    category: 'realtime',
    summary:
      'Manage subscriptions, API key quotas, Razorpay checkout and credit top-ups',
    usage: 'esc billing <plans|status|subscribe|portal|topup|simulate> [args]',
    options: [
      { name: 'key', type: 'string', description: 'Target API key ID or prefix' },
      { name: 'tier', type: 'string', description: 'Target tier (standard, pro)' },
    ],
    examples: [
      'esc billing plans',
      'esc billing status',
      'esc billing subscribe standard',
      'esc billing portal',
      'esc billing topup 10',
      'esc billing simulate checkout_completed --tier pro',
    ],
    handler: async (args, opts) => {
      const rootArg = typeof opts['project-root'] === 'string' ? opts['project-root'] : undefined;
      const { cmdBilling } = await import('../commands/billing');
      await cmdBilling(args, opts, rootArg);
    },
  });

  // 5. SYSTEM
  d.register({
    name: 'status',
    category: 'system',
    summary: 'Show project status, health, and indexed 3D facts count',
    usage: 'esc status [--json]',
    options: [
      { name: 'json', type: 'boolean', description: 'Output JSON summary' },
    ],
    examples: ['esc status', 'esc status --json'],
    handler: async (_args, opts) => {
      const { cmdStatus } = await import('../commands/status');
      await cmdStatus({ json: Boolean(opts.json) });
    },
  });

  d.register({
    name: 'doctor',
    category: 'system',
    summary: 'Run end-to-end health and integrity diagnostics',
    usage: 'esc doctor',
    examples: ['esc doctor'],
    handler: async () => {
      const { cmdDoctor } = await import('../commands/doctor');
      await cmdDoctor();
    },
  });

  d.register({
    name: 'verify',
    category: 'system',
    summary: 'Check source hashes, dangling IDs, and flow integrity',
    usage: 'esc verify',
    examples: ['esc verify'],
    handler: async () => {
      const { cmdVerify } = await import('../commands/verify');
      await cmdVerify();
    },
  });

  d.register({
    name: 'repair',
    category: 'system',
    summary: 'Self-healing repair of dangling edges and stale context cards',
    usage: 'esc repair [--auto] [--dry-run]',
    options: [
      { name: 'auto', type: 'boolean', description: 'Automatically apply suggested repairs' },
      {
        name: 'dry-run',
        type: 'boolean',
        description: 'Simulate repairs without modifying disk',
      },
    ],
    examples: ['esc repair', 'esc repair --auto'],
    handler: async (_args, opts) => {
      const { cmdRepair } = await import('../commands/repair');
      await cmdRepair({
        dryRun: Boolean(opts['dry-run']),
        auto: Boolean(opts.auto),
      });
    },
  });

  d.register({
    name: 'drift',
    category: 'system',
    summary: 'Detect runtime schema or architectural drift across environments',
    usage: 'esc drift [--env <name>] [--json]',
    options: [
      { name: 'env', type: 'string', description: 'Target environment name' },
      { name: 'json', type: 'boolean', description: 'Output JSON report' },
    ],
    examples: ['esc drift', 'esc drift --json'],
    handler: async (_args, opts) => {
      const { cmdDrift } = await import('../commands/drift');
      await cmdDrift({
        env: opts.env ? String(opts.env) : undefined,
        json: Boolean(opts.json),
      });
    },
  });

  d.register({
    name: 'incident',
    category: 'system',
    summary: 'Correlate runtime errors and logs with architectural symbols',
    usage: 'esc incident [declare|list|mitigate|resolve] [target] [options]',
    options: [
      { name: 'severity', type: 'string', description: 'critical | high | medium | low' },
      { name: 'services', type: 'string', description: 'Comma-separated affected services' },
      { name: 'commit', type: 'string', description: 'Suspected root cause commit' },
      { name: 'status', type: 'string', description: 'Filter by open | mitigated | resolved' },
      { name: 'summary', type: 'string', description: 'Mitigation or resolution summary' },
      { name: 'json', type: 'boolean', description: 'Output JSON' },
    ],
    examples: ['esc incident list', 'esc incident declare "Auth 500" --severity high'],
    handler: async (args, opts) => {
      const { cmdIncident } = await import('../commands/incident');
      await cmdIncident(args[0] ?? 'list', args[1], {
        severity: opts.severity as any,
        services: opts.services ? String(opts.services) : undefined,
        commit: opts.commit ? String(opts.commit) : undefined,
        status: opts.status as any,
        summary: opts.summary ? String(opts.summary) : undefined,
        json: Boolean(opts.json),
      });
    },
  });

  d.register({
    name: 'config',
    category: 'system',
    summary: 'Inspect or update Esc workspace settings (.esc/config.json)',
    usage: 'esc config [show|get|set] [key] [value] [--json]',
    options: [
      { name: 'json', type: 'boolean', description: 'Output JSON' },
    ],
    examples: ['esc config', 'esc config set noLlm true'],
    handler: async (args, opts) => {
      const { cmdConfig } = await import('../commands/config-cmd');
      await cmdConfig(args, { json: Boolean(opts.json) });
    },
  });

  d.register({
    name: 'backup',
    category: 'system',
    summary: 'Create a verified atomic SQLite snapshot backup',
    usage: 'esc backup [--output <path>]',
    options: [
      { name: 'output', short: '-o', type: 'string', description: 'Destination path inside workspace' },
    ],
    examples: ['esc backup', 'esc backup -o .esc/database.sqlite.bak'],
    handler: async (_args, opts) => {
      const { cmdBackup } = await import('../commands/backup');
      await cmdBackup({
        output: opts.output ? String(opts.output) : opts.o ? String(opts.o) : undefined,
      });
    },
  });

  d.register({
    name: 'migrate',
    category: 'system',
    summary: 'Upgrade .esc schema to current canonical version (v4 / v1.3.0)',
    usage: 'esc migrate [--dry-run] [--force]',
    options: [
      { name: 'dry-run', type: 'boolean', description: 'Preview migration steps without writing' },
      { name: 'force', type: 'boolean', description: 'Force migration even if already current' },
    ],
    examples: ['esc migrate', 'esc migrate --dry-run'],
    handler: async (_args, opts) => {
      const { cmdMigrate } = await import('../commands/migrate');
      await cmdMigrate({
        dryRun: Boolean(opts['dry-run']),
        force: Boolean(opts.force),
      });
    },
  });

  d.register({
    name: 'export',
    category: 'system',
    summary: 'Export knowledge graph as JSON or Markdown bundle',
    usage: 'esc export [--format json|markdown] [--output <path>]',
    options: [
      { name: 'format', type: 'string', description: 'Export format: json | markdown' },
      { name: 'output', short: '-o', type: 'string', description: 'Output file path' },
    ],
    examples: ['esc export --format json -o esc-export.json'],
    handler: async (_args, opts) => {
      const { cmdExport } = await import('../commands/export');
      await cmdExport({
        format: opts.format as any,
        output: opts.output
          ? String(opts.output)
          : opts.o
            ? String(opts.o)
            : undefined,
      });
    },
  });

  d.register({
    name: 'quality',
    aliases: ['audit', 'scorecard'],
    category: 'system',
    summary:
      'Evaluate Esc architectural quality, latency, token compaction & security',
    usage: 'esc quality [--json] [--output <path>] [--quick]',
    options: [
      {
        name: 'json',
        type: 'boolean',
        description: 'Output results in machine-readable JSON format',
      },
      {
        name: 'output',
        short: '-o',
        type: 'string',
        description: 'Custom path for quality report artifact',
      },
      { name: 'quick', type: 'boolean', description: 'Skip long-running stress cycles' },
    ],
    examples: [
      'esc quality',
      'esc quality --json',
      'esc quality -o .esc/quality.json',
    ],
    handler: async (_args, opts) => {
      const { cmdQuality } = await import('../commands/quality');
      await cmdQuality({
        json: Boolean(opts.json),
        output: opts.output
          ? String(opts.output)
          : opts.o
            ? String(opts.o)
            : undefined,
        quick: Boolean(opts.quick),
      });
    },
  });

  // INTERACTIVE SHELL COMMAND
  d.register({
    name: 'interactive',
    aliases: ['shell', 'tui'],
    category: 'realtime',
    summary: 'Launch the interactive Esc terminal shell & dashboard',
    usage: 'esc interactive',
    examples: ['esc interactive', 'esc shell'],
    handler: async () => {
      await startInteractiveShell(d);
    },
  });

  d.register({
    name: 'gate',
    category: 'system',
    summary: 'Inspect CLI role, plan tier, quota gates, and gate audit logs',
    usage: 'esc gate <check|policies|audit> [command]',
    options: [
      { name: 'json', type: 'boolean', description: 'Output structured JSON' },
      { name: 'limit', type: 'number', description: 'Number of audit entries to display' },
    ],
    examples: [
      'esc gate check rebuild',
      'esc gate check export --json',
      'esc gate policies',
      'esc gate audit --limit 20',
    ],
    handler: async (args, opts) => {
      const rootArg = typeof opts['project-root'] === 'string' ? opts['project-root'] : undefined;
      const { cmdGate } = await import('../commands/gate');
      await cmdGate(args, opts, rootArg);
    },
  });

  return d;
}

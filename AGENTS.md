# AGENTS.md

## Esc Marker-Based Integration

This project uses Esc for deterministic knowledge management and codebase understanding.

### Available Commands

- `esc init` - Initialize Esc in this project
- `esc sync` - Sync the project and update the 3D knowledge graph
- `esc watch` - Real-time incremental daemon watching file changes (<50ms)
- `esc blast <target>` - Compute cross-plane semantic blast radius of an AST symbol
- `esc serve [--port]` - Start local REST API daemon for live UI and WebSocket bridge
- `esc flow [name]` - View extracted logic flowcharts and decision trees
- `esc trace "<target>"` - Trace 3D cross-layer path from UI button to DB model
- `esc job <subcommand>` - Multi-agent job coordinator (create, list, claim, complete)
- `esc status` - Show esc status and indexed 3D facts count
- `esc doctor` - Run health checks
- `esc rebuild` - Recreate derived data from code and ledger
- `esc brief <goal>` - Generate a brief for a task goal
- `esc context` - Generate context cards for the current task
- `esc mcp` - Run Model Context Protocol server for AI assistants

### Project Structure

- `.esc/` - Esc internal data directory (ledger, tree, config)
- `AGENTS.md` - Integration markers for AI assistants (this file)
- `CLAUDE.md` - Claude Code integration markers
- `bench/` - Benchmark tasks and baseline results
- `fixtures/` - Test fixtures for benchmark validation
- `packages/` - npm workspaces (@esc/dictionary, @esc/cli)

### Marker Conventions

- **TODO**: Add implementation task markers with `@tag` syntax
- **FIXME**: Add fix task markers with `@tag` syntax
- **AGENT**: Mark code sections handled by autonomous agents
- **HUMAN**: Mark code sections requiring human review

### Esc Configuration

Run `esc config` to view/update settings. Key settings include:
- `noLlm` - Disable LLM calls, use offline/local models only
- `projectId` - Unique identifier for this project in the knowledge graph

### Typical Workflow

1. `esc init --yes` - Initialize Esc (creates `.esc/` config, AGENTS.md, CLAUDE.md)
2. `npm run watch:enable` - Enable hybrid watcher service
3. `npm run watch:reconcile` - Reconcile source fingerprints and verify revision
4. `npm run watch` - Start live incremental file watcher (<50ms AST hot-sync)
5. `npm run serve` - Start 3D visual graph dashboard at http://localhost:3100
6. `esc blast "<target>"` - Compute 3-plane semantic blast radius before editing
7. `esc context` - Generate token-budgeted context cards for AI prompts
8. See [REALTIME_USER_GUIDE.md](file:///d:/Work%20Space/Project/Esc/REALTIME_USER_GUIDE.md) for full developer details.
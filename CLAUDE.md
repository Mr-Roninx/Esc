# CLAUDE.md

## Claude Code Integration

This project is managed by Esc, a deterministic knowledge framework that maintains a living project memory.

### Quick Start

```bash
$ npm run watch:enable    # Enable hybrid watcher service
$ npm run watch:reconcile # Reconcile source hashes
$ npm run watch           # Run live file watcher (<50ms hot-sync)
$ npm run serve           # Launch 3D web UI & REST daemon (:3100)
$ esc blast "<symbol>"    # 3-plane cross-stack impact analysis
$ esc context             # Context cards within token budgets
```

See [REALTIME_USER_GUIDE.md](file:///d:/Work%20Space/Project/Esc/REALTIME_USER_GUIDE.md) for comprehensive guide.

### Available Commands

- `esc init [--yes] [--no-llm]` - Set up Esc with optional LLM disabling
- `esc sync [--yes] [--no-llm]` - Sync and update the 3D knowledge graph
- `esc watch` - Real-time daemon watching file changes & hot-reindexing (<50ms)
- `esc blast <target>` - Compute cross-plane semantic blast radius of an AST symbol
- `esc serve [--port]` - Start local REST API daemon for live UI and WebSocket bridge
- `esc flow [name]` - View extracted logic flowcharts and decision trees
- `esc trace "<target>"` - Trace 3D cross-layer path from UI button to DB model
- `esc job <subcommand>` - Multi-agent job coordinator (create, list, claim, complete)
- `esc status` - Show project health and status
- `esc doctor` - Run health checks on all components
- `esc rebuild` - Recreate derived data from code and ledger
- `esc brief <goal>` - Generate a brief for a task goal (L0-L3 classification)
- `esc context` - Generate context cards within token budgets
- `esc mcp` - Run Model Context Protocol server for Claude / agent assistants

### Development Workflow

1. Run `esc init --yes` to initialize the project
2. Run `esc sync` to scan the codebase and populate the ledger
3. Use `esc brief "Add user authentication"` to plan work
4. Run `esc context` to get task-focused context cards
5. Use `esc doctor` to verify project health

### Marker Conventions

- **TODO**: Implementation tasks pending completion
- **FIXME**: Known issues that need fixing
- **AGENT**: Code sections handled by autonomous agents
- **HUMAN**: Code sections requiring human review

### Configuration

Run `esc config` to view and update settings:
- `noLlm` - Disable LLM calls for offline/local-only operation
- `projectId` - Unique project identifier in the knowledge graph

### Token Budget Awareness

- File cards: ~150 tokens each
- Feature cards: ~300 tokens each  
- Digests: 2-3 KB with "omitted" footer for overflow items
- L0-L3 classification helps prioritize work within token limits
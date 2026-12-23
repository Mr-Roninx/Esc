<p align="center">
  <img src="Logo/Logo-03.svg" alt="Esc Logo" width="380" />
</p>

# Esc Real-Time User & Developer Guide

Welcome to **Esc** (**E**ngineering **S**ession **C**ontext) — the living project memory framework designed for real-time software engineering and AI coding agents.

This guide provides everything developers, architects, and AI agents need to run, configure, and collaborate in real-time.

---

## 1. Quick Start

Esc provides deterministic knowledge graph synchronization and AST understanding across your entire codebase.

### One-Command Setup

```bash
# 1. Enable real-time hybrid watcher
npm run watch:enable

# 2. Run initial source hash reconciliation
npm run watch:reconcile

# 3. Check live watcher and graph status
npm run watch:status
```

---

## 2. Real-Time Core Modes

### A. Live Incremental Watcher (`npm run watch`)
Runs a continuous, low-latency filesystem observer that detects file creations, edits, renames, and deletions in real-time:
```bash
npm run watch
# or
node packages/cli/dist/index.mjs watch
```
- **Hot-Reindexing:** Re-reads only the files that changed. A full update takes a few seconds, longer on bigger projects.
- **Debounced Batching:** 80ms coalescing window avoids redundant churn during rapid typing.
- **Safety Ignores:** Automatically excludes `node_modules`, `.git`, `dist`, `.esc`, build outputs, and `.env*` files.

### B. 3D Web Visualization & REST Daemon (`npm run serve`)
Launches the local HTTP/WebSocket daemon serving the interactive 3D knowledge graph UI and live REST endpoints:
```bash
# Foreground interactive server:
npm run serve

# Background daemon mode:
npm run serve:daemon

# Stop background daemon:
npm run serve:stop
```
- **Web Dashboard:** Open [http://localhost:3100](http://localhost:3100) to inspect:
  - 3D visual graph across UI (Z=0), API/Domain (Z=1), and Database/Backend (Z=2)
  - Visual logic flowcharts and decision trees
  - Active multi-agent jobs and file leases
- **REST Endpoints:**
  - `GET /api/health` — Daemon and database status
  - `GET /api/projects` — Project metadata and summary
  - `GET /api/graph/3d` — Nodes, edges, and plane coordinates
  - `GET /api/flows` — Extracted decision flowcharts
  - `POST /api/jobs/claim` — Multi-agent job claim coordination

---

## 3. IDE & AI Assistant Integration (MCP)

Esc exposes 41 tools and 4 prompt templates through the standard **Model Context Protocol (MCP)**.

### Cursor IDE Configuration
Esc is automatically pre-configured in [.cursor/mcp.json](file:///.cursor/mcp.json):
```json
{
  "mcpServers": {
    "esc": {
      "command": "node",
      "args": ["packages/cli/dist/index.mjs", "mcp"],
      "env": {
        "NODE_ENV": "development"
      }
    }
  }
}
```

### VS Code / Roo Code / Cline Configuration
Pre-configured in [.vscode/mcp.json](file:///.vscode/mcp.json) and root [mcp.json](file:///mcp.json):
```json
{
  "mcpServers": {
    "esc": {
      "command": "node",
      "args": ["packages/cli/dist/index.mjs", "mcp"]
    }
  }
}
```

### Claude Desktop Configuration
Add to your Claude Desktop config file (`claude_desktop_config.json`):
```json
{
  "mcpServers": {
    "esc": {
      "command": "node",
      "args": ["D:\\Work Space\\Project\\Esc\\packages\\cli\\dist\\index.mjs", "mcp"]
    }
  }
}
```

---

## 4. Daily Developer Commands

| Command | Shortcut | Description |
| :--- | :--- | :--- |
| `esc watch` | `npm run watch` | Continuous real-time file watcher & hot-sync |
| `esc watch status` | `npm run watch:status` | Check watcher lease, active PID, and pending queue |
| `esc watch reconcile` | `npm run watch:reconcile`| Reconcile source hashes and commit verified revision |
| `esc blast "<symbol>"` | `npm run blast` | Compute 3-plane semantic blast radius of any AST symbol |
| `esc trace "<target>"` | `node packages/cli/dist/index.mjs trace` | Trace cross-plane path from UI button to DB model |
| `esc flow [name]` | `node packages/cli/dist/index.mjs flow` | View extracted logic flowcharts and decision trees |
| `esc context [task]` | `node packages/cli/dist/index.mjs context` | Generate token-budgeted context cards for AI prompts |
| `esc doctor` | `npm run doctor` | Health audit (SQLite WAL, schema v4, edge envelopes) |
| `esc serve` | `npm run serve` | Start 3D web UI & REST daemon on port 3100 |

---

## 5. Agent Workflow Protocol

When coding agents (Claude, Cursor, Antigravity) work on this repository:
1. **Before modifying code:** Run `esc blast <target>` to inspect callers and dependent models.
2. **Before exploring:** Call `esc context` or `esc_task_start` to consume verified context cards within token budgets.
3. **During development:** The real-time watcher automatically captures incremental changes without full rescans.
4. **Before committing:** Run `esc doctor` and `esc verify` to confirm 100% graph and hash integrity.

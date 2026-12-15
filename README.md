<p align="center">
  <img src="Logo/Logo-03.svg" alt="Esc — Engineering Session Context" width="520" />
</p>

Deployment boundaries, release checks, authentication changes, and recovery guidance
are documented in [Operating Esc](OPERATIONS.md).

<p align="center">
  <strong>Engineering Session Context — Deterministic 3D Living Memory for AI Coding Agents</strong>
</p>

<p align="center">
  <a href="#-quick-start">Quick Start</a> •
  <a href="#-key-capabilities">Capabilities</a> •
  <a href="#-3d-cross-plane-architecture">3D Architecture</a> •
  <a href="#-mcp-integration-for-ai-agents">MCP Protocol</a> •
  <a href="#-bespoke-cli-interface">CLI Interface</a> •
  <a href="REALTIME_USER_GUIDE.md">Real-Time User Guide</a>
</p>

---

## ⚡ Overview

**Esc** (**E**ngineering **S**ession **C**ontext) maintains an immutable, model-free, deterministic 3D knowledge graph of your entire codebase. It allows autonomous AI coding agents (Claude Code, Cursor, Antigravity, Roo Code, Windsurf) and software engineers to:
1. **Understand code instantly** across all 3 spatial planes: Frontend UI (Z=0), Domain/API (Z=1), and Data/Storage (Z=2).
2. **Predict semantic blast radius** before touching code (`esc blast "<symbol>"`).
3. **Capture real-time file updates** with sub-50ms hot-reindexing without running expensive full-project scans.
4. **Coordinate multi-agent teams** using deterministic file locks and claim leases.

---

## 🚀 Quick Start

```bash
# 1. Enable real-time hybrid watcher
npm run watch:enable

# 2. Reconcile source fingerprints
npm run watch:reconcile

# 3. Start live incremental watcher (<50ms AST hot-sync)
npm run watch

# 4. Open the 3D visual graph dashboard (http://localhost:3100)
npm run serve

# 5. Launch the interactive CLI shell
npm run shell
```

---

## 📐 3D Cross-Plane Architecture

```mermaid
flowchart TD
    subgraph Z0 ["Z = 0 : Frontend & Presentation Plane"]
        UI["React / Next.js / Vue / HTML Components"]
        Buttons["User Actions & Form Submissions"]
    end

    subgraph Z1 ["Z = 1 : Domain Logic & API Route Plane"]
        Routes["REST / GraphQL / tRPC Endpoints"]
        Services["Business Logic & Decision Workflows"]
        Flows["Extracted Decision Flowcharts"]
    end

    subgraph Z2 ["Z = 2 : Data Persistence & Storage Plane"]
        Models["Prisma / TypeORM / Drizzle / SQL Schemas"]
        Storage["SQLite WAL (database.sqlite)"]
        Ledger["Atomic CAS Manifests (.esc/revisions/)"]
    end

    Buttons -->|"Triggers"| Routes
    Routes -->|"Executes"| Services
    Services -->|"Extracts Logic"| Flows
    Services -->|"Persists"| Models
    Models -->|"Writes"| Storage
    Storage -->|"Reconciles"| Ledger
```

---

## 🤖 MCP Integration for AI Agents

Esc exposes **41 tools** and **4 prompts** through the standard **Model Context Protocol (MCP)**:
- **Cursor IDE:** Automatically active via [.cursor/mcp.json](file:///.cursor/mcp.json)
- **VS Code / Cline / Roo Code:** Automatically active via [.vscode/mcp.json](file:///.vscode/mcp.json)
- **Claude Desktop:** Connect via `node packages/cli/dist/index.mjs mcp`

### Core MCP Tools:
- `esc_context`: Token-budgeted context cards tailored to your prompt
- `esc_blast`: 3-plane semantic blast radius of any AST symbol
- `esc_flow`: Decision tree logic extraction with Mermaid flowcharts
- `esc_trace_3d`: UI button to database model cross-plane path tracing
- `esc_task_start` & `esc_task_done`: Multi-turn agent lifecycle management

---

## 💻 Bespoke CLI Interface

Esc includes an enterprise terminal user interface:
- **Interactive REPL Shell:** `npm run shell` (tab-completion, live project prompt, command history)
- **Fuzzy Typo Correction:** `esc docter` &rarr; *"Did you mean `esc doctor`?"*
- **Terminal 3D Visualizer:** ASCII/Unicode cross-plane diagrams directly in terminal
- **Categorized ANSI Help:** `esc --help`

---

## 📚 Documentation & Guides

- [REALTIME_USER_GUIDE.md](file:///d:/Work%20Space/Project/Esc/REALTIME_USER_GUIDE.md) — Complete real-time workflow guide
- [AGENTS.md](file:///d:/Work%20Space/Project/Esc/AGENTS.md) — Autonomous agent instructions & markers
- [CLAUDE.md](file:///d:/Work%20Space/Project/Esc/CLAUDE.md) — Claude Code development markers
- [docs/](file:///d:/Work%20Space/Project/Esc/docs/) — Full architecture & engineering specifications

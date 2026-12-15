<div align="center">
  <img src="Logo/Logo-03.svg" alt="Esc — Engineering Session Context" width="460" />

  <h3>Living Memory for Your Codebase</h3>
  <p>
    <strong>Esc connects every screen, API route, and database table in one local map.</strong><br />
    See what will break before you save a file — built for developers and AI coding assistants.
  </p>

  <p>
    <img src="https://img.shields.io/badge/Node.js-%3E%3D20-111114?style=flat-square&logo=node.js&logoColor=white" alt="Node.js 20+" />
    <img src="https://img.shields.io/badge/Sync-%3C50ms%20Local%20AST-111114?style=flat-square" alt="Sub-50ms Local Sync" />
    <img src="https://img.shields.io/badge/MCP-41%20Tools%20%2B%204%20Prompts-3B82F6?style=flat-square" alt="41 MCP Tools" />
    <img src="https://img.shields.io/badge/Privacy-100%25%20Offline%20SQLite-111114?style=flat-square" alt="100% Offline SQLite" />
    <img src="https://img.shields.io/badge/License-MIT-111114?style=flat-square" alt="MIT License" />
  </p>

  <p>
    <a href="#why-esc">Why Esc</a> •
    <a href="#how-it-works">How It Works</a> •
    <a href="#languages">Languages</a> •
    <a href="#quick-start">Quick Start</a> •
    <a href="#ai-mcp">AI &amp; MCP</a> •
    <a href="#web-app">Web App &amp; Hosting</a> •
    <a href="#documentation">Docs</a>
  </p>
</div>

---

## ⚡ What Is Esc? (In Plain English)

Software apps usually live in three separate places:
1. **The Screen (UI)** — buttons, forms, and mobile views.
2. **The Server (API & Logic)** — routes, permission checks, and business rules.
3. **The Database (Data)** — tables, columns, and saved records.

When you or an AI assistant change one line (like renaming a database column or editing a button), it is hard to remember every place that depends on it.

**Esc watches your project quietly on your own computer.** Every time a file changes, Esc updates a fast local map in under **50 milliseconds** (`database.sqlite` inside `.esc/`). Nothing leaves your machine, and no AI credits are needed to read your code structure.

```text
[ Screen Button: "Pay Now" ]            (Z = 0 : Presentation)
             │
             ▼
[ Server Route: POST /api/checkout ]    (Z = 1 : API & Rules)
             │
             ▼
[ Security Check: requireSession() ]    (Z = 1 : Auth Guard)
             │
             ▼
[ Database Table: Order.amount ]        (Z = 2 : Storage)
```

---

<a id="why-esc"></a>

## Why Esc?

| Everyday Problem | Without Esc | With Esc |
| :--- | :--- | :--- |
| **Hidden bugs after edits** | Rename one database field and break a screen three days later | Run `esc blast "<symbol>"` to see every affected screen, route, and table first |
| **AI forgets your project** | Copy-paste dozens of files into every new AI chat | AI reads exact, small context cards via MCP (`esc_context`) |
| **Two AI agents collide** | Two assistants edit the same file and overwrite each other | File locks and short task leases keep parallel agents safe (`esc job`) |
| **Slow full-repo scans** | Wait minutes to re-index after a small edit | Updates only changed files in **&lt; 50 ms** on save (`esc watch`) |
| **Cloud code privacy risk** | Upload private source code to third-party indexers | Runs **100% locally** on SQLite WAL + content-addressed ledger |

---

<a id="how-it-works"></a>

## How It Works

### 1. Three Spatial Planes (`Z = 0`, `Z = 1`, `Z = 2`)

Esc organizes every symbol in your codebase onto three clear layers so paths from screen to database are always traceable:

```mermaid
flowchart TD
    subgraph Z0 ["Z = 0 : Screen & Mobile UI Plane"]
        UI["React / Next.js / Vue / React Native / Flutter / Compose"]
        Actions["Buttons, Forms & Screen Triggers"]
    end

    subgraph Z1 ["Z = 1 : API & Business Logic Plane"]
        Routes["REST / GraphQL / Spring / Ktor / Gin / Echo / Chi Routes"]
        Guards["Auth Middleware & Permission Checks"]
        Flows["Decision Flowcharts & Call Trees"]
    end

    subgraph Z2 ["Z = 2 : Database & Local Memory Plane"]
        Models["Prisma / Drizzle / SQL / JPA / Exposed / Room / Drift / GORM"]
        SQLite["Local SQLite WAL (.esc/database.sqlite)"]
        Ledger["Atomic Revision Ledger (.esc/revisions/)"]
    end

    Actions -->|"Calls"| Routes
    Routes -->|"Checks"| Guards
    Guards -->|"Runs"| Flows
    Flows -->|"Reads / Writes"| Models
    Models -->|"Indexed in"| SQLite
    SQLite -->|"Verified by"| Ledger
```

### 2. Real-Time Sync & Multi-Agent Safety

When a file is saved, only that file is re-parsed. Parallel AI agents coordinate edits with leases and fencing tokens before touching code.

```mermaid
sequenceDiagram
    actor Dev as Developer / Editor
    participant Watch as Esc Watcher (<50ms)
    participant Graph as Local 3D Graph (SQLite)
    actor Agent1 as AI Agent 1 (Cursor)
    actor Agent2 as AI Agent 2 (Claude)

    Dev->>Watch: Saves checkout.ts
    Watch->>Graph: Incremental AST update (<50ms)
    Agent1->>Graph: Ask esc_blast("PaymentCard")
    Graph-->>Agent1: Exact affected routes, UI & tables
    Agent1->>Graph: Claim file lock (TTL lease)
    Agent2->>Graph: Try claiming same file
    Graph-->>Agent2: Blocked until Agent 1 finishes
```

---

<a id="languages"></a>

## Supported Languages

Esc parses source files with **zero external language SDKs or compilers required**:

| Ecosystem | UI (`Z = 0`) | API &amp; Logic (`Z = 1`) | Data &amp; Storage (`Z = 2`) |
| :--- | :--- | :--- | :--- |
| **TypeScript / JavaScript** | React, Next.js, Vue, HTML forms | Express, Fastify, Nest, Next API, tRPC | Prisma, Drizzle, TypeORM, SQL |
| **React Native / Expo** | `.native` / `.ios` / `.android` screens, `Pressable`, Navigation | `NativeModules.*`, `fetch` / REST calls | `ExpoSecureStore`, local bridges |
| **Flutter / Dart** | Widgets, `GoRouter` / `GoRoute`, Material buttons | `dio` / `http` service calls, Dart flows | Drift, Isar, Hive, `FlutterSecureStorage` |
| **Python** | Templates &amp; client bridges | FastAPI, Flask, Django routes &amp; auth | SQLAlchemy, Django ORM, SQL |
| **Java** | Web templates &amp; API callers | Spring MVC, JAX-RS, `@PreAuthorize`, `SecurityFilterChain` | JPA `@Entity`, `@Table`, `JpaRepository` |
| **Kotlin** | Jetpack Compose `@Composable` UI &amp; buttons | Ktor DSL (`routing`, `authenticate`), Spring, Retrofit | JetBrains Exposed `Table`, Room `@Dao`, JPA |
| **Go** | Client / static templates | Gin, Echo, Fiber, Chi, `http.HandleFunc`, middleware | GORM structs &amp; SQL queries |

---

<a id="quick-start"></a>

## Quick Start

**Requirements:** Node.js `>= 20`

### 1. Build the workspace locally

```bash
npm ci
npm run build
```

### 2. Start using Esc in any project

```bash
# 1. Create .esc/ memory folder and agent instructions
node packages/cli/dist/index.mjs init --yes

# 2. Scan your codebase and build the 3D map
node packages/cli/dist/index.mjs sync

# 3. Check what breaks before changing a symbol
node packages/cli/dist/index.mjs blast "PaymentCard"

# 4. Trace a button or screen all the way to the database
node packages/cli/dist/index.mjs trace "CheckoutButton"
```

### 3. Real-time watcher &amp; interactive shell

```bash
# Enable and reconcile live file watching
npm run watch:enable
npm run watch:reconcile

# Keep memory updated as you code (<50ms on save)
npm run watch

# Launch the interactive terminal shell (tab completion + typo help)
npm run shell
```

<details>
<summary><strong>Preview: What <code>esc blast</code> shows in your terminal</strong></summary>

```text
Esc Blast Radius — "PaymentCard"
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  Direct Callers (Z = 0 UI)
    • apps/web/checkout/Page.tsx:42        -> triggers POST /api/billing/checkout

  Downstream API & Guards (Z = 1)
    • routes/billing/checkout.ts:18        -> requires authenticated session

  Affected Data Models (Z = 2)
    • KeyBilling (tier, creditsRemaining)  -> writes monthly quota record
```

</details>

---

<a id="ai-mcp"></a>

## Connect Your AI Assistant (MCP)

Esc includes a built-in **Model Context Protocol (MCP)** server with **41 tools** and **4 prompts**, so your coding assistant always sees accurate structure instead of guessing.

<details>
<summary><strong>Setup: Cursor IDE (<code>.cursor/mcp.json</code>)</strong></summary>

Esc includes [.cursor/mcp.json](.cursor/mcp.json) out of the box:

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

</details>

<details>
<summary><strong>Setup: VS Code / Cline / Roo Code (<code>.vscode/mcp.json</code>)</strong></summary>

Esc includes [.vscode/mcp.json](.vscode/mcp.json) ready to activate:

```json
{
  "servers": {
    "esc": {
      "type": "stdio",
      "command": "node",
      "args": ["packages/cli/dist/index.mjs", "mcp"]
    }
  }
}
```

</details>

<details>
<summary><strong>Setup: Claude Desktop</strong></summary>

Add this entry to your `claude_desktop_config.json`:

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

</details>

### Key MCP Tools Your AI Uses Automatically

| Tool | Plain-English Purpose |
| :--- | :--- |
| `esc_context` | Gives the AI small, accurate context cards for the current task |
| `esc_blast` | Lists every screen, API route, and table affected by a symbol |
| `esc_trace_3d` | Traces a UI button down to the database schema |
| `esc_flow` | Builds a step-by-step decision flowchart for any function or endpoint |
| `esc_task_start` / `esc_task_done` | Coordinates multi-agent tasks and prevents file conflicts |

---

<a id="web-app"></a>

## Web App, Pricing &amp; Self-Hosting

Esc includes a local &amp; deployable 3-page dark-obsidian web application served by `esc serve`:

| Route | Purpose | Key Features |
| :--- | :--- | :--- |
| **`/`** | **Landing** | Clear overview, 3-plane explanation, core capabilities, and 3-step install |
| **`/payment`** | **Payment** | Live plans (`GET /api/billing/plans`), `INR (₹)` / `USD ($)` switch, Razorpay &amp; Stripe checkout, quota meter |
| **`/signin` · `/signup`** | **Account Auth** | Local account signup/login (`scrypt` + opaque `esc_sess_` tokens), brute-force lockout (`429`), RBAC isolation |

### Start the web server locally

```bash
npm run serve
# Open http://127.0.0.1:3100
```

### Commercial Plans

| Plan | INR | USD | Monthly Quota | Payment &amp; Access |
| :--- | :--- | :--- | :--- | :--- |
| **Free Community** | `₹0` | `$0` | `1,000 ops / mo` | Local indexing, 3D graph, CLI &amp; MCP |
| **Launch Special** | `₹49 / mo` | `$0.60 / mo` | `25,000 ops / mo` | Instant Razorpay UPI, QR, Cards &amp; NetBanking |
| **Pro Developer** | `₹2,499 / mo` | `$29 / mo` | `25,000 ops / mo` | Unlimited local projects &amp; priority support |
| **Team Collaboration** | `₹7,999 / mo` | `$99 / mo` | `100,000 ops / mo` | Multi-agent locks, 5 seats, webhooks |
| **Enterprise Scale** | `₹39,999 / mo` | `$499 / mo` | `1,000,000 ops / mo` | Compliance ledger export &amp; SLA |

### Self-Host with Docker

```bash
# 1. Copy the safe environment template and add your real keys in .env
cp .env.example .env

# 2. Build and run the non-root production container
docker build -t esc-app .
docker run -d --name esc -p 3100:3100 --env-file .env -v esc_data:/app/.esc esc-app
```

> **Note:** Check [OPERATIONS.md](OPERATIONS.md) and [PRODUCTION_RUNBOOK.md](PRODUCTION_RUNBOOK.md) for HTTPS reverse-proxy, webhook setup, backups, and security checklists before going live.

---

## 🧪 Verification Commands

```bash
npm run typecheck   # TypeScript checks across workspaces
npm run lint        # ESLint with zero warnings allowed
npm test            # Full Vitest suite
npm run test:e2e    # Playwright end-to-end check on Landing, Auth & Payment
```

---

<a id="documentation"></a>

## Documentation

- **[REALTIME_USER_GUIDE.md](REALTIME_USER_GUIDE.md)** — Day-to-day workflow for live watching and agent coordination
- **[OPERATIONS.md](OPERATIONS.md)** — Security boundaries, authentication, rate limiting, and release gates
- **[PRODUCTION_RUNBOOK.md](PRODUCTION_RUNBOOK.md)** — Production environment variables, backups, and recovery steps
- **[AGENTS.md](AGENTS.md)** &amp; **[CLAUDE.md](CLAUDE.md)** — Autonomous agent markers and workspace rules
- **[docs/](docs/)** — Complete engineering architecture specifications
- **[LICENSE](LICENSE)** — MIT License

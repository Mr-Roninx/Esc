<div align="center">
  <img src="Logo/Logo-03.svg" alt="Esc — Engineering Session Context" width="480" />

  <h2>⚡ Living, Deterministic Memory for Your Entire Codebase</h2>
  <p>
    <strong>Esc maps every UI screen, API guard, and database table into one local 3D spatial graph.</strong><br />
    Know exactly what breaks before saving a line — built for developers, multi-agent coding teams, and MCP assistants.
  </p>

  <p>
    <img src="https://img.shields.io/badge/Node.js-%3E%3D20-10B981?style=for-the-badge&logo=node.js&logoColor=white" alt="Node.js 20+" />
    <img src="https://img.shields.io/badge/Sync-On%20Save-06B6D4?style=for-the-badge&logo=lightning&logoColor=white" alt="Updates on save" />
    <img src="https://img.shields.io/badge/MCP-41%20Tools%20%7C%204%20Prompts-3B82F6?style=for-the-badge&logo=anthropic&logoColor=white" alt="41 MCP Tools" />
    <img src="https://img.shields.io/badge/CLI-46%20Commands%20%7C%205%20Gates-8B5CF6?style=for-the-badge&logo=gnubash&logoColor=white" alt="46 CLI Commands" />
  </p>
  <p>
    <img src="https://img.shields.io/badge/Privacy-100%25%20Local%20SQLite%20WAL-059669?style=flat-square&logo=sqlite&logoColor=white" alt="Local SQLite WAL" />
    <img src="https://img.shields.io/badge/Billing-Razorpay%20INR%20(%E2%82%B90%20%E2%80%A2%20%E2%82%B949%20%E2%80%A2%20%E2%82%B9149)-F59E0B?style=flat-square&logo=razorpay&logoColor=white" alt="Razorpay INR Billing" />
    <img src="https://img.shields.io/badge/Hosting-Docker%20Compose%20%2B%20Caddy%20TLS-0EA5E9?style=flat-square&logo=docker&logoColor=white" alt="Docker Compose and Caddy HTTPS" />
    <img src="https://img.shields.io/badge/CI-Vitest%20%2B%20Playwright%20E2E-EC4899?style=flat-square&logo=githubactions&logoColor=white" alt="CI Tested" />
    <img src="https://img.shields.io/badge/License-MIT-111114?style=flat-square" alt="MIT License" />
  </p>

  <p>
    <a href="#why-esc">✨ Why Esc</a> &nbsp;•&nbsp;
    <a href="#architecture">🧭 3-Plane Map</a> &nbsp;•&nbsp;
    <a href="#cli-gates">🛡️ 5-Layer Gates</a> &nbsp;•&nbsp;
    <a href="#languages">🌐 Languages</a> &nbsp;•&nbsp;
    <a href="#quick-start">🚀 Quick Start</a> &nbsp;•&nbsp;
    <a href="#ai-mcp">🤖 AI &amp; MCP</a> &nbsp;•&nbsp;
    <a href="#web-app">💳 Payment &amp; Auth</a> &nbsp;•&nbsp;
    <a href="#hosting">🐳 Hosting</a> &nbsp;•&nbsp;
    <a href="#documentation">📚 Docs</a>
  </p>
</div>

---

> [!NOTE]
> **Plain-English Summary:** Every app lives across three places — **UI Screens**, **Server Routes & Rules**, and **Database Tables**. When you change a field or button, Esc traces every cross-layer connection inside `.esc/database.sqlite` with **zero cloud source-code uploads** and **zero LLM token spend** to read structure.

---

<a id="why-esc"></a>

## ✨ Why Teams Use Esc

| 🎯 Everyday Engineering Pain | 😓 Without Esc | ⚡ With Esc |
| :--- | :--- | :--- |
| **Silent breaking changes** | Rename one DB column and break a checkout button days later | Run `esc blast "<symbol>"` to see every affected screen, route &amp; table upfront |
| **AI agents forget context** | Paste dozens of huge files into every new AI prompt | AI pulls exact, token-budgeted cards via MCP (`esc_context`, `esc_brief`) |
| **Parallel agents collide** | Two AI assistants overwrite the same file simultaneously | TTL file locks &amp; fenced task leases coordinate agents cleanly (`esc job`, `esc_acquire_lease`) |
| **Slow full-repo indexing** | Re-index entire repositories after small single-file saves | Re-reads only the files you changed (`esc watch`). Measured: about 3 seconds on 290 files, 8 seconds on 1,000 |
| **Access &amp; quota control** | Flat all-or-nothing scripts with no role or tier boundaries | **5-layer CLI gate engine** enforces RBAC roles, plan tiers &amp; weighted credit budgets |
| **Source-code privacy** | Upload proprietary repos to third-party hosted SaaS indexers | Runs **100% locally** on SQLite WAL + atomic revision ledger inside `.esc/` |

---

<a id="architecture"></a>

## 🧭 Three Spatial Planes &amp; Real-Time Sync

Esc assigns every symbol, route, permission check, and table across three deterministic layers (`Z = 0`, `Z = 1`, `Z = 2`) backed by content-addressed revisions.

```mermaid
flowchart TD
    subgraph Z0 ["Z = 0 · Presentation & Client Plane"]
        UI["React / Next.js / Vue / React Native / Flutter / Jetpack Compose"]
        Triggers["Buttons, Forms, Navigators & Hooks"]
    end

    subgraph Z1 ["Z = 1 · Domain, API & Security Plane"]
        Routes["REST / GraphQL / Express / FastAPI / Spring / Ktor / Gin"]
        Auth["RBAC Middleware, Auth Session & Validation Guards"]
        Flows["Extracted Decision Trees & Call Flowcharts"]
    end

    subgraph Z2 ["Z = 2 · Persistence & Local Memory Plane"]
        Models["Prisma / Drizzle / SQL / JPA / Exposed / Room / Drift / GORM"]
        SQLite["SQLite WAL Engine (.esc/database.sqlite)"]
        Ledger["Immutable Atomic Revisions (.esc/revisions/)"]
    end

    Triggers -->|"API Call / RPC"| Routes
    Routes -->|"Enforces"| Auth
    Auth -->|"Executes"| Flows
    Flows -->|"Reads / Mutates"| Models
    Models -->|"Indexed in"| SQLite
    SQLite -->|"Verified by"| Ledger

    style Z0 fill:#0f172a,stroke:#38bdf8,stroke-width:2px,color:#e0f2fe
    style Z1 fill:#1e1b4b,stroke:#a78bfa,stroke-width:2px,color:#ede9fe
    style Z2 fill:#064e3b,stroke:#34d399,stroke-width:2px,color:#d1fae5
```

### 🔄 Real-Time Incremental Sync &amp; Multi-Agent Coordination

```mermaid
sequenceDiagram
    autonumber
    actor Dev as 👨‍💻 Developer
    participant Watch as ⚡ Watcher
    participant Graph as 🧠 SQLite 3D Graph
    actor Cursor as 🤖 Agent A (Cursor)
    actor Claude as 🤖 Agent B (Claude)

    Dev->>Watch: Saves checkout.ts
    Watch->>Graph: Re-parses changed file & publishes atomic revision
    Cursor->>Graph: Calls esc_blast("PaymentCard")
    Graph-->>Cursor: Returns exact Z=0 UI, Z=1 Routes, Z=2 Tables
    Cursor->>Graph: Claims lease esc_acquire_lease(files, ttl)
    Claude->>Graph: Requests overlapping lease
    Graph-->>Claude: Fence blocked until Agent A completes task
```

---

<a id="cli-gates"></a>

## 🛡️ 5-Layer CLI Control &amp; Gate Architecture

When `requireApiKey` is active on a workspace, every CLI command passes through **five deterministic security and billing gates** in [`gates.ts`](packages/cli/src/interface/gates.ts) and [`dispatcher.ts`](packages/cli/src/interface/dispatcher.ts) before execution:

```mermaid
flowchart LR
    Cmd(["esc command [args]"]) --> G1{"1. Auth Gate: Valid API Key?"}
    G1 -- "Bootstrap / Billing Plans" --> Run["Execute Command"]
    G1 -- "Invalid / Missing" --> D1["DENY: Auth Required (Exit 1)"]
    G1 -- "Valid Key" --> G2{"2. RBAC Gate: reader / operator / admin"}
    G2 -- "Role Too Low" --> D2["DENY: Role Permission Gate"]
    G2 -- "Permitted" --> G3{"3. Tier Gate: Free / Standard / Pro"}
    G3 -- "Plan Too Low" --> D3["DENY: Plan Upgrade Required"]
    G3 -- "Entitled" --> G4{"4. Quota Gate: Active & Credits >= Cost"}
    G4 -- "Self-Service Billing / Gate" --> FreeRun["0-Credit Recovery Execution"]
    G4 -- "0 Ops / Past Due / Insufficient" --> D4["DENY: Quota / Delinquency Block"]
    G4 -- "Affordable" --> Deduct["Deduct Weighted Credits & Audit"] --> Run

    style D1 fill:#7f1d1d,stroke:#f87171,color:#fee2e2
    style D2 fill:#7f1d1d,stroke:#f87171,color:#fee2e2
    style D3 fill:#78350f,stroke:#fbbf24,color:#fef3c7
    style D4 fill:#7f1d1d,stroke:#f87171,color:#fee2e2
    style FreeRun fill:#065f46,stroke:#34d399,color:#ecfdf5
    style Run fill:#1e3a8a,stroke:#60a5fa,color:#eff6ff
```

> [!TIP]
> **Zero Recovery Lockouts:** Self-service billing (`billing plans`, `status`, `usage`, `history`, `subscribe`, `portal`, `topup`, `simulate`), `esc gate`, and `--dry-run` on `repair` and `migrate` cost **`0` credits** and remain accessible even at `0` credits or `PAST_DUE` status so users can always inspect usage or settle payment.

### 🔐 Gate Policy, Tiers &amp; Weighted Credit Costs

| Layer / Scope | Rule / Tier | Commands Covered | Credit Weight |
| :--- | :--- | :--- | :---: |
| **Bootstrap &amp; Inspection** | Unmetered / Open | `init`, `api` (creating or revoking keys follows the `key` roles once a usable key exists), `interactive`, `shell`, `tui`, `gate`, `billing plans` | `0` |
| **Self-Service Billing** | Authenticated Recovery | `billing status`, `usage`, `history`, `subscribe`, `portal`, `topup`, `simulate` | `0` |
| **Admin-Only Controls** | Role: `admin` | `auth reset-password`, `key revoke`, `key generate --role admin`, `config set requireApiKey`, `migrate --force` | `0`–`5` |
| **Read &amp; Analysis (`Free ₹0`)** | Role: `reader`+ · Tier: `free` | `status`, `doctor`, `verify`, `blast`, `impact`, `trace`, `view`, `diff`, `rules`, `query`, `file`, `usecase`, `context`, `brief`, `history`, `tests`, `quality --quick` | `1` |
| **Workspace Writes (`Free ₹0`)** | Role: `operator`+ · Tier: `free` | `sync`, `scan`, `update`, `task`, `handoff`, `decide`, `record`, `job`, `locks`, `hooks`, `backup`, `mcp` | `2` |
| **Real-Time &amp; Flows (`Standard ₹49`)** | Tier: `standard`+ | `watch` (`2` ops), `flow` (`1` op) | `1`–`2` |
| **Heavy Ops &amp; Pro (`Pro ₹149`)** | Tier: `pro` | `export` (`5` ops), `drift` (`2` ops), `incident` (`2` ops), full `quality` (`5` ops), `rebuild` (`5` ops), `repair` (`5` ops), `scan --full` (`5` ops), `tests --run` (`5` ops) | `2`–`5` |

```bash
# Dry-run every gate before running an operation (costs 0 credits)
node packages/cli/dist/index.mjs gate check rebuild --json

# Inspect full command RBAC / tier / cost policy table
node packages/cli/dist/index.mjs gate policies

# Review ALLOW / DENY decisions logged in .esc/cli-gate-audit.jsonl
node packages/cli/dist/index.mjs gate audit --limit 20
```

---

<a id="languages"></a>

## 🌐 Polyglot Language &amp; Framework Adapters

Esc parses polyglot codebases deterministically with **zero external language SDKs or compilers required**:

| Ecosystem | 🎨 UI (`Z = 0`) | ⚙️ API &amp; Logic (`Z = 1`) | 🗄️ Data &amp; Storage (`Z = 2`) |
| :--- | :--- | :--- | :--- |
| **TypeScript / JavaScript** | React, Next.js, Vue, HTML forms | Express, Fastify, NestJS, Next API, tRPC | Prisma, Drizzle, TypeORM, raw SQL |
| **React Native / Expo** | `.native`/`.ios`/`.android` screens, `Pressable`, Navigation | `NativeModules.*`, `fetch` / REST clients | `ExpoSecureStore`, local bridges |
| **Flutter / Dart** | Widgets, `GoRouter` / `GoRoute`, Material actions | `dio` / `http` service clients, async flows | Drift, Isar, Hive, `FlutterSecureStorage` |
| **Python** | Templates &amp; client bridges | FastAPI, Flask, Django routes &amp; auth decorators | SQLAlchemy, Django ORM, SQL |
| **Java** | Web views &amp; HTTP clients | Spring MVC, JAX-RS, `@PreAuthorize`, `SecurityFilterChain` | JPA `@Entity`, `@Table`, `JpaRepository` |
| **Kotlin** | Jetpack Compose `@Composable` UI &amp; triggers | Ktor DSL (`routing`, `authenticate`), Spring, Retrofit | JetBrains Exposed `Table`, Room `@Dao`, JPA |
| **Go** | Client / static templates | Gin, Echo, Fiber, Chi, `http.HandleFunc`, middleware | GORM models &amp; SQL queries |

---

<a id="quick-start"></a>

## 🚀 Quick Start

**Requirements:** Node.js `&gt;= 20`

```bash
# 1. Install dependencies & build all packages (@esc/dictionary, @esc/ui, esc-engine)
npm ci
npm run build

# 2. Initialize .esc/ local memory, SQLite DB, and AI agent instructions
node packages/cli/dist/index.mjs init --yes

# 3. Index your codebase across Z=0, Z=1, Z=2
node packages/cli/dist/index.mjs sync

# 4. Run cross-plane blast radius & tracing
node packages/cli/dist/index.mjs blast "PaymentCard"
node packages/cli/dist/index.mjs trace "CheckoutButton"

# 5. Start the live watcher or interactive shell
npm run watch:enable
npm run watch:reconcile
npm run watch
npm run shell
```

<details>
<summary><strong>🖥️ Terminal Output Preview: <code>esc blast "PaymentCard"</code> &amp; Gate JSON Mode</strong></summary>

```text
Esc Blast Radius — "PaymentCard"
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  Direct Callers (Z = 0 Presentation)
    • packages/ui/src/PaymentPage.tsx     -> triggers POST /api/billing/checkout

  Downstream API & Auth Guards (Z = 1)
    • packages/cli/src/commands/serve.ts  -> verifies session + account billingKeyId

  Affected Data & Quota Records (Z = 2)
    • keys.json / billing-audit.jsonl     -> tracks creditsRemaining & paymentProvider
```

Machine-readable `--json` error envelope when a gate blocks an agent:
```json
{
  "ok": false,
  "gate": "tier",
  "command": "flow",
  "reason": "Command 'flow' requires the Standard plan (₹49/mo); active key is on 'free'.",
  "requiredRole": "reader",
  "requiredTier": "standard",
  "creditsRequired": 1,
  "creditsRemaining": 1000,
  "remediation": "Upgrade via 'esc billing subscribe standard'."
}
```

</details>

---

<a id="ai-mcp"></a>

## 🤖 AI &amp; MCP Integration (`41 Tools · 4 Prompts · 4 Resources`)

Esc ships a built-in **Model Context Protocol (MCP)** server over both **stdio** (`esc mcp`) and **Streamable HTTP** (`/api/mcp` / `/mcp`) so Cursor, Claude Code, VS Code, and Antigravity get verified symbol context instead of hallucinating.

<details>
<summary><strong>🔌 Cursor IDE Setup (<code>.cursor/mcp.json</code>)</strong></summary>

Ready-to-use config included at [.cursor/mcp.json](.cursor/mcp.json):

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
<summary><strong>🔌 VS Code / Cline / Roo Code Setup (<code>.vscode/mcp.json</code>)</strong></summary>

Included at [.vscode/mcp.json](.vscode/mcp.json):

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
<summary><strong>🔌 Claude Desktop / Claude Code Setup</strong></summary>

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

### 🧰 Core MCP Tool Categories

| Category | Key MCP Tools | Purpose |
| :--- | :--- | :--- |
| **Context &amp; Search** | `esc_context`, `esc_brief`, `esc_lookup`, `esc_query`, `esc_file` | Token-budgeted, secret-redacted task context &amp; FTS5 search |
| **3D Trace &amp; Impact** | `esc_trace_3d`, `esc_trace`, `esc_blast`, `esc_impact`, `esc_flow`, `esc_graph_3d`, `esc_view` | Cross-plane screen-to-table tracing, blast radius &amp; control-flow graphs |
| **Multi-Agent Safety** | `esc_task_start`, `esc_task_note`, `esc_task_done`, `esc_acquire_lease`, `esc_release_lease`, `esc_job_create`, `esc_job_claim`, `esc_handoff` | File-lock leases, task lifecycles, DAG job coordination &amp; handoffs. Pass `agentId` when several agents share a project |
| **Quality &amp; Drift** | `esc_preflight`, `esc_test_impact`, `esc_rules_check`, `esc_drift_check`, `esc_repair`, `esc_diff`, `esc_history` | Pre-edit safety verification, test impact &amp; ledger history |

---

<a id="web-app"></a>

## 💳 Commercial Web App, Razorpay Dashboard &amp; Password Reset

Esc serves a hardened **dark-obsidian web application** via `esc serve` (`http://127.0.0.1:3100`):

| Route | View | Capabilities |
| :--- | :--- | :--- |
| **`/`** | **Landing Page** | 3-plane visual overview, capabilities, 3-step install, and terms/privacy dialog |
| **`/payment`** | **Plans &amp; Payment** | Live INR plans (`Free`, `Standard`, `Pro`) and Razorpay checkout |
| **`/usage`** | **Usage &amp; Account** | Actions left this month, recent activity, CLI/MCP key generator, and password change |
| **`/signin` · `/signup`** | **Account Authentication** | `scrypt` password hashing, opaque `esc_sess_` tokens, brute-force lockout (`429 Retry-After: 900`), and scoped account isolation |
| **`/forgot-password` · `/reset-password`** | **Self-Service Recovery** | Non-enumerating reset requests, SHA-256 hashed 15-minute single-use `esc_rst_` tokens, HTTPS webhook delivery, and automatic revocation of prior sessions |

#### Plans in the command line

Release builds check plans with the website set in `ESC_ACCOUNT_URL` at build time. Without it, plans are not checked.

- **No account:** free commands and 1,000 actions a month, counted on your computer.
- **With an account:** create a key on `/usage`, then run `esc api set <key>` once. It works in every project on that computer. `esc api get` shows your plan and `esc api disconnect` removes the key.
- **What is sent:** your key, command names, how often each ran and a one-time ID. Never code, file names or project names.
- **Offline:** your last known plan works for 7 days, then Free limits apply until you are online.
- **Projects with their own key** (`esc api generate`) keep their own limits.

### 💰 Razorpay-Only INR Plans

| Plan | Monthly Price | Monthly Quota | What You Unlock |
| :--- | :--- | :--- | :--- |
| **Free** | **`₹0`** | `1,000 ops / mo` | Local indexing, 3D spatial graph, `sync`, `blast`, `trace`, CLI &amp; stdio MCP |
| **Standard** (`POPULAR`) | **`₹49 / mo`** | `25,000 ops / mo` | Everything in Free + live watcher (`esc watch`), control-flow trees (`esc flow`), Razorpay UPI / QR / Cards / NetBanking |
| **Pro** (`PRO`) | **`₹149 / mo`** | `100,000 ops / mo` | Everything in Standard + `export`, `drift` &amp; `incident` tracking, and the full `quality` scorecard |

### 🔑 Password Reset Delivery Options

- **Automated Email (Web):** Set `ESC_AUTH_RESET_WEBHOOK_URL` to an HTTPS address that sends the email, such as `api/reset-email.ts` (Gmail, runs on Vercel). `ESC_AUTH_RESET_WEBHOOK_SECRET` signs the requests. Raw tokens are **never** leaked over HTTP responses.
- **Offline / Self-Hosted CLI Recovery (Admin):**
  ```bash
  # Generate a 15-minute one-time reset link & token
  node packages/cli/dist/index.mjs auth reset-password user@example.com

  # Or rotate a user password directly and revoke all prior sessions
  node packages/cli/dist/index.mjs auth reset-password user@example.com --set-password "new-strong-password"
  ```

---

<a id="hosting"></a>

## 🐳 Production Hosting (`Docker Compose` + `Caddyfile` HTTPS)

Esc bundles a non-root Alpine multi-stage [Dockerfile](Dockerfile), [docker-compose.yml](docker-compose.yml), and automatic HTTPS [Caddyfile](Caddyfile):

```mermaid
flowchart LR
    User(["Browser / Razorpay Webhook"]) -->|"HTTPS :443 (Auto Let's Encrypt)"| Caddy["Caddy Reverse Proxy (Caddyfile)"]
    Caddy -->|"Internal HTTP :3100"| Esc["Esc Server Container (Non-Root Node 22)"]
    Esc --> Vol[("esc_data:/app/.esc (SQLite WAL, Users, Keys, Audits)")]

    style User fill:#0f172a,stroke:#38bdf8,color:#e0f2fe
    style Caddy fill:#064e3b,stroke:#34d399,color:#ecfdf5
    style Esc fill:#1e1b4b,stroke:#a78bfa,color:#ede9fe
    style Vol fill:#78350f,stroke:#fbbf24,color:#fef3c7
```

```bash
# 1. Copy environment template and populate live Razorpay, domain & admin secrets in .env
cp .env.example .env

# 2. Build and launch Esc + automatic HTTPS Caddy reverse proxy
docker compose up -d --build
```

> [!IMPORTANT]
> **Production Webhook Setup:** Register `https://<your-domain>/api/billing/webhook` in your Razorpay Dashboard with `RAZORPAY_WEBHOOK_SECRET` enabled for `payment.captured`, `order.paid`, and `payment.failed`. Set `ESC_REQUIRE_LIVE_BILLING=true` so unconfigured hosts fail closed with HTTP `503`.

---

## 🧪 CI &amp; Verification Suites

GitHub Actions workflows in [ci.yml](.github/workflows/ci.yml) and [esc-pr-check.yml](.github/workflows/esc-pr-check.yml) enforce types, linting (`--max-warnings=0`), full workspace builds, `Vitest` security/billing/gate tests, `Playwright` E2E browser checks, package dry-runs, and dependency audits across Linux &amp; Windows:

```bash
npm run typecheck   # Strict TypeScript checks across all workspaces
npm run lint        # ESLint with zero warnings permitted
npm run build       # Builds @esc/dictionary, @esc/ui & esc-engine
npm test            # Full Vitest suite (CLI gates, RBAC, Razorpay, Auth, Graph)
npm run test:e2e    # Playwright end-to-end check on Landing, Auth, Forgot Password & Payment
npm run doctor      # Verifies SQLite WAL integrity, schema v4, ledger & graph evidence
```

---

<a id="documentation"></a>

## 📚 Documentation Index

| Document | Focus |
| :--- | :--- |
| **[REALTIME_USER_GUIDE.md](REALTIME_USER_GUIDE.md)** | Live watcher workflow, `blast`/`trace`, and agent coordination |
| **[PRODUCTION_RUNBOOK.md](PRODUCTION_RUNBOOK.md)** | `.env` configuration, Docker Compose + Caddy hosting, backups, and Razorpay webhooks |
| **[OPERATIONS.md](OPERATIONS.md)** | Security boundaries, RBAC roles, OIDC JWT verification, rate limiting, and release checklist |
| **[AGENTS.md](AGENTS.md)** &amp; **[CLAUDE.md](CLAUDE.md)** | Autonomous AI marker conventions and workspace integration rules |
| **[docs/](docs/)** | Detailed internal engineering &amp; architecture specifications |
| **[LICENSE](LICENSE)** | MIT License |

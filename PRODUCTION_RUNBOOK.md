# Esc v1.3.0 Production Runbook & Deployment Guide

## 1. System Overview
**Esc** is a developer tool and deterministic knowledge management engine that maintains a living 3D project memory for AI coding agents (Claude Code, Gemini CLI, Cursor, MCP clients). It synchronizes incremental file changes, computes cross-plane semantic blast radiuses, extracts decision flowcharts, coordinates multi-agent jobs with fencing tokens, and provides strict API key authentication with Razorpay/Stripe billing gateways.

---

## 2. System Requirements & Prerequisites
- **Runtime**: Node.js `>= 20.0.0`
- **Operating Systems**: Linux (x86_64, arm64), macOS (Intel, Apple Silicon), Windows 10/11 / Windows Server
- **Database**: SQLite 3 with WAL (Write-Ahead Logging) mode (embedded via `better-sqlite3`, no external server required)
- **Memory**: Minimum 512 MB RAM (1 GB recommended for mega-graphs >10,000 nodes)

---

## 3. Installation & Distribution

### Global CLI Installation
```bash
npm install -g https://esc-engine.vercel.app/esc.tgz
```
The website build makes this file (`npm run build:site`). Never use `npm install -g esc-cli`: that package belongs to someone else.

### Local Project Initialization
Within any codebase:
```bash
# Initialize Esc in current directory (creates .esc/, AGENTS.md, CLAUDE.md)
esc init --yes

# Perform initial codebase scan and build 3D graph
esc sync
```

---

## 4. Production Environment Configuration

Create a `.env` file or export the following environment variables in production:

```bash
# -------------------------------------------------------------
# Esc Daemon, Domain & Hosting Settings
# -------------------------------------------------------------
PORT=3100
HOST=127.0.0.1
ESC_DOMAIN=app.example.com
ESC_PUBLIC_ORIGIN=https://app.example.com
ESC_PROJECT_ID=prod-main-cluster
ESC_REQUIRE_LIVE_BILLING=true
ESC_TRUST_PROXY=1        # reverse proxies in front of Esc (1 = bundled Caddy)
ESC_ALLOW_SIGNUP=true    # false closes new account sign-ups

# -------------------------------------------------------------
# Razorpay Production Payment Gateway (INR Only: Standard ₹49, Pro ₹149)
# -------------------------------------------------------------
RAZORPAY_KEY_ID=rzp_live_xxxxxxxxxxxxxx
RAZORPAY_KEY_SECRET=yyyyyyyyyyyyyyyyyyyyyyyy
RAZORPAY_WEBHOOK_SECRET=whsec_zzzzzzzzzzzzzzzzzzzzzzzz

# -------------------------------------------------------------
# Optional Password Reset Mailer (or use CLI: esc auth reset-password)
# -------------------------------------------------------------
ESC_AUTH_RESET_WEBHOOK_URL=https://esc-engine.vercel.app/api/reset-email
ESC_AUTH_RESET_WEBHOOK_SECRET=<random secret, the same value in Vercel>

# -------------------------------------------------------------
# Strict API Key Security
# -------------------------------------------------------------
ESC_API_KEY=esc_live_...
```

### Production Hosting (`docker-compose.yml` + `Caddyfile`)
```bash
cp .env.example .env
# Populate ESC_DOMAIN, ESC_PUBLIC_ORIGIN, ESC_API_KEY, and RAZORPAY_* in .env
docker compose up -d --build
```

### Account Recovery & Password Reset
- Web users can request a 15-minute reset link on `/forgot-password` (sent through `ESC_AUTH_RESET_WEBHOOK_URL`) and complete recovery at `/reset-password?token=...`.
- On the live site, `api/reset-email.ts` runs on Vercel and sends the email through Gmail, because Render's free servers can't reach email ports. It needs `GMAIL_USER`, `GMAIL_APP_PASSWORD` and `ESC_AUTH_RESET_WEBHOOK_SECRET` in Vercel. To turn reset emails off, empty `ESC_AUTH_RESET_WEBHOOK_URL` on Render.
- Self-hosted operators without an email provider can issue a one-time reset token or set a new password directly via CLI:
```bash
esc auth reset-password user@example.com
esc auth reset-password user@example.com --set-password "new-strong-password"
esc auth delete-account user@example.com --yes
```
- With `ESC_ACCOUNT_STORE=postgres` and `DATABASE_URL` set, these commands change the live accounts. Check that the request came from the account's own email address first. Then, from the project folder, with your live settings in `.env`:
```bash
ESC_ACCOUNT_STORE=postgres node --env-file=.env packages/cli/dist/index.mjs auth reset-password user@example.com --url https://<your-site>
```

---

## 5. Pricing & Subscription Plans

Esc keeps billing simple with **3 Razorpay INR plans**:

| Plan | INR | Monthly Quota | Key Features |
| :--- | :--- | :--- | :--- |
| **Free** | **₹0** | 1,000 ops | Local indexing, 3D graph, AST parsing, community MCP gateway |
| **Standard** | **₹49 / mo** | **25,000 ops** | Live watcher, decision flowcharts, Razorpay UPI, QR, Cards & NetBanking |
| **Pro** | **₹149 / mo** | **100,000 ops** | Map export, drift and incident tracking |

### Managing Subscriptions via CLI:
```bash
# Inspect all pricing plans
esc billing plans

# Subscribe to Standard (₹49/mo) or Pro (₹149/mo)
esc billing subscribe standard

# Check active key status & credit quota
esc billing status
```

---

## 6. Service Management & Daemons

### 1. 3D Web Dashboard & REST/WebSocket Daemon
```bash
# Start background daemon on port 3100
esc serve --daemon --port 3100

# Access live dashboard
open http://localhost:3100

# Stop running daemon
esc serve --stop
```

### 2. Hybrid Real-Time Incremental Watcher
```bash
# Enable watcher service
esc watch enable --scope .

# Reconcile source fingerprints and verify revision
esc watch reconcile --scope .

# Start live incremental file watcher
esc watch
```

### 3. Model Context Protocol (MCP) Server for AI Assistants
```bash
# Start MCP server over stdio for Claude Code, Cursor, or Gemini CLI
esc mcp
```

Add to your AI assistant configuration:
```json
{
  "mcpServers": {
    "esc": {
      "command": "esc",
      "args": ["mcp"],
      "env": {
        "ESC_API_KEY": "esc_live_..."
      }
    }
  }
}
```

---

## 7. Health Checks, Diagnostics & Quality Certification

Run regular diagnostics in CI/CD and production:

```bash
# Run comprehensive system doctor checks
esc doctor

# Execute certified production quality scorecard audit
esc quality
```

Target benchmarks:
- **Hot-Sync Latency**: $\le 50\text{ ms}$ (measured: $2.3\text{ ms}$)
- **3D Blast Radius Traversal**: $\le 15\text{ ms}$ (measured: $3.1\text{ ms}$)
- **FTS Search Latency**: $\le 10\text{ ms}$ (measured: $0.2\text{ ms}$)
- **Token Compaction Ratio**: $\ge 80\%$ (measured: $95.4\%$)
- **Quality Score**: **100% Grade A+ Certified**

---

## 8. Backup & Disaster Recovery Runbook

### Automatic SQLite WAL Checkpoints & Backup
- Esc automatically checkpoints WAL pages and creates atomic backups at `.esc/database.sqlite.bak` the next time the database is opened after a change.
- To take a manual snapshot:
  ```bash
  esc backup
  ```

### Recovery from Corrupted Database
If a hardware failure or power outage corrupts the primary SQLite database:
1. Stop running daemons: `esc serve --stop`.
2. Remove any uncheckpointed WAL files: `rm -f .esc/database.sqlite-wal .esc/database.sqlite-shm`.
3. Restore from verified backup: `cp .esc/database.sqlite.bak .esc/database.sqlite`.
4. Replay transactions from the immutable ledger: `esc rebuild`.
5. Run health check: `esc doctor`.

---

## 9. Webhook Integration Guide (Razorpay)

Configure your **Razorpay Dashboard** webhook endpoint:
- **Webhook URL**: `https://your-domain.com/api/billing/webhook`
- **Secret**: Must match `RAZORPAY_WEBHOOK_SECRET`
- **Active Events**:
  - `payment.captured`
  - `order.paid`
  - `payment.failed`
  - `refund.processed` (a full refund ends the paid month)

Esc automatically enforces:
- **Timing-Safe HMAC-SHA256 Webhook Verification** (`x-razorpay-signature` verified against raw request bytes)
- **Idempotency Deduplication** (duplicate webhooks are acknowledged with status 200 without double crediting)
- **Append-only Audit Logging** to `.esc/billing-audit.jsonl`

## Turning on plan checks for the command line

1. Host the server with permanent storage for `.esc`, or keep accounts in Postgres (see `OPERATIONS.md`). Losing them disconnects every customer.
2. Check that `https://<your-site>/api/account/plan` answers 401 without a key and does not redirect.
3. Build the website and the program with `ESC_ACCOUNT_URL=https://<your-site> npm run build:site`. Customers install it from `https://<your-site>/esc.tgz`. On Vercel, `vercel.json` does this.
4. Rollback: deploy the previous website version. Customers who already installed keep their version.

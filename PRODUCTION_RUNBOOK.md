# Esc v1.3.0 Production Runbook & Deployment Guide

## 1. System Overview
**Esc** is a developer tool and deterministic knowledge management engine that maintains a living 3D project memory for AI coding agents (Claude Code, Gemini CLI, Cursor, MCP clients). It synchronizes incremental file changes in sub-50ms, computes cross-plane semantic blast radiuses, extracts decision flowcharts, coordinates multi-agent jobs with fencing tokens, and provides strict API key authentication with Razorpay/Stripe billing gateways.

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
npm install -g esc-cli
```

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
# Esc Daemon & Server Settings
# -------------------------------------------------------------
PORT=3100
HOST=127.0.0.1
ESC_PROJECT_ID=prod-main-cluster

# -------------------------------------------------------------
# Razorpay Production Payment Gateway (Launch Special Rs. 49)
# -------------------------------------------------------------
RAZORPAY_KEY_ID=rzp_live_xxxxxxxxxxxxxx
RAZORPAY_KEY_SECRET=yyyyyyyyyyyyyyyyyyyyyyyy
RAZORPAY_WEBHOOK_SECRET=whsec_zzzzzzzzzzzzzzzzzzzzzzzz

# -------------------------------------------------------------
# Stripe Fallback / Global Gateway (Optional)
# -------------------------------------------------------------
STRIPE_SECRET_KEY=sk_live_...
STRIPE_WEBHOOK_SECRET=whsec_...

# -------------------------------------------------------------
# Strict API Key Security
# -------------------------------------------------------------
ESC_API_KEY=esc_live_...
```

---

## 5. Pricing & Subscription Plans

Esc includes an **Initial Launch Special** configured for early adopters:

| Plan | Price | Monthly Quota | Key Features |
| :--- | :--- | :--- | :--- |
| **Free Community** | **FREE** | 1,000 ops | Single repo, 3D spatial graph, AST parsing, community MCP gateway |
| **Launch Special** | **₹49 / mo** (Rs. 49) | **25,000 ops** | Launch offer: Real-time watcher (<50ms), 3D blast radius, decision flowcharts, Razorpay UPI/QR/Cards |
| **Pro Developer** | **$29 / mo** | 25,000 ops | Global Pro tier features |
| **Team Collaboration**| **$99 / mo** | 100,000 ops | Multi-agent coordination, file locks, live Web UI multi-user sync |
| **Enterprise Scale** | **$499 / mo** | 1,000,000+ ops| Unlimited quota, custom LLM models, audit export, dedicated SLA |

### Activating the Launch Special via CLI:
```bash
# Inspect all pricing plans
esc billing plans

# Subscribe to the ₹49 Launch Offer (generates Razorpay payment link)
esc billing subscribe launch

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

# Start live incremental file watcher (<50ms hot-sync)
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
- Esc automatically checkpoints WAL pages and creates atomic backups at `.esc/database.sqlite.bak`.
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

Configure your Razorpay Dashboard webhook endpoint:
- **Webhook URL**: `https://your-domain.com/api/billing/webhook`
- **Secret**: Must match `RAZORPAY_WEBHOOK_SECRET`
- **Active Events**:
  - `payment.captured`
  - `order.paid`
  - `payment.failed`

Esc automatically enforces:
- **HMAC-SHA256 Timing-Safe Signature Verification**
- **Idempotency Deduplication** (duplicate webhooks are acknowledged with status 200 without double crediting)
- **Append-only Audit Logging** to `.esc/billing-audit.jsonl`

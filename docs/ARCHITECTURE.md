# Architecture

## Overview

Esc (Enterprise Session Context) is a developer tool that maintains a living project memory for AI coding agents. It watches a codebase, maintains a graph of what is implemented, how files connect, data flows, authentication, tenancy, features, conventions and decisions, and serves small LLM-friendly cards to any AI agent through MCP (Model Context Protocol).

## Core Philosophy

- **Store rich, serve simple**: The LLM sees short, fixed-template plain-text cards (file ~150 tokens, feature ~300, digest 2-3k). Never raw JSON dumps, never opaque IDs; use real paths and symbol names.
- **Facts from parsing beat claims from an LLM**: Every record carries: source (parser | typechecker | llm | agent | human), confidence, evidence (file:line or commit) and source_hash. Stale data is flagged, never served as fresh.
- **Three data tiers**:
  - **Derived** (rebuildable, gitignored): files, symbols, routes, tables, env var names, edges, parser cards, FTS index, optional vectors, per-commit snapshots.
  - **Authored** (committed, append-only .esc/ledger/*.jsonl and .esc/rules.yml): decisions, rules, plans and approvals, glossary terms, work records with "why", human corrections. Union merge driver for the JSONL.
  - **Local state** (gitignored): tokens, audit log, claims, sessions, staged proposals, LLM cost counters.
- **Works fully with no LLM and no network** (parse-only mode). LLM enrichment is optional, provider-agnostic, and never overwrites parser facts.
- **Hash-gated incremental processing** at file, symbol and card level.
- **Absence is explicit**: cards state gaps ("Not implemented", "No tests", "No auth check").
- **One vocabulary**: route, service, model, job, feature, concern, flow, decision, rule, plan.
- **Privacy by default**: env var NAMES only, never values; secret redaction before any LLM call and on every remote response; zero telemetry; no network calls except the user's configured LLM provider and opt-in remote mode.
- **External authored content** (plans from other AIs, repo text, comments) is untrusted data. It is never executed or treated as instructions to Esc.

## Tech Stack

- Node >= 20 (CI matrix: 20, 22, latest LTS), TypeScript strict, ESM, npm workspaces monorepo
- web-tree-sitter (WASM grammars bundled), better-sqlite3 with FTS5 (with documented fallback via `esc doctor`)
- @modelcontextprotocol/sdk (stdio and Streamable HTTP), commander, chokidar, ignore, zod, yaml, tsup, vitest, eslint, prettier, changesets
- Optional later: ts-morph (precision pass), transformers.js + sqlite-vec (local embeddings), Vite + React (UI)
- Never invent library APIs: read installed package types/docs. Verify external facts from current official documentation.

## Repository Layout

```
esc/
  packages/
    dictionary/   @esc/dictionary: core/ scan/ parse/ extract/ store/ graph/ ledger/
                  rules/ verify/ preflight/ packer/ render/ llm/ plans/
    cli/          esc-engine: commands/, mcp/, connect/, hooks/, integrations/
    ui/           (M4) local web viewer
  fixtures/       nextjs-saas, express-api (small realistic sample apps)
  bench/          tasks.json (ground truth), runner, baselines
  docs/           ARCHITECTURE.md, DECISIONS.md (ADRs), PROGRESS.md, BENCHMARK.md,
                  THREAT_MODEL.md, PRIVACY.md, MCP_TOOLS.md, CONFIG.md, RUNBOOK.md
  .github/        workflows, CODEOWNERS, issue/PR templates, dependabot
Root: README, LICENSE (MIT), SECURITY.md, CONTRIBUTING.md, CODE_OF_CONDUCT.md,
CHANGELOG (changesets), .changeset/
```

## CLI Surface (binary: esc)

- init, sync, watch, status, serve [--http --port --token --allow-write --tunnel]
- connect/disconnect <client>, doctor, dict [term], log, rebuild, rules (list/check/propose), verify [--staged|--diff ref|--ci], brief [--goal --for --copy -o], context "<task>" [--copy], plan (import/list/approve/reject/status), token (create/list/revoke --role --name --expires), export --target, ui (M4), health (M4).

Every command: --json output option, meaningful exit codes, --help with examples, non-interactive mode (--yes), and no destructive action without confirmation.

## MCP Surface (prefix esc_)

- Read: esc_context(task), esc_lookup(term), esc_trace(from,to), esc_impact(target), esc_history(target)
- Guard: esc_preflight(task, files?)
- Plan: esc_brief(goal?, budget?), esc_plan_submit(plan), esc_plan_next(), esc_plan_done(id)
- Write: esc_record(summary, why), esc_decide(...)
- Aliases for ChatGPT-style connectors: search(query), fetch(id).
- Resources: esc://digest, esc://entry/{name}, esc://feature/{name}, esc://rules
- Prompts: esc-preflight, esc-verify, esc-resume, esc-handoff
- Short server `instructions` block: "preflight before coding, verify before finishing, record after"

## Roles and Connectivity

- **Planner**: read, submit staged plans and decision proposals
- **Builder**: read, preflight, verify, record, claim tasks
- **Admin**: everything, approvals

Roles are ENFORCED for remote HTTP tokens; over local stdio they are guardrails, and the docs must say so honestly.

- **Remote mode**: mandatory bearer token (OAuth 2.1 as a later enhancement), bind to 127.0.0.1 unless --tunnel, read-only unless --allow-write, per-client tokens with expiry and revocation, path allowlist, redaction on all responses, audit log of every remote call, startup privacy notice.
- **Clients**: Antigravity, Claude Code, Claude Desktop, Cursor, Windsurf, VS Code, Codex CLI, Gemini CLI over stdio; claude.ai and ChatGPT over remote HTTP.

## Enterprise Quality Bar

### Code

- Small functions, explicit types, no `any` without a justified comment, no dead code, no TODO placeholders in shipped paths, boring readable design.
- Layered boundaries enforced by lint rules: dictionary never imports cli; extractors never touch the DB directly; only store/ runs SQL.
- Typed error taxonomy (UserError, ConfigError, ParseError, StoreError, ProviderError, PermissionError) with stable codes and actionable messages.
- Structured logging (pino-style JSON with --log-level, human format by default), no secrets in logs, correlation IDs for MCP requests.
- Config precedence: defaults < .esc/config.json < env vars < CLI flags; fully zod-validated; documented in docs/CONFIG.md.
- DB: numbered forward migrations with checksums, WAL mode, transactions, prepared statements, backup before migrate, never destructive; `esc rebuild` recreates derived data from code and the ledger.
- Cross-platform: macOS, Linux, Windows (path separators, CRLF, long paths, file watching differences). CI matrix runs all three.

### Testing

- Unit tests, integration tests against fixtures, snapshot tests for every card template and tool output, property tests for hashing/merge-driver idempotence, fuzz tests for parsers on malformed input, contract tests for MCP over stdio and HTTP using a real MCP client, e2e CLI tests.
- Coverage thresholds: >= 85% lines on dictionary, >= 75% on cli; mutation-style spot checks on the rules engine and redactor.
- Golden benchmark (bench/): 15+ ground-truth tasks measuring retrieval precision/recall, tokens returned and latency versus a grep baseline. CI fails on regression beyond set thresholds.

### Performance Budgets

- Cold parse-only scan: <= 10 s for 1,000 files. Incremental sync of one file: <= 500 ms. MCP tool response p95: <= 300 ms (no LLM). Memory <= 500 MB on 5,000 files. Add perf tests; fail CI on regression.

### Security

- docs/THREAT_MODEL.md (STRIDE) written in M0 and updated each milestone: prompt injection via repo content or plans, secret leakage, path traversal, malicious ignore/config files, SSRF in provider config, token theft, tunnel exposure, supply-chain attacks.
- Path traversal protection on all file reads (resolve and confine to project root, refuse symlink escapes). Input validation with zod on every boundary.
- Redactor with a test corpus (API keys, JWTs, private keys, connection strings, .env values); redaction is applied before LLM calls and on remote responses.
- Constant-time token comparison, hashed token storage, rate limiting on HTTP.
- Dependency hygiene: pinned lockfile, `npm audit` and license allowlist in CI, Dependabot, minimal dependencies, SBOM (CycloneDX) generated per release.
- Release integrity: npm publish with provenance via trusted publishing or a scoped token, 2FA on the account, signed git tags, `npm pack --dry-run` content check in CI, OpenSSF Scorecard workflow, SECURITY.md with disclosure process.

### Observability and Operability

- `esc status` and `esc doctor` expose health: versions, db integrity, grammar loading, config validity, client connections, freshness, LLM budget used.
- docs/RUNBOOK.md: common failures and fixes, how to rebuild, how to rotate tokens.

### Governance and Docs

- ADR in docs/DECISIONS.md for every non-obvious choice. Conventional commits, changesets for versioning, semantic versioning, documented deprecation policy, CODEOWNERS, PR template with a checklist, CONTRIBUTING with local dev guide.
- README: one-line pitch, problem, 60-second quickstart, ASCII architecture, MCP setup per client, privacy section, config reference, FAQ, limitations.

## Milestones (build strictly in order; each ends with a gate)

M0 Foundation - Monorepo scaffold, tooling, CI (typecheck, lint, test, audit, license check, pack check; OS x Node matrix), logger, config, hashing, error taxonomy, THREAT_MODEL, ADR template.

M1 Deterministic knowledge (v0.1.0-beta) - tree-sitter parsing for TS/TSX/JS; import/alias/re-export resolution (tsconfig paths); symbols with one-line signatures; TODO/FIXME markers; extractors with source="parser"; Next.js routes (App Router and Pages), Express and Fastify routes, Prisma/Drizzle models with tenant-key detection, env var names (code usage and .env.example only), auth signals; parser-only cards in fixed templates; MCP stdio server; `esc init` (idempotent; --no-llm, --yes); benchmark v1 and BENCHMARK.md.

M2 Authored ledger, rules, verify (v0.2) - Ledger events (zod-validated); projections rebuilt by replay; `esc rebuild`; git merge driver; work recorder; `esc verify` and esc_verify; esc_history, esc_decide, decisions with supersession and "review if".

M3 Enrichment, plans, bridge (v0.3) - LLM layer: provider interface (Anthropic, OpenAI-compatible incl. Ollama); env var names in config; retries, timeouts, per-run token and cost cap; cheap default model; redaction; zod-validated output with one regeneration then parser-only fallback; esc_preflight and context packer; Plans: PlanProposed/Approved/Rejected/TaskStatusChanged; esc_brief, esc_plan_submit, esc_plan_next, esc_plan_done; Remote HTTP transport with roles and tokens; `esc connect claude-web|chatgpt`.

M4 Precision, health, UI (v0.4) - ts-morph precision pass in a worker thread upgrading edge confidence; Optional local embeddings (sqlite-vec) with FTS-only fallback; Health analytics: hotspots, duplication clusters, dead code, hidden coupling, security map; `esc ui`: local-only React viewer (graph explorer, entry history timeline, as-of slider, violations, staged-claims approval queue); accessible (WCAG 2.1 AA).

M5 GA release (v1.0) - Hardening: threat model review, dependency audit, perf budget verification on a 5,000-file synthetic repo, Windows/macOS/Linux e2e, docs complete, SBOM and provenance published, deprecation and support policy documented, launch post.

## Gates

Each milestone ends with a gate report checklist with evidence (test output, benchmark numbers, perf measurements), known limitations, and next steps. Do not begin the next milestone until the gate report shows all items passing.
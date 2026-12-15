# M0 Plan - Foundation

## Objective
Establish the monorepo scaffold, core tooling, CI pipeline, and foundational data structures for Esc. This is the bedrock on which all subsequent milestones build.

## Files to Create

### Root Level
- **README.md** - One-line pitch, problem, 60-second quickstart, ASCII architecture, MCP setup per client, privacy section, config reference, FAQ, limitations
- **LICENSE** - MIT license text
- **docs/ARCHITECTURE.md** - Already created
- **docs/THREAT_MODEL.md** - Already created
- **docs/DECISIONS.md** - ADR template and existing ADRs
- **docs/PROGRESS.md** - Progress tracking
- **docs/CONFIG.md** - Configuration reference (precedence: defaults < .esc/config.json < env vars < CLI flags; zod-validated)
- **docs/RUNBOOK.md** - Common failures and fixes, how to rebuild, how to rotate tokens
- **docs/RELEASE_CHECKLIST.md** - Checklist for M5 GA release
- **docs/MANUAL_STEPS.md** - Checklist for manual steps (npm login/2FA, NPM_TOKEN setup, GitHub branch protection, domain/name reservation)
- **CHANGELOG** - Auto-generated via changesets
- **.changeset/** - Changeset directory
- **package.json** - Root package workspace config
- **tsup.config.ts** - tsup config for ESM builds
- **vitest.config.ts** - Vitest config
- **eslint.config.mjs** - ESLint config
- **prettier.config.mjs** - Prettier config
- **npmrc** - npm configuration

### packages/dictionary ( @esc/dictionary )
Core engine: ledger, graph, extractors, rules, retrieval packer. No CLI or MCP dependencies.

- **package.json** - Package config, exports
- **src/** - TypeScript sources
  - **index.ts** - Package entry, re-exports
  - **core/** - Core data structures, hashing, error taxonomy
    - **types.ts** - Shared types (Node, Edge, Card, Record, SourceInfo, Confidence)
    - **hashing.ts** - Stable hash functions (SHA-256, content-hash for incremental processing)
    - **errorTaxonomy.ts** - UserError, ConfigError, ParseError, StoreError, ProviderError, PermissionError with stable codes
    - **ledger.ts** - JSONL append-only ledger management (write, replay, merge driver)
    - **schema.ts** - SQLite schema definitions, FTS5 setup, migration definitions with checksums
  - **scan/** - File scanning and change detection
    - **scanner.ts** - Bounded-concurrency scanner; change set (added, modified, deleted, unchanged); .gitignore/.escignore support; watch (300 ms debounce)
    - **excludes.ts** - Exclusion pattern matching
  - **store/** - Database interface
    - **db.ts** - better-sqlite3 wrapper; WAL mode; transactions; prepared statements
    - **migrations/** - Numbered forward migrations with checksums (1_initial.sql, 2_add_fts.sql, etc.)
    - **nodes.ts** - File, symbol, route, table, env var, edge nodes
    - **cards.ts** - Card generation and retrieval
    - **fts.ts** - FTS5 index management
  - **graph/** - Graph data structures and algorithms
    - **index.ts** - Graph node/edge types
    - **traversal.ts** - Route-to-handler-to-service tracing; co-change analysis
  - **rules/** - Rules engine
    - **rules.yml** - Default rules configuration (when/require/forbid/severity/suggest)
    - **checker.ts** - Graph violation checker with evidence and fix hints
    - **autoPropose.ts** - Auto-propose candidate rules from dominant patterns
  - **verify/** - Verification engine
    - **verifier.ts** - `esc verify` logic: diff-based violations, auth/tenant regressions, missing .env.example, untasted routes, dead exports
  - **preflight/** - Preflight engine
    - **preflight.ts** - `esc preflight`: task classification (L0-L3), applicable rules, conflicts, risks, files to touch/avoid
  - **packer/** - Context packer
    - **packer.ts** - FTS + graph distance + co-change + recency; task classification; L0-L3 progressive levels within budget; "omitted" footer
  - **llm/** - LLM layer (optional, M1+)
    - **provider.ts** - Provider interface (Anthropic, OpenAI-compatible incl. Ollama)
    - **redactor.ts** - Secret redaction before LLM calls and on remote responses
    - **output.ts** - Zod-validated output with one regeneration then parser-only fallback
  - **plans/** - Planning and decision engine
    - **events.ts** - PlanProposed/Approved/Rejected/TaskStatusChanged events
    - **projection.ts** - Projection tables; as-of queries
    - **brief.ts** - esc_brief output generation
    - **submit.ts** - esc_plan_submit (staged, schema-validated, instruction-stripped)
    - **next.ts** - esc_plan_next (creates a claim)
    - **done.ts** - esc_plan_done (accepted only if verify passes)

### packages/cli ( esc-cli )
Command-line interface.

- **package.json** - Package config, exports, commander setup
- **src/** - TypeScript sources
  - **index.ts** - CLI entry point
  - **commands/** - All CLI commands
    - **init.ts** - `esc init` (idempotent; --no-llm, --yes); git hook installer; marker-based integration blocks
    - **sync.ts** - `esc sync`; bounded-concurrency queue; change set processing; incremental re-process
    - **status.ts** - `esc status`; health: versions, db integrity, grammar loading, config validity, client connections, freshness
    - **doctor.ts** - `esc doctor`; DB integrity, grammar loading, config validity, client connections
    - **watch.ts** - `esc watch`; 300 ms debounce; chokidar integration
    - **brief.ts** - `esc brief`; goal/for/copy output
    - **context.ts** - `esc context`; task card generation
    - **rules.ts** - `esc rules` (list/check/propose)
    - **verify.ts** - `esc verify`; diff-based violations
    - **plan.ts** - `esc plan` (import/list/approve/reject/status)
    - **token.ts** - `esc token` (create/list/revoke --role --name --expires)
    - **export.ts** - `esc export`; target (agents|claude|cursor|copilot)
    - **mcp.ts** - MCP stdio server setup
    - **connect.ts** - `esc connect`; detects config path per OS, backs up, edits ONLY the "esc" entry, --dry-run, self-test
  - **hooks/** - git hooks integration
    - **pre-commit.ts** - Post-commit hook attaches commit hash to work records
    - **post-commit.ts** - Pre-commit hook integration
  - **integrations/** - Client integrations
    - **antigravity.ts** - Antigravity MCP config detection and setup
    - **claude.ts** - Claude Code/Desktop MCP config
    - **cursor.ts** - Cursor rules integration
    - **windsurf.ts** - Windsurf integration
  - **logger.ts** - pino-style JSON logger with --log-level; human format by default
  - **config.ts** - Config precedence: defaults < .esc/config.json < env vars < CLI flags; fully zod-validated

### packages/ui ( M4 )
- **package.json** - Package config, React, Vite
- **src/** - React components
  - **GraphExplorer.tsx** - Graph explorer UI
  - **EntryTimeline.tsx** - Entry history timeline
  - **AsOfSlider.tsx** - As-of slider for projections
  - **Violations.tsx** - Rules violations display
  - **ApprovalQueue.tsx** - Staged-claims approval queue
  - **Footer.tsx** - "omitted" footer for budget
  - **index.tsx** - Vite entry point

### fixtures/ (small realistic sample apps)
- **nextjs-saas/** - Next.js 14 App Router SaaS app with auth, tenancy, models
- **express-api/** - Express.js API server with routes, models, auth

### bench/ (ground truth)
- **tasks.json** - 15+ ground-truth tasks measuring retrieval precision/recall, tokens returned and latency versus grep baseline
- **runner.ts** - Benchmark runner
- **baselines/** - Baseline results

### .github/ (CI and tooling)
- **workflows/** - CI workflows (typecheck, lint, test, audit, license check, pack check)
- **CODEOWNERS** - Code owners file
- **issue/PR templates** - Standardized templates
- **dependabot.yml** - Dependency updates

## Dependencies (root package.json)

### Core
- `@modelcontextprotocol/sdk` - MCP stdio and Streamable HTTP
- `better-sqlite3` - SQLite with FTS5; WAL mode
- `zod` - Schema validation
- `yaml` - YAML parsing
- `tsup` - ESM bundling
- `vitest` - Testing
- `eslint` + `prettier` - Linting/formatting
- `changesets` - Versioning
- `commander` - CLI framework
- `chokidar` - File watching
- `ignore` - Ignore pattern matching

### Dev Dependencies
- `@types/better-sqlite3` - SQLite types
- `@types/node` - Node types
- `typescript` - TypeScript compiler

### Type Taxonomy (M0)
Define these error types with stable codes:
- `USER_ERROR` - Invalid CLI input, user-facing messages
- `CONFIG_ERROR` - Misconfiguration, wrong flags, config file issues
- `PARSE_ERROR` - Failed parsing, tree-sitter errors
- `STORE_ERROR` - Database failures, migration errors
- `PROVIDER_ERROR` - LLM provider failures, API errors
- `PERMISSION_ERROR` - Auth/tenancy violations, access denied

Each error type has: code (stable string), message, actionable suggestion, exit code.

### Logger (M0)
pino-style JSON logger with `--log-level` flag; human-readable format by default; correlation IDs for MCP requests; no secrets in logs.

### Config (M0)
Precedence: defaults < `.esc/config.json` < env vars < CLI flags; fully zod-validated; documented in docs/CONFIG.md; default config at `.esc/config.json` created by `esc init`.

### Hashing (M0)
Stable hash functions for incremental processing:
- Content hash (SHA-256) for file/blobs
- Symbol hash for parser-derived symbols
- Card hash for retrieval packer
- Change detection hash for scanner

### Store: SQLite Schema (M0)

Tables:
- `files` - hash, path, size, mtime, status (added/modified/deleted/unchanged)
- `symbols` - file, name, kind (function/var/class/interface), signature, hash, source
- `routes` - method, path, file, handler, auth model (public/session/role-checked/unknown), source
- `tables` - name, file, kind (Prisma/Drizzle/model), columns, source
- `env_vars` - name, file, usage (code/.env.example), source
- `edges` - from, to, kind (import/depends/reads/writes), source
- `cards` - id, type, title, content, hash, last_generated, source, confidence
- `ledger` - id, ts, branch, commit, source, confidence, evidence, source_hash
- `fts_content` - FTS5 virtual table for full-text search

### Migrations (M0 - numbered forward with checksums)
- `001_initial.sql` - Initial schema creation
- `002_fts_index.sql` - FTS5 index setup
- `003_add_edges.sql` - Add edges table
- Each migration has a checksum (SHA-256) verified on apply

### Scanner (M0)
- Bounded-concurrency queue (default: concurrency = number of CPUs, max 8)
- Change set: added, modified, deleted, unchanged
- .gitignore/.escignore support: exclude patterns; respect gitignore
- Watch mode: chokidar with 300 ms debounce; restart sync on change
- `sync` command: process change set; rebuild derived data incrementally
- `status` command: report scan status, last scan time, files processed

### CI (M0)
- Typecheck: `tsc --noEmit`; fail on type errors
- Lint: `eslint .`; fail on errors
- Test: `vitest run`; coverage thresholds >= 85% lines on dictionary, >= 75% on cli
- Audit: `npm audit`; fail on vulnerabilities
- License check: custom script; allowlist check
- Pack check: `npm pack --dry-run`; verify content

### GATE: M0
- [ ] A second sync with no changes does zero work (idempotent)
- [ ] One edited file re-processes only that file (incremental)
- [ ] Deletions clean up (files removed from graph, cards stale)
- [ ] CI green on all OSes (macOS, Linux, Windows - CI matrix)
- [ ] `esc init` is idempotent (run twice, same state)
- [ ] `esc doctor` reports healthy DB and config
- [ ] `esc rebuild` recreates derived data from code and ledger

## Risks and Mitigations

| Risk | Mitigation |
|------|-----------|
| Monorepo setup complexity | Create scripts; use npm workspaces pattern; verify with `npm ls` |
| SQLite schema evolution | Numbered migrations with checksums; backup before migrate; `esc doctor` verification |
| Hash collisions | SHA-256; content-hash includes path; collision probability negligible |
| Cross-platform file watching | chokidar with platform-specific settings; CI matrix covers all OSes |
| Dependency hell | Pinned lockfile; `npm audit` in CI; minimal dependencies; SBOM generation |
| CI matrix failures | Use github Actions matrix strategy; test on all three OSes; fallback for Windows |

## Success Criteria (M0 Gate)
- Monorepo scaffold is functional with `npm install`
- `tsc --noEmit` passes with strict mode
- `eslint .` passes
- `vitest run` passes with coverage thresholds
- `npm pack --dry-run` produces valid tarball
- `esc init --yes` creates functional setup
- `esc sync` completes without errors on a sample repo
- `esc doctor` reports healthy system
- All three OSes pass CI matrix checks
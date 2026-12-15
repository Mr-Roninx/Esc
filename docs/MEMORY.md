# Esc Architecture & Implementation Memory

**Project:** Esc - Living Project Architecture Memory for AI Coding Agents  
**Reference Document:** `docs/Esc_Project_Architecture_Memory_for_Coding_Agents.md` (v1.0)  
**Date:** November 23, 2026  
**Status:** Completed (Production-Grade Implementation & Full Verification)

---

## 1. System Vision & Architecture

Esc gives coding agents a shared, persistent, deterministic architecture map so no agent wastes tokens re-reading the codebase or losing context across sessions and model switches.

### Core Invariants & Design Principles
1. **Truth comes from code:** Parsers extract structure (symbols, imports, exports, calls, routes, datastores); LLMs only add semantic meaning (purpose, intent, invariants, change risk).
2. **One source of truth:** Canonical store is JSON Lines in `.esc/graph/`. Every view, CLI output, and UI panel is rendered deterministically from it.
3. **Query, never dump:** Responses are token-budgeted slices (T0: 800, T1: 2000, T2: 3000, T3: full).
4. **Incremental by default:** Hash-gated (SHA-256). Edits only re-analyze changed files and direct neighbors (cascade rule).
5. **Deterministic Incremental Equivalence:** Running incremental updates across changes produces the exact same graph as a fresh full scan from scratch (Section 13).
6. **Model-agnostic & Local-first:** Works 100% offline with zero LLM (`--no-llm`), zero telemetry, local disk storage in `.esc/`.

---

## 2. Completed Implementations & Artifacts

### Phase 1: Foundation, Type Harmonization & MCP Server Stability
- **Type Harmonization:**
  - Standardized `FieldWithProvenance<T>` across `packages/dictionary/src/model/node-types.ts` and `packages/dictionary/src/model/card.ts` (`purpose: { text: string; source: Provenance }`).
  - Unified `SymbolExportCard.kind` with `SymbolExport.kind`.
  - Added `name: string` to `FlowNode` and added missing type guards (`isModuleNode`, `isDatastoreNode`, `isExternalNode`, `isConfigNode`, `isOwnerNode`, `isDecisionNode`).
- **MCP Server Fixes:**
  - Resolved `@modelcontextprotocol/sdk` crashes by eliminating duplicate tool registrations for `esc_impact` (unified 3D blast radius + dependents) and `esc_decide` (unified markdown persistence + ledger event).
  - Fully implemented real tool handlers for `esc_status` and `esc_update`.

### Phase 2: Analysis Pipeline & Multi-Language Extraction
- **Manifest Scanner (`packages/dictionary/src/scan/manifest.ts`):**
  - Scans `package.json`, `tsconfig.json` (path aliases mapping e.g. `@/*`), `pyproject.toml`, `requirements.txt`, and `go.mod`.
  - Emits `ProjectNode`, `ExternalNode[]`, and `manifest.pathAliases`.
- **Python Parser (`packages/dictionary/src/parse/python.ts`):**
  - Full AST parser for `.py` files extracting functions, classes, imports, call expressions, route decorators (FastAPI/Flask), and models (SQLAlchemy/Pydantic).
- **TypeScript/JavaScript Parser (`packages/dictionary/src/parse/index.ts`):**
  - Enhanced with AST call expression extraction (`calls: CallInfo[]`) and strict parent-checked method extraction.
- **Enricher & LLM Provider (`packages/dictionary/src/llm/enricher.ts` & `provider.ts`):**
  - Universal HTTP client for Anthropic, OpenAI, and local Ollama endpoints with timeout, abort signal, and Zod output validation.
  - Deterministic offline heuristics for purpose (max 160 chars), invariants (max 5, 120 chars), and change risk based on fan-in.
  - High-level workflow and use case synthesis (`synthesizeFlowsAndUseCases`).
- **Pipeline Wiring (`packages/dictionary/src/pipeline/pipeline.ts`):**
  - Stage 1: Manifest scanning + 80%+ move detection across deleted/added files.
  - Stage 2: Multi-language parsing (TS, JS, Python, Prisma, Env) writing `route`, `datastore`, `config`, and `flow` nodes.
  - Stage 3: Link stage with tsconfig path alias resolution, external package dependency tracking, and import cycle detection.
  - Stage 4: Enrichment + neighbor cascade updates (recomputing reverse edges and risk for direct dependents).
  - Stage 5: Revision and change record appending with git commit tagging.

### Phase 3: Detail Levels & Precision in Views (`packages/dictionary/src/views/renderer.ts`)
- **Detail Level Filtering (0, 1, 2):**
  - L0 (Overview): High-level modules, entry points, entity summaries.
  - L1 (Standard): Module files, routes with handlers, datastore kinds, flow steps up to depth 3.
  - L2 (Detailed): Complete AST symbols, signatures, env configs, column-level schemas, invariants.
- **Flowchart Depth Limiting:** Enforces max branch depth of 3; collapses deeper steps into labeled summary nodes `[...N more steps]`.
- **Mermaid ER Diagrams (`toMermaidErDiagram`):** Renders clean `erDiagram` syntax for datastore models.
- **Architectural Violation Detection:** Flags frontend directly importing backend bypassing API layer; highlights in Mermaid with red dotted alerts (`linkStyle ... stroke:#ff0000`).

### Phase 4: Protocol Completion Gate, Real Verifier & Rules Checker
- **Real Verifier (`packages/dictionary/src/verify/verifier.ts`):**
  - Checks dangling edge sources and targets.
  - Checks stale file cards (on-disk SHA-256 vs stored hash).
  - Checks dead/uncalled function exports.
  - Checks missing `.env.example` documentation for config variables.
  - Checks untested high-risk routes.
- **Rules Checker (`packages/dictionary/src/rules/checker.ts`):**
  - Parses `.esc/rules.yml` and `.esc/rules.json`.
  - Enforces `auth-required` on API and Admin routes.
  - Scans for hardcoded secrets (API keys, private keys, bearer tokens, AWS keys, passwords).
- **Agent Protocol Completion Gate (`packages/dictionary/src/protocol/agent.ts`):**
  - Compares on-disk file hashes with store hashes for all touched files before allowing task completion.
  - Ensures no unresolved open questions remain.
  - Windows-safe task filename serialization (`safeId = task.id.replace(/:/g, '_')`).

### Phase 5: CLI Commands & Web UI Static Hosting
- **`esc export` (`packages/cli/src/commands/export.ts`):** Exports knowledge graph as markdown or portable JSON bundle.
- **`esc usecase` (`packages/cli/src/commands/usecase.ts`):** Displays extracted usecase card, actor, flows, and touched files.
- **`esc query` (`packages/cli/src/commands/query.ts`):** Exact mathematical BM25 ranking over node tokens with graph edge expansion.
- **`esc serve` (`packages/cli/src/commands/serve.ts`):** Secure static file server for `packages/ui/dist` with MIME types, directory traversal prevention, and SPA fallback.

---

## 3. Verification & Benchmark Evidence

### Test Suite (`npm test`)
```
✓ tests/pipeline.test.ts (3 tests)
✓ tests/incremental-equivalence.test.ts (1 test)
✓ tests/serve-security.test.ts (7 tests)
✓ tests/mcp.test.ts (6 tests)
✓ tests/verify-rules.test.ts (3 tests)
✓ tests/jobs-key.test.ts (2 tests)
✓ tests/extractors.test.ts (7 tests)
✓ tests/ledger-graph-packer.test.ts (3 tests)
✓ tests/parse-scan.test.ts (2 tests)

Test Files  9 passed (9)
     Tests  34 passed (34)
```

### TypeScript Compilation (`npm run typecheck`)
- Full monorepo typecheck passed with **0 errors**.

### Production Build (`npm run build`)
- `@esc/dictionary`: ESM bundle (`dist/index.mjs` - 168 KB), DTS (`dist/index.d.mts`).
- `esc-cli`: ESM bundle (`dist/index.mjs` - 128 KB), DTS (`dist/index.d.mts`).

### Benchmark Suite (`node bench/runner.mjs`)
```
[esc bench] m1-task-1 Exact Route Retrieval: precision=1.00 recall=1.00 tokens=27 latency=10.2ms PASS
[esc bench] m1-task-2 Symbol Extraction: precision=1.00 recall=1.00 tokens=45 latency=37.9ms PASS
[esc bench] m1-task-3 Env Var Discovery: precision=1.00 recall=1.00 tokens=24 latency=14.3ms PASS
[esc bench] m1-task-4 Auth Signal Detection: precision=1.00 recall=1.00 tokens=31 latency=11.2ms PASS
[esc bench] m1-task-5 Model/Table Discovery: precision=1.00 recall=1.00 tokens=22 latency=4.0ms PASS
```
**100% precision and 100% recall across all 5 benchmark tasks!**

---

## 4. Esc v1.1 Production Architecture & Upgrades

**Reference Document:** `docs/Esc_v1.1_Architecture_and_Production_Specification (1).md` (v1.1)  
**Implementation Date:** November 23, 2026  
**Status:** 100% Implemented, Built, Verified & Benchmark-Validated  

### 4.1 Structured Evidence Envelope & Provenance Classes (§ 5.3, § 5.4)
- **`EvidenceItem` & `EdgeEvidenceEnvelope` (`packages/dictionary/src/model/evidence.ts`):**
  - Concrete structured evidence records with `kind` (`static`, `runtime`, `test`, `declared`), `method` (`ast`, `test_runner`, `trace`, `heuristic`), `file`, `line_start`, `line_end`, `content_hash`, `parser`, `confidence` (0.0 to 1.0), and `verification` (`source_verified`, `unverified`, `stale`, `failed`).
  - Strict classification of Knowledge Classes: `parsed`, `runtime`, `test`, `inferred`, `declared`, `derived`.
- **v1.1 Extended Node & Edge Types (`packages/dictionary/src/model/node-types.ts`, `edge-types.ts`):**
  - Nodes: `TestNode`, `ArchitectureRuleNode`, `RuntimeObservationNode`.
  - Edges: `invokes`, `publishes`, `subscribes_to`, `handles`, `observed_by`, `covers`, `validates`, `constrained_by`, `violates`, `introduced_by`, `changed_by`, `supersedes`.
  - All graph edges and store writes automatically attach structured evidence envelopes.
- **Automated Schema Migration Engine (`packages/dictionary/src/schema/migrate.ts` & `esc migrate`):**
  - Transitions schema from v1.0 to v2.0 with automatic snapshot backup in `.esc/backups/v1.0-<timestamp>/`.
  - Backfills structured evidence envelopes on legacy edges.
  - Automatically initializes SQLite migration `008_v1_1_tables` (`tests`, `architecture_rules`, `runtime_observations`, `evidence` on `edges`).

### 4.2 Declarative Architecture Rules & Monorepo Scopes (§ 8.2)
- **Declarative Architecture Rule Engine (`packages/dictionary/src/rules/engine.ts`):**
  - Loads `.esc/rules.json` or `.esc/rules.yml`.
  - Evaluates 4 core architectural constraint dimensions:
    1. **Layer Matrices:** `presentation` -> `application` -> `domain` -> `infrastructure`, forbidding reverse and undeclared cross-layer dependencies.
    2. **Forbidden Imports:** Bans unauthorized package or path imports (e.g. domain importing infrastructure or web frameworks).
    3. **Cycle Bans:** DFS cycle detection across files and modules (e.g. `no-circular-dependencies`).
    4. **Scoped Exceptions:** Waives rules with explicit `reason` and optional `expires` ISO date; flags expired exceptions automatically.
- **Monorepo Scoping (`packages/dictionary/src/scan/scanner.ts`):**
  - Supports `--scope <package-name-or-path>` in `Scanner` and `Pipeline`, restricting indexing to sub-packages while maintaining external boundary stubs.
- **CLI & MCP Rules Integration:**
  - `esc rules [check] [--json]`: Evaluates rules and formats human or CI-friendly reports.
  - MCP tool: `esc_rules_check`.

### 4.3 Test Intelligence Engine & 10-Step Completion Policy (§ 9)
- **Test Intelligence Engine (`packages/dictionary/src/test/intelligence.ts`):**
  - Automated test discovery across Vitest, Jest, and Pytest test suites.
  - Test status vocabulary: `discovered`, `selected`, `executed`, `passed`, `failed`, `stale`.
  - **Test-Impact Analysis (TIA):** Maps direct coverage and transitive consumer coverage for any modified file or symbol, ranking impacted tests and reporting uncovered logic flows.
  - CLI: `esc tests [--impact <target>] [--run]`.
  - MCP tool: `esc_test_impact`.
- **10-Step Task Completion Gate (`packages/dictionary/src/protocol/agent.ts` & `esc task done`):**
  - Fully enforces the Section 9.3 10-step completion policy:
    1. Changed files recorded.
    2. Graph update completed (fresh on-disk SHA-256 hashes).
    3. Hash and reference integrity verified.
    4. Impact analysis generated.
    5. Relevant tests identified.
    6. Test outcomes and runner commands verified (blocks on failing tests).
    7. Architecture rules evaluated (blocks on rule errors on touched files).
    8. Decisions, open questions, blockers recorded (blocks on unresolved questions).
    9. Handoff summary generated.
    10. Task closed with revision pointer.

### 4.4 Task-Aware Hybrid Context Retrieval & Token Economy (§ 7)
- **Task Family Classifier (`packages/dictionary/src/retrieval/classifier.ts`):**
  - Classifies requests into `bug_fix`, `api_change`, `ui_change`, `database_change`, `refactor`, `test_work`, `documentation`, or `unknown`.
- **Task-Aware Retriever (`packages/dictionary/src/retrieval/retriever.ts`):**
  - Executes 7-step retrieval pipeline: classification, keyword candidates, profile-based neighborhood expansion, multi-signal ranking, freshness gating, token budget enforcement, and Appendix B response envelope generation.
- **Appendix B Standard Response Envelope:**
  - Outputs standardized JSON envelope with `revision`, `task_type`, `budget` (requested, used, truncated), `freshness` (fresh, stale, unverified), `items` (with node ID, rank, match reason, evidence refs, provenance, verification status), `omitted_count`, and `next_action`.
- **CLI & MCP Context Integration:**
  - `esc context "<task>" [--json] [--budget <n>]`: Outputs full Appendix B envelope.
  - MCP tool: `esc_context` returns both the context card and the Appendix B structured envelope.

### 4.5 Multi-Agent Concurrency, Self-Healing Repair & Temporal Diffing (§ 10.2, § 11, § 12)
- **Concurrency & Advisory Leases (`packages/dictionary/src/concurrency/manager.ts`):**
  - Machine-readable session state stored under `.esc/sessions/<session-id>.json`.
  - Advisory resource leases stored under `.esc/locks/<lock-id>.json` with configurable TTL timeouts.
  - Active conflict detection: warns or blocks agents when attempting to edit overlapping locked resources.
  - CLI: `esc locks [list|release <path>]`.
  - MCP tools: `esc_acquire_lease`, `esc_release_lease`.
- **Self-Healing Graph Repair Service (`packages/dictionary/src/repair/service.ts`):**
  - State machine: `detected` -> `repair_pending` -> `repaired` -> `requires_review`.
  - Detects and prunes dangling edges whose targets were deleted.
  - Syncs stale file cards whose hashes drifted from disk.
  - Flags disconnected logic flows for human review.
  - CLI: `esc repair [--dry-run] [--auto]`.
  - MCP tool: `esc_repair`.
- **Temporal Graph Diffing (`packages/dictionary/src/diff/graph-diff.ts`):**
  - Computes exact added, modified, and removed nodes and edges between revisions.
  - CLI: `esc diff [--from <rev>] [--to <rev>]`.
  - MCP tool: `esc_diff`.

---

## 6. Esc v1.2 Full-Stack Engineering Intelligence Implementation

**Reference Document:** `docs/Esc_v1.0_to_v1.2_Complete_End_to_End_Architecture_Specification.md` (v1.2)  
**Status:** 100% Implemented & Verified (Production-Grade Code)

### Phase 1: Canonical Data Model v1.2 & Taxonomy
- **Reality Layers (§ 7.1):**
  - Integrated `RealityLayer = 'declared' | 'deployed' | 'observed'`, `environment?: string`, `validity?: { from: string; to?: string | null }`, and `metadata?: Record<string, any>` in `packages/dictionary/src/model/evidence.ts`.
  - Added builders: `createDeclaredEvidence()`, `createDeployedEvidence()`, `createObservedEvidence()`.
- **Full-Stack Node Hierarchy (§ 5.1):**
  - 12 Full-Stack Domains added to `packages/dictionary/src/model/node-types.ts`:
    - Frontend: `component`, `page`, `hook`, `state_store`, `design_token`, `asset`
    - Backend: `service`, `handler`, `middleware`, `worker`, `queue`, `domain_entity`
    - Database: `table`, `column`, `migration`, `query`
    - API / Contracts: `api`, `endpoint`, `request_schema`, `response_schema`
    - Gateway / Network: `gateway`, `proxy_route`, `ingress`, `load_balancer`
    - Infrastructure: `cloud_resource`, `storage`, `permission`
    - Delivery: `pipeline`, `pipeline_stage`, `build`, `artifact`, `deployment`
    - Containers: `container_image`, `workload`, `cluster`, `namespace`
    - Security: `vulnerability`
    - Production: `incident`, `slo`, `alert`
    - Verification: `test`
  - Added type guards: `isComponentNode`, `isServiceNode`, `isEndpointNode`, `isTableNode`, `isPipelineNode`, `isIncidentNode`.
- **Edge Relationships (§ 5.2):**
  - Added 9 relationship families to `packages/dictionary/src/model/edge-types.ts`: Application flow (`renders`, `routes_to`, `invokes`, `publishes_to`), Data (`queries`, `migrates`), Network (`proxies_to`, `connects_to`), Infrastructure (`deployed_as`, `runs_on`), Delivery (`built_by`, `deployed_to`), and Classification helpers (`isApplicationFlow`, `isNetwork`, `isInfrastructure`, `isDelivery`).
- **Store Support:**
  - Fallback domain storage via `nodes.jsonl` added to `JsonlStore`.

### Phase 2: Pluggable Adapter Engine & Ingestion Pipeline
- **Adapter Contract (`packages/dictionary/src/adapters/types.ts`):**
  - `EscAdapter` interface supporting 5 capability levels: `L0_Discover`, `L1_Parse`, `L2_Resolve`, `L3_Validate`, `L4_Observe`.
- **Full-Stack Adapters:**
  - `FrontendAdapter` (`packages/dictionary/src/adapters/frontend.ts`): Extracts React/Next.js components, hooks (`useState`, `useEffect`), child component rendering (`renders`), and API endpoints (`invokes`).
  - `ContractAdapter` (`packages/dictionary/src/adapters/contracts.ts`): Extracts OpenAPI 3.0 paths, endpoints with auth schemes, and GraphQL SDL schemas and operations.
  - `DatabaseAdapter` (`packages/dictionary/src/adapters/database.ts`): Extracts SQL DDL `CREATE TABLE`, column types, nullability, migration versions, and Prisma models.
  - `DeliveryAdapter` (`packages/dictionary/src/adapters/delivery.ts`): Extracts Dockerfile base images (`built_by`), Docker Compose workload services, and GitHub Actions CI pipelines with stages.
- **Adapter Registry & Pipeline Wiring:**
  - `AdapterRegistry` (`packages/dictionary/src/adapters/registry.ts`): Automatic support evaluation and adapter dispatch.
  - Wired into `Pipeline.stageParse` in `packages/dictionary/src/pipeline/pipeline.ts` with directory scanning support for `.github` workflows.

### Phase 3: Architecture Correlation & Drift Detection Engine (§ 7, § 14)
- **Correlation Service (`packages/dictionary/src/correlation/service.ts`):**
  - Tracks reality layers across `declared`, `deployed`, and `observed`.
  - Correlates declared code/contracts against deployed infrastructure and live OTel telemetry traces.
  - Drift Detection (`detectDrift`): Identifies `DECLARED_NOT_DEPLOYED`, `DEPLOYED_NOT_DECLARED` (shadow deployment), `OBSERVED_NOT_DECLARED` (shadow API traffic), `OBSERVED_NOT_DEPLOYED`, and `SCHEMA_DRIFT` (mismatched database columns).
- **CLI & MCP Tool:**
  - CLI: `esc drift [--env <staging|production>] [--json]`.
  - MCP Tool: `esc_drift_check`.

### Phase 4: Cross-Stack 6-Class Impact Analysis & Retrieval (§ 9, § 10)
- **Impact Engine (`packages/dictionary/src/impact/cross-stack.ts`):**
  - Classifies graph traversals along the 6 fundamental classes:
    1. `direct_code`: Callers, imports, components, hooks.
    2. `contract`: API consumers, OpenAPI contracts, schema models.
    3. `data`: Database tables, columns, migrations, queries.
    4. `infrastructure`: Gateway routes, workloads, container images, pipelines.
    5. `operational`: Alerts, SLOs, runtime trace observations.
    6. `verification`: Recommended tests to run based on affected entities.
  - Risk scoring (`critical`, `high`, `medium`, `low`) and automated test recommendation.
  - CLI: `esc impact <target> [--class <type>] [--json]`.
- **Bounded Retrieval Envelope (`packages/dictionary/src/retrieval/retriever.ts`):**
  - Added `scope.domains` breakdown, `warnings`, and `next_queries`.
  - Added domain filtering (`--domains` option) allowing retrieval scoped strictly to database, api, or frontend.

### Phase 5: Multi-Agent Continuity & Incident Intelligence (§ 12, § 13)
- **Fencing Tokens (`packages/dictionary/src/concurrency/manager.ts`):**
  - Added monotonically increasing `fencingToken: number` to `AdvisoryLease`.
  - `verifyFencingToken(resourcePath, token)` verifies active lease ownership.
  - `renewLease` and `releaseLease` enforce fencing tokens, rejecting stale or usurped holders.
- **Incident Intelligence (`packages/dictionary/src/incident/tracker.ts`):**
  - `IncidentTracker` manages `IncidentNode` entities (`open`, `mitigated`, `resolved`).
  - Correlates incidents with affected services, deployment digests, impacted routes, and commit diffs.
  - CLI: `esc incident declare "<title>"`, `esc incident list`, `esc incident mitigate <id>`, `esc incident resolve <id>`.

### Phase 6: Schema v3 Migration & Verification
- **Schema v3 Migration (`packages/dictionary/src/schema/migrate.ts`):**
  - Bumped `CURRENT_SCHEMA_VERSION = 3` and `SCHEMA_VERSION = 3` in `JsonlStore`.
  - Added SQLite migration `009_v1_2_fullstack_tables` (`fullstack_nodes`, `incidents`, `reality_evidence`).
  - Automated backup and backfilling of `reality_layer` and `environment` on edges.

---

## 7. v1.2 Verification & Acceptance Evidence

### Full Test Suite (`npm test`)
```
 Test Files  19 passed (19)
      Tests  70 passed (70)
 ✓ tests/pipeline.test.ts (3 tests)
 ✓ tests/incremental-equivalence.test.ts (1 test)
 ✓ tests/serve-security.test.ts (7 tests)
 ✓ tests/mcp.test.ts (6 tests)
 ✓ tests/verify-rules.test.ts (3 tests)
 ✓ tests/cross-stack-impact.test.ts (2 tests)
 ✓ tests/correlation-drift.test.ts (5 tests)
 ✓ tests/fencing-incidents.test.ts (2 tests)
 ✓ tests/test-intelligence-gate.test.ts (2 tests)
 ✓ tests/jobs-key.test.ts (2 tests)
 ✓ tests/rules-engine.test.ts (3 tests)
 ✓ tests/concurrency-repair-diff.test.ts (3 tests)
 ✓ tests/retrieval-envelope.test.ts (3 tests)
 ✓ tests/ledger-graph-packer.test.ts (3 tests)
 ✓ tests/extractors.test.ts (7 tests)
 ✓ tests/parse-scan.test.ts (2 tests)
 ✓ tests/schema-migration-evidence.test.ts (3 tests)
 ✓ tests/model-v1-2.test.ts (3 tests)
 ✓ tests/adapters-fullstack.test.ts (10 tests)
```
- **100% pass rate across all 19 test suites and 70 tests (0 failures).**

### Typecheck & Build
- `npx tsc --noEmit`: **0 errors**.
- `npm run build`: Monorepo build passes cleanly, generating full ESM bundles and TypeScript `.d.mts` declarations for all packages.

### Benchmark Suite (`node bench/runner.mjs`)
- `m1-task-1 Exact Route Retrieval`: precision = 1.00, recall = 1.00 (PASS)
- `m1-task-2 Symbol Extraction`: precision = 1.00, recall = 1.00 (PASS)
- `m1-task-3 Env Var Discovery`: precision = 1.00, recall = 1.00 (PASS)
- `m1-task-4 Auth Signal Detection`: precision = 1.00, recall = 1.00 (PASS)
- `m1-task-5 Model/Table Discovery`: precision = 1.00, recall = 1.00 (PASS)
- **100% Precision & 100% Recall maintained across all benchmark tasks!**

---

## 8. Esc v1.3: Software Engineering Rigor & Hybrid Live Sync (ADR-013/014)

**Specification:** `docs/ESC_v1.3_Software_Engineering_Architecture_and_Production_Specification_Hybrid_Sync.md`  
**Date:** November 23, 2026  
**Status:** Completed & 100% Verified

### 1. Canonical Claim Model & Error Taxonomy (§ 6, § 16.3, App. A)
- **Claim Record Model (`packages/dictionary/src/model/claim.ts`):**
  - First-class typed `ClaimRecord` schema (`schema_version: '1.3.0'`).
  - 8 lifecycle freshness states: `fresh | stale | unverified | expired | conflicting | orphan | parse_error | quarantined`.
  - Claim verification states: `source_verified | declared | inferred | runtime_verified | unverified`.
  - Canonical builders: `createParsedClaim()`, `createDeclaredClaim()`, `createInferredClaim()`.
  - Comprehensive structural validator `validateClaimRecord()`.
- **v1.3 Error Taxonomy (`packages/dictionary/src/core/errorTaxonomy.ts`):**
  - Typed error codes: `REVISION_CONFLICT`, `IDEMPOTENCY_MISMATCH`, `ASSESSMENT_SUPERSEDED`, `AGENT_UNAVAILABLE`, `CONSENT_REQUIRED`, `ILLEGAL_TASK_TRANSITION`, `INVALID_CONTRACT`, `SECURITY_VIOLATION`, `NOT_FOUND`, `VALIDATION_FAILED`, etc.
  - Standardized JSON error response envelope (`StandardErrorResponse`) with retryability metadata.

### 2. Durable Core & GraphTransactionService (§ 7, § 8)
- **RFC 8785 Canonical JSON (`packages/dictionary/src/transaction/canonical-json.ts`):**
  - Deterministic whitespace-free key-sorted JSON Canonicalization Scheme (JCS) serializer.
  - SHA-256 digest calculation (`canonicalDigest`) ensuring cryptographic reproducibility of payloads.
- **Transaction Protocol (`packages/dictionary/src/transaction/service.ts`):**
  - 10-step atomic commit protocol:
    1. Idempotency verification via `.esc/operations/<op_id>.json` returning cached result on identical payload or rejecting with `IDEMPOTENCY_MISMATCH`.
    2. Expected revision CAS check throwing `REVISION_CONFLICT` on stale writes.
    3. Isolated staging in `.esc/tmp/<op_id>/`.
    4. Serialized JSONL write for upserted/deleted nodes, edges, claims, and task events.
    5. Checksum verification for all staged files.
    6. `RevisionManifest` generation with parent manifest SHA-256 hash chaining.
    7. Atomic filesystem rename to `.esc/revisions/<paddedRev>/`.
    8. Atomic publication of `.esc/HEAD` pointer via `HEAD.tmp` atomic rename (the definitive linearization point).
    9. Idempotency record write to `.esc/operations/`.
    10. Post-commit SQLite projection update.

### 3. Hybrid Live Sync Watcher & Journal (§ 10.5–§ 10.11)
- **Change Types & Journal (`packages/dictionary/src/sync/journal.ts`):**
  - Append-only event persistence in `.esc/sync/journal.jsonl`.
  - In-memory coalescing buffer: debounces rapid saves (1000ms delay, 10000ms max window).
  - Coalesces rapid modifications, drops ephemeral creates immediately followed by deletes, and recovers pending events upon daemon restart.
- **Repository Watcher (`packages/dictionary/src/sync/watcher.ts`):**
  - Path filtering: ignores `.esc/**`, `.git/**`, `node_modules/**`, `dist/**`, `.next/**`, `build/**`, `.env*`, `.DS_Store`, and temporary files (`*.tmp`, `*~`, `.#*`, `*.swp`).
  - Deterministic source fingerprinting (`sha256(paths.map(p => `${p}:${hash}`).join('\n'))`).
  - Single-watcher process lease with heartbeat and stale-leader recovery in `.esc/sync/watcher.lock`.
  - Model-free structural refresh committing AST revisions without any paid LLM calls.
- **Sync Orchestrator (`packages/dictionary/src/sync/orchestrator.ts`):**
  - Coordinates watcher lifecycle: `enable()`, `disable()`, `status()`, and manual `reconcile()`.

### 4. AgentBridge & Pull/Submit Protocol (§ 10.8, § 13.5, App. H)
- **Agent Integration Protocol (`packages/dictionary/src/sync/agent-bridge.ts`):**
  - Capability handshake (`AgentCapabilityHandshake`) issuing server-authenticated session handles with clamped TTL (60s–3600s, default 900s).
  - Bounded semantic request queue (`SemanticAssessmentRequest`, strictly clamped to ≤800 tokens).
  - Pull channel (`esc_sync_pull_assessment` / `pullPending`) offering scoped requests to matching attached agents.
  - Submit channel (`esc_sync_submit_assessment` / `submit`):
    - Validates session TTL, request existence, and source fingerprint matching.
    - Stale source changes immediately reject submission with `ASSESSMENT_SUPERSEDED` (HTTP 409).
    - Commits semantic claims as `inferred` provenance, `agent_reported` attribution, and `unverified` status.
    - Reported test commands remain unverified claims; proposed decisions remain candidate proposals.
    - Guarantees zero secondary model billing by using active coding agents exclusively at task boundaries.

### 5. Task State Machine & Verifiable Completion Gates (§ 12.5, § 13.1)
- **Task State Machine (`packages/dictionary/src/protocol/task-state.ts`):**
  - States: `planned -> in_progress -> blocked -> ready_for_verification -> completed_verified | completed_with_warnings | cancelled`.
  - Enforces valid transition paths via `assertValidTaskTransition`; rejects illegal transitions with `ILLEGAL_TASK_TRANSITION`.
- **Completion Gates (`packages/dictionary/src/protocol/completion-gate.ts`):**
  - Evaluates 5 required gates:
    1. Touched files inventory recorded.
    2. Structural graph reconciled with current source snapshot.
    3. Architecture rules evaluated with zero blocking errors.
    4. Required tests executed with `passed` outcome recorded from actual runner evidence (unverified agent claims do NOT satisfy this gate).
    5. Zero active blockers.
  - Authorized waiver support transitioning to `completed_with_warnings` when explicitly waived by an authorized principal.
- **Task Coordinator (`packages/dictionary/src/protocol/task-coordinator.ts`):**
  - Event-sourced task projection reconstructed from immutable `.esc/tasks/events.jsonl`.
  - Atomic task revisions committed through `GraphTransactionService`.

### 6. Security, CLI/MCP Contracts & Migration v1.3 (§ 15, § 17, § 22)
- **Security Authorizer (`packages/dictionary/src/security/authorizer.ts`):**
  - Role-based capabilities (`graph.read`, `graph.commit`, `sync.configure`, `sync.agent.attach`, `sync.assessment.submit`, `task.manage`, `task.verify`).
  - Path containment and symlink escape defenses.
  - Untrusted text prompt-injection sanitization (`[REDACTED_INSTRUCTION]`, `[REDACTED_TOKEN]`).
  - Secret scanning and redaction (`sk-...`, `AKIA...`, `ghp_...`, private keys).
- **CLI Subcommands (`packages/cli/src/commands/watch.ts` & `sync.ts`):**
  - `esc watch enable [--scope <path>]`
  - `esc watch status [--format json]`
  - `esc watch reconcile [--scope <path>]`
  - `esc watch disable`
  - `esc sync pending [--format json]`
- **MCP Server Tools (`packages/cli/src/mcp.ts`):**
  - Added tools: `esc_sync_status`, `esc_sync_pending`, `esc_agent_attach`, `esc_sync_pull_assessment`, `esc_sync_submit_assessment`, `esc_task_implementation_submitted`.
- **Schema v4 Migration (`packages/dictionary/src/schema/migrate.ts`):**
  - Upgraded schema to `4` (`1.3.0`).
  - Automated directory creation (`revisions/`, `sync/`, `tasks/`) and claims store initialization.

---

## 9. v1.3 Verification & Acceptance Evidence

### Full Test Suite (`npm test`)
```
 Test Files  26 passed (26)
      Tests  115 passed (115)
 ✓ tests/hybrid-live-sync-acceptance.test.ts (16 tests)
 ✓ tests/pipeline.test.ts (3 tests)
 ✓ tests/incremental-equivalence.test.ts (1 test)
 ✓ tests/hybrid-sync-watcher.test.ts (7 tests)
 ✓ tests/task-completion-gate.test.ts (6 tests)
 ✓ tests/serve-security.test.ts (7 tests)
 ✓ tests/mcp.test.ts (6 tests)
 ✓ tests/agent-bridge.test.ts (4 tests)
 ✓ tests/verify-rules.test.ts (3 tests)
 ✓ tests/correlation-drift.test.ts (5 tests)
 ✓ tests/test-intelligence-gate.test.ts (2 tests)
 ✓ tests/transaction-service.test.ts (4 tests)
 ✓ tests/cross-stack-impact.test.ts (2 tests)
 ✓ tests/fencing-incidents.test.ts (2 tests)
 ✓ tests/jobs-key.test.ts (2 tests)
 ✓ tests/ledger-graph-packer.test.ts (3 tests)
 ✓ tests/concurrency-repair-diff.test.ts (3 tests)
 ✓ tests/retrieval-envelope.test.ts (3 tests)
 ✓ tests/schema-migration-evidence.test.ts (3 tests)
 ✓ tests/rules-engine.test.ts (3 tests)
 ✓ tests/extractors.test.ts (7 tests)
 ✓ tests/model-v1-2.test.ts (3 tests)
 ✓ tests/parse-scan.test.ts (2 tests)
 ✓ tests/security-authorizer.test.ts (5 tests)
 ✓ tests/adapters-fullstack.test.ts (10 tests)
 ✓ tests/claim-model.test.ts (3 tests)
```
- **100% pass rate across all 26 test suites and all 115 tests (0 failures).**

### Acceptance Suite TC-017..TC-032 (§ 21.2.1, Appendix H)
- **TC-017**: Rapid edits coalesce into verified structural revision without agent calls (PASS)
- **TC-018**: Startup/periodic hash reconcile recovers from dropped/corrupted event logs (PASS)
- **TC-019**: Formatter temporary files ignored; no feedback loops (PASS)
- **TC-020**: Structural graph fresh when agent is offline; pending assessment queued with zero provider calls (PASS)
- **TC-021**: Multi-file task produces single bounded request (≤800 tokens) (PASS)
- **TC-022**: Human edit does not invent task ownership or assign to active agents (PASS)
- **TC-023**: Fabricated agent statements safely labelled strictly as unverified inferred claims (PASS)
- **TC-024**: Changes after request rejected with `ASSESSMENT_SUPERSEDED` (PASS)
- **TC-025**: Idempotent assessment retry succeeds; payload mismatch rejected with `IDEMPOTENCY_MISMATCH` (PASS)
- **TC-026**: Isolated worktree contexts without graph overwrite (PASS)
- **TC-027**: Prompt injection sanitized; path traversal escape blocked (PASS)
- **TC-028**: Watcher disabled state accurately reported; zero background requests (PASS)
- **TC-029**: Completion gate denies `completed_verified` when tests unrun/failed (PASS)
- **TC-030**: Crash before HEAD publication leaves previous revision intact (PASS)
- **TC-031**: Pending lag accurately exposed when source oscillates; never falsely marked fresh (PASS)
- **TC-032**: Deduplicates notifications across multiple channels (FS, git hook, agent hook) into single change set (PASS)

### Typecheck & Build
- `npm run typecheck` (`tsc --noEmit`): **0 errors across entire workspace**.
- `npm run build`: Monorepo build passes cleanly, generating complete ESM and `.d.mts` bundles for `@esc/dictionary` and `esc-cli`.

### Benchmark Suite (`node bench/runner.mjs`)
- `m1-task-1 Exact Route Retrieval`: precision = 1.00, recall = 1.00 (PASS)
- `m1-task-2 Symbol Extraction`: precision = 1.00, recall = 1.00 (PASS)
- `m1-task-3 Env Var Discovery`: precision = 1.00, recall = 1.00 (PASS)
- `m1-task-4 Auth Signal Detection`: precision = 1.00, recall = 1.00 (PASS)
- `m1-task-5 Model/Table Discovery`: precision = 1.00, recall = 1.00 (PASS)
- **100% Precision & 100% Recall verified.**



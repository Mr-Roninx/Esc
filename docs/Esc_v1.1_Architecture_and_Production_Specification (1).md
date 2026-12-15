# ESC v1.1 — Architecture & Production Specification

*Persistent architecture intelligence for coding agents*

**Version:** 1.1  
**Date:** 22 November 2026

> This specification describes intended Esc v1.1 behavior, not implemented features. All performance and accuracy figures are proposed acceptance targets, not achieved results.

## Contents

- [1. Executive summary](#1-executive-summary)
- [2. Product vision, goals and non-goals](#2-product-vision-goals-and-non-goals)
- [3. Design principles and precedence](#3-design-principles-and-precedence)
- [4. System architecture](#4-system-architecture)
- [5. Data model v1.1](#5-data-model-v11)
- [6. Analysis pipeline](#6-analysis-pipeline)
- [7. Task-aware context retrieval and token economy](#7-task-aware-context-retrieval-and-token-economy)
- [8. Impact analysis and architecture constraints](#8-impact-analysis-and-architecture-constraints)
- [9. Test intelligence and verification](#9-test-intelligence-and-verification)
- [10. Runtime and temporal intelligence](#10-runtime-and-temporal-intelligence)
- [11. Multi-agent coordination and handoff](#11-multi-agent-coordination-and-handoff)
- [12. Self-healing and graph repair](#12-self-healing-and-graph-repair)
- [13. Monorepo and multi-repository model](#13-monorepo-and-multi-repository-model)
- [14. Storage, schema and revision model](#14-storage-schema-and-revision-model)
- [15. Security, privacy and trust boundaries](#15-security-privacy-and-trust-boundaries)
- [16. Reliability, performance and operations](#16-reliability-performance-and-operations)
- [17. Interfaces and command surface](#17-interfaces-and-command-surface)
- [18. Human UI and developer experience](#18-human-ui-and-developer-experience)
- [19. Testing and acceptance criteria](#19-testing-and-acceptance-criteria)
- [20. Roadmap and release gates](#20-roadmap-and-release-gates)
- [21. Technical stack and implementation guidance](#21-technical-stack-and-implementation-guidance)
- [22. Risks and mitigations](#22-risks-and-mitigations)
- [23. Open decisions before implementation](#23-open-decisions-before-implementation)
- [24. Definition of done for Esc v1.1](#24-definition-of-done-for-esc-v11)
- [Appendix A. Suggested task record](#appendix-a-suggested-task-record)
- [Appendix B. Suggested context response envelope](#appendix-b-suggested-context-response-envelope)
- [Appendix C. Terminology](#appendix-c-terminology)

---

## 1. Executive summary

Esc v1.1 is a local-first, model-agnostic architecture memory and coordination layer for coding agents. It maintains a verifiable graph of a software repository, retrieves task-relevant context under a strict token budget, tracks decisions and work across sessions, analyzes change impact, and keeps architecture knowledge synchronized with source code.

Version 1.1 evolves the original 24-page Esc architecture proposal without replacing its core design. JSONL remains the canonical, portable store; SQLite remains a rebuildable index/cache; deterministic parsing remains the source of structural truth; LLMs remain optional enrichment providers rather than authorities on code structure.

The defining v1.1 upgrades are: evidence-backed graph relationships; task-aware hybrid retrieval; architecture constraints; test-impact intelligence; stronger task completion gates; multi-agent concurrency controls; optional runtime evidence; temporal architecture analysis; graph repair workflows; monorepo support; and a formal production security and recovery model.

**Status discipline: this document specifies intended v1.1 behavior. It does not claim that any feature is implemented or that benchmark targets have been achieved. All performance and accuracy figures below are acceptance targets to be measured.**

## 2. Product vision, goals and non-goals

### 2.1 Vision

Give every coding agent a shared, persistent, source-grounded model of a software project so that agents can understand, modify, verify and hand off work without repeatedly rediscovering the repository or depending on a previous model's chat history.

### 2.2 Product goals

- Reduce coding-agent orientation tokens by at least 70% on the defined benchmark suite, without reducing task success.
- Provide accurate, navigable structural knowledge with source evidence and explicit uncertainty.
- Return the smallest sufficient context slice for a task, within a server-enforced token budget.
- Detect stale architecture data and update only changed files and affected graph neighborhoods.
- Support reliable task continuity across sessions, models and concurrent agents.
- Identify change impact, relevant tests and architecture-rule violations before and after edits.
- Remain local-first, provider-neutral, portable and usable through CLI, MCP and human-facing interfaces.

### 2.3 Non-goals

- Esc is not a coding agent and does not independently decide or implement product changes.
- Esc does not replace source inspection, exact text search, tests, code review, static-analysis tools or documentation.
- Esc does not treat LLM-generated summaries as verified facts.
- Esc is not cloud-dependent; hosted collaboration is an optional future deployment mode.
- Esc does not guarantee that a passing test suite proves the absence of defects.

## 3. Design principles and precedence

1. Source-code truth: structural facts come from parsers, manifests, test reports or runtime evidence—not LLM invention.
2. Single canonical graph: all queries, reports and views derive from the same versioned graph.
3. Evidence before assertion: important nodes and edges retain provenance and source evidence.
4. Query, do not dump: return a bounded, relevant graph slice; full export is explicit.
5. Incremental by default: content hashes drive analysis; full scans are repair and migration tools.
6. Honest uncertainty: static, runtime, inferred and declared knowledge remain distinguishable.
7. Safe by default: repository content is untrusted; least privilege and local-first behavior are defaults.
8. Model and provider independence: plain formats and provider adapters prevent vendor lock-in.
9. Deterministic core: identical source, configuration and parser versions should produce reproducible structural output.
10. Human authority for declared decisions: explicit human decisions are not silently overwritten by inferred data.

When principles conflict, safety and source truth take precedence over convenience; canonical-store integrity takes precedence over UI or cache behavior.

## 4. System architecture

Esc is organized into interfaces, orchestration/intelligence, analysis, a canonical graph and storage/history. All mutations pass through a single update and transaction service. Read-only consumers never write derived graph data directly.

### 4.1 Logical subsystems

| Subsystem | Responsibilities |
| --- | --- |
| Interfaces | CLI, MCP server, local Web UI, IDE integrations, CI hooks and automation APIs. |
| Orchestration | Task lifecycle, context planning, agent/session identity, concurrency, checkpoints and handoff. |
| Intelligence | Task classification, hybrid retrieval, impact analysis, architecture rules, test-impact analysis and temporal analysis. |
| Analysis | Repository scanner, language/framework adapters, AST parsing, dependency resolution, semantic enrichment, runtime/test evidence ingestion. |
| Graph core | Typed nodes/edges, evidence records, provenance, freshness, validation, revisions and graph queries. |
| Storage | Canonical JSONL, project/config files, task/decision records, append-only history, SQLite index and rebuildable caches. |
| Security/reliability | Secret scanning, path controls, authentication, authorization, atomic writes, backups, recovery and audit logs. |

### 4.2 Write authority

Only the core update service may write parsed or derived graph state. UI and agent tools may append declared decisions, task notes and approved annotations through validated APIs. Cache and rendered views are disposable projections.

## 5. Data model v1.1

### 5.1 Node types

| Node | Purpose / important fields |
| --- | --- |
| `project` | Root identity, repository metadata, languages, entry points, schema and Esc versions. |
| `module / package` | Directory or workspace boundary, purpose, ownership, layer and package metadata. |
| `file` | Path, language, content hash, parser status, size, exports and freshness. |
| `symbol` | Function, class, type, constant, signature, source range and containing file. |
| `route / command / event` | HTTP route, CLI command, message/event handler and handler relationships. |
| `datastore` | Database table, collection, queue, cache, schema and migration references. |
| `external / config` | Third-party package/API, environment variable, feature flag or configuration key. |
| `test / test_suite` | Test case, suite, framework, status, execution timestamp and covered targets. |
| `owner` | Team/person identity and path ownership patterns; optional integration with CODEOWNERS. |
| `flow / usecase` | Ordered end-to-end behavior and user goal, with supporting evidence. |
| `decision` | Human/agent-recorded rationale, status, date, author and linked graph elements. |
| `task / session / agent` | Work request, plan, checkpoints, touched nodes, agent/session identity and handoff state. |
| `architecture_rule` | Allowed/forbidden dependency constraints, scope, severity and enforcement mode. |
| `runtime_observation` | Observed calls, imports, route-to-datastore activity or trace references with environment metadata. |

### 5.2 Edge types

- Structural: imports, calls, extends, implements, exposes, part_of, depends_on.
- Data access: reads, writes, reads_config.
- Behavioral: realizes, invokes, publishes, subscribes_to, handles.
- Verification: tests, observed_by, covers, validates.
- Governance: owned_by, constrained_by, violates, explains.
- Task/history: touches, introduced_by, changed_by, supersedes.

### 5.3 Evidence and provenance envelope

Every important edge and every nontrivial derived field must carry provenance. Evidence is a structured object rather than a free-form explanation.

```json
{
  "id": "edge:auth-login->users",
  "source": "symbol:auth/login",
  "target": "datastore:users",
  "type": "reads",
  "evidence": [
    {
      "kind": "static",
      "method": "ast",
      "file": "src/auth/login.ts",
      "line_start": 42,
      "line_end": 48,
      "content_hash": "sha256:...",
      "parser": "typescript@x.y"
    }
  ],
  "provenance": "parsed",
  "confidence": null,
  "verification": "source_verified",
  "observed_at_revision": 104
}
```

Confidence is optional and applies primarily to inferred claims; it must not be used as a substitute for evidence. A parser-produced edge may be source-verified while an LLM purpose statement remains inferred.

### 5.4 Knowledge classes

| Class | Meaning | Trust behavior |
| --- | --- | --- |
| `parsed` | Extracted deterministically from source/manifests/AST. | Preferred for structural claims; link to source. |
| `runtime` | Observed in an execution trace. | Valid only for the captured environment and run. |
| `test` | Supported by test discovery or execution results. | Distinguish discovered coverage from executed/passing tests. |
| `inferred` | Generated by an LLM or heuristic. | Advisory; confirm before relying on it. |
| `declared` | Explicitly recorded by an authorized human or agent. | Preserve as an intentional declaration; track author and revision. |
| `derived` | Computed from other graph data. | Recompute when dependencies change. |

### 5.5 Identity and lifecycle

- Keep stable IDs for files and symbols where possible; record renames/moves as explicit lifecycle events.
- Do not rely on similarity alone to silently merge identities. Similarity can propose a rename; confirm with path history, Git rename evidence or human review.
- Derived fields such as reverse edges, hashes, aggregate risk and graph rollups are recomputed, never manually edited.
- All records include schema version and revision metadata where applicable.

## 6. Analysis pipeline

1. Scan: discover files, honor ignore rules, identify languages/frameworks/workspaces/entry points, compute content hashes and apply safe path policies.
2. Parse: use Tree-sitter or language-native parsers to extract symbols, imports, exports, calls, routes, commands, configuration and data access.
3. Resolve and link: resolve package aliases, workspace links, imports, call edges and module boundaries; label unresolved/dynamic relationships explicitly.
4. Enrich: optionally request concise semantic descriptions, invariants and candidate flows for changed files only; redact secrets and send only the minimum required excerpts.
5. Ingest evidence: optionally import test reports, coverage and runtime traces as separate evidence classes.
6. Validate and commit: validate schemas, node references, edge semantics, flow connectivity, rule definitions and revision preconditions; write atomically as a new revision.

### 6.1 Deterministic versus optional stages

Stages 1–3 and graph validation must work without an LLM. Enrichment is optional and queued/retried when providers are unavailable or budgets are exhausted. Runtime and test evidence are optional integrations and must never be represented as static facts.

### 6.2 Language and framework adapters

The initial release should prioritize TypeScript/JavaScript and Python, subject to implementation confirmation. Adapters should expose a stable plugin interface for additional languages and frameworks. Unsupported files remain represented as file nodes with parse status and limited metadata; Esc must not fabricate parsed symbols.

### 6.3 Lazy enrichment

Support lazy enrichment: enrich a file when a query or workflow first needs semantic metadata, then cache it against the source hash, prompt version and provider/model metadata. Re-enrich only when relevant inputs or policy versions change.

## 7. Task-aware context retrieval and token economy

### 7.1 Retrieval pipeline

1. Classify the requested work into a task family (bug fix, API change, UI change, data/schema change, refactor, test, documentation or unknown).
2. Retrieve keyword candidates using BM25 over identifiers, names, purposes, routes, tests and decisions.
3. Expand through relevant graph neighborhoods with edge-type and depth controls.
4. Rank candidates using task type, symbol/path matches, dependency distance, freshness, evidence class, test links and prior task context.
5. Apply freshness gates: stale structural cards are refreshed or explicitly marked stale before they are used as trusted context.
6. Deduplicate against the session's seen set and return a deterministic, token-budgeted context packet.
7. Include evidence pointers, uncertainty labels and files the agent should inspect directly.

### 7.2 Retrieval profiles

| Task family | Default context |
| --- | --- |
| Bug fix | Target symbol/file, callers/callees, owning flow, relevant tests, recent changes and impact radius. |
| API change | Route, handler, middleware, request/response schemas, services, datastore links and contract tests. |
| UI change | Page/component tree, state/hooks, API client, relevant routes and UI tests. |
| Database change | Models, migrations, queries, repositories, affected services, dataflow and migration tests. |
| Refactor | Dependency neighborhood, module boundaries, architecture rules, cycles, consumers and test map. |
| Test work | Target behavior, existing tests, uncovered flows, fixtures and test conventions. |

### 7.3 Tiered context

| Tier | Content | Initial budget guidance |
| --- | --- | --- |
| `T0` | Project card, stack, modules, entry points and top-level flows. | 500–800 tokens |
| `T1` | Task-specific use cases, flows, likely files and impact summary. | Up to 2,000 tokens |
| `T2` | Selected file/symbol cards, evidence, callers/callees and tests. | 150–300 tokens per card; cap card count |
| `T3` | Source code for files being edited and only necessary adjacent source. | On demand; not preloaded wholesale |

These are starting configuration defaults inherited from the original design, not guaranteed optimal values. The query service must enforce budgets server-side and report truncation, omitted candidates and ranking rationale. Exact source inspection remains the coding agent's responsibility.

## 8. Impact analysis and architecture constraints

### 8.1 Change impact

For a target file, symbol, route, datastore or module, calculate direct and transitive dependents with configurable edge filters and depth. Report impact distance, evidence class, affected flows, tests, owners and stale/unresolved links.

### 8.2 Architecture rules

Provide a declarative rule engine for allowed/forbidden dependencies, layer boundaries, package boundaries, banned imports, cycle prohibitions and ownership constraints.

```yaml
layers:
  presentation:
    allowed: [application]
  application:
    allowed: [domain, infrastructure]
  domain:
    allowed: []
rules:
  - id: no-ui-database-access
    from: presentation
    forbid: infrastructure
    severity: error
  - id: no-circular-dependencies
    type: cycle
    scope: package
    severity: error
```

Rules must support warn and error modes, scoped exceptions with expiry/reason, deterministic evaluation and CI output. Esc should distinguish an explicitly declared architecture rule from an inferred layer classification.

## 9. Test intelligence and verification

### 9.1 Test-impact analysis

- Link tests to files, symbols, routes, flows and use cases using framework discovery, coverage reports and explicit declarations.
- On a proposed or completed change, rank directly and indirectly affected tests.
- Identify impacted flows without known tests and tests that have not been executed recently.
- Recommend focused tests first, then broader suites according to risk and policy.

### 9.2 Test status vocabulary

| Status | Definition |
| --- | --- |
| `discovered` | Test exists and is linked; no execution claim. |
| `selected` | Esc recommended or selected it for this change. |
| `executed` | Runner reports it ran, with run ID and timestamp. |
| `passed / failed / skipped` | Outcome from the runner, including environment and command metadata. |
| `unknown / stale` | No reliable recent result or evidence is incomplete. |

### 9.3 Task completion gate

A task may be marked complete only after the configured completion policy is evaluated. Esc must not imply code correctness merely because the graph is fresh.

1. All changed files are identified and recorded.
2. Graph update completed for changed files and affected neighbors.
3. Hash and reference integrity verification passed, or unresolved exceptions are explicitly recorded.
4. Impact analysis has been generated.
5. Relevant tests have been identified; required tests have been executed where policy demands.
6. Test outcomes and commands are recorded; unexecuted tests remain clearly marked.
7. Architecture rules have been evaluated.
8. Decisions, open questions, blockers and residual risks are recorded.
9. Handoff summary is generated when required.
10. Task is closed with a revision pointer and an explicit completion status.

## 10. Runtime and temporal intelligence

### 10.1 Runtime evidence

An optional runtime collector may ingest traces from supported test runners, OpenTelemetry-compatible instrumentation or framework-specific adapters. It records observed calls, route-to-service activity, dynamic imports and datastore interactions.

- Runtime observations must include environment, build/commit, test or trace ID, timestamp and instrumentation source.
- Runtime evidence supplements static analysis; it does not overwrite static relationships.
- Absence of a runtime observation is not proof that a relationship does not exist.
- Sensitive payloads and secrets must not be captured; default to metadata-only traces.

### 10.2 Temporal architecture analysis

- Track dependency and module-boundary changes across revisions.
- Detect newly introduced cycles, orphaned modules and growing fan-in/fan-out.
- Track churn and architectural hot spots using Git history when enabled.
- Compare graph snapshots and explain which nodes/edges were added, removed or changed.
- Show when a declared rule began failing and which revision introduced the violation.

Temporal metrics are descriptive signals, not proof of design quality. Avoid opaque single-number architecture scores unless their formula, inputs and limitations are visible.

## 11. Multi-agent coordination and handoff

### 11.1 Agent/session identity

Every task mutation records agent ID, session ID, base revision, timestamp and operation ID. Model name is descriptive metadata only and must not affect storage compatibility.

### 11.2 Concurrency controls

- Use optimistic concurrency: every write declares the revision it was based on.
- Use per-node or per-file reservations as advisory coordination, with lease expiry and explicit override.
- Detect overlapping file edits and graph-node conflicts before commit.
- Merge nonconflicting derived updates by recomputing from current source; never silently overwrite declared decisions or task notes.
- Use append-only events for task notes, decisions and audit history.
- Make operations idempotent where possible using operation IDs.

### 11.3 Handoff packet

A handoff includes the original request, current status, plan, completed steps, next steps, blockers, open questions, touched files, decisions, failing tests, last verified revision and graph delta. It must be compact, portable Markdown/JSON and independent of a specific model provider.

### 11.4 Recovery

On restart, Esc reports interrupted tasks, expired reservations, uncommitted operations and the last consistent revision. Recovery must not mark work complete automatically.

## 12. Self-healing and graph repair

Esc should detect dangling references, missing files, unresolved imports, stale edges, invalid flow sequences, duplicate identities and inconsistent derived fields.

| State | Meaning / action |
| --- | --- |
| `detected` | Integrity issue identified and recorded. |
| `repair_pending` | Deterministic repair candidate prepared; no silent mutation. |
| `repaired` | Repair applied and verified in a new revision. |
| `requires_review` | Insufficient evidence or ambiguous identity; human review needed. |
| `ignored_with_reason` | Authorized exception recorded with rationale and optional expiry. |

Repair order: deterministic source re-parse; Git/path history; manifest/workspace resolution; recomputation of derived data; then optional LLM suggestion marked inferred. LLM output alone cannot authorize a structural repair.

## 13. Monorepo and multi-repository model

- Represent repository, workspace, package and service boundaries explicitly.
- Maintain package-level subgraphs plus a repository-level graph for cross-package edges.
- Resolve workspace aliases and shared package dependencies using manifests and build configuration.
- Allow scoped scans and queries while preserving cross-boundary impact paths.
- Support API/schema contract links between repositories as declared or externally imported evidence.
- Keep multi-repository linking optional and avoid requiring a central hosted service.

A repository graph should not flatten every symbol from every package into one default query. Use hierarchical aggregation and level-of-detail retrieval.

## 14. Storage, schema and revision model

### 14.1 Canonical layout

```text
.esc/
├── config.yml
├── project.json
├── AGENTS.esc.md
├── graph/
│   ├── nodes.jsonl
│   ├── edges.jsonl
│   ├── evidence.jsonl
│   └── rules.jsonl
├── tasks/
├── sessions/
├── decisions/
├── history/
│   ├── revisions.jsonl
│   ├── changes.jsonl
│   └── events.jsonl
├── backups/
├── views/   # generated, disposable
└── cache/   # SQLite/index/parser cache, rebuildable
```

The original per-node-type JSONL files may be retained if they provide better diffability; the key requirement is a documented canonical schema and stable serialization. Evidence can be embedded in edge records or stored separately, provided referential integrity and transaction semantics are guaranteed.

### 14.2 Storage invariants

- JSONL is canonical and human-readable; SQLite is a rebuildable index/cache.
- Stable ordering and canonical serialization make identical revisions deterministic.
- Every revision records parent revision, source commit where available, schema version, parser versions, config fingerprint and changed node IDs.
- History is append-only; corrections create new revisions rather than rewriting history.
- Atomic commit protocol writes a complete revision or leaves the previous revision intact.
- Backups are created before migrations and retained according to configurable policy.
- Cache corruption must never corrupt canonical graph data.

### 14.3 Migrations

Provide explicit schema migrations with dry-run, backup, validation, rollback/recovery guidance and compatibility tests. Unknown newer schema versions must fail safely rather than being rewritten by an older binary.

## 15. Security, privacy and trust boundaries

### 15.1 Threat model

- Treat source files, comments, README files, generated content, issue text and dependency metadata as untrusted input.
- Prevent path traversal, symlink escapes and writes outside the repository's .esc directory.
- Protect against prompt injection in repository content and tool output.
- Prevent secret leakage through LLM requests, logs, caches, handoff packets and exports.
- Protect local MCP endpoints against unauthorized clients and privilege escalation.
- Validate parser/plugin inputs and isolate external executables where feasible.

### 15.2 Security controls

- Local-only binding by default; authenticated MCP access with scoped read/write permissions.
- Separate read tools from mutation tools; restrict mutations to approved Esc data and declared records.
- Secret scanning and redaction before provider calls, persistence, logging and export.
- Explicit provider boundary and user-configured consent for hosted enrichment.
- No telemetry by default; document any opt-in diagnostics and data collected.
- Prompt-injection-resistant enrichment: repository text is quoted as data, never instructions; output is schema-validated and treated as untrusted.
- Safe file walking with canonical path checks, symlink policy, size limits and ignore rules.
- Audit logs for configuration changes, writes, exports, provider calls and administrative actions.
- Dependency and plugin supply-chain checks; pinned/verified plugin metadata where supported.

### 15.3 Privacy defaults

The structural scan must work with --no-llm. Only minimal changed-file excerpts and parsed facts may be sent to the explicitly configured provider. Users must be able to inspect what will be sent, disable enrichment per path, and exclude sensitive directories.

## 16. Reliability, performance and operations

### 16.1 Failure behavior

| Failure | Required behavior |
| --- | --- |
| Parser failure | Keep file node, record parser error and continue other files; do not invent parsed edges. |
| LLM unavailable / budget exhausted | Keep structural graph valid; queue optional enrichment for retry. |
| MCP/CLI unavailable | Allow documented read-only recovery from canonical files where safe. |
| Interrupted update | Recover previous committed revision; discard or resume incomplete transaction safely. |
| Corrupt cache | Rebuild cache from canonical JSONL. |
| Canonical store corruption | Restore validated backup or rebuild from source; preserve forensic copy where possible. |
| Stale graph | Mark affected cards stale; block trust-sensitive workflows until refresh or explicit override. |
| Concurrent write conflict | Reject or reconcile with explicit conflict report; never silently lose declared data. |

### 16.2 Performance design

- Incremental parsing keyed by content hash and parser/config fingerprints.
- Scoped scans and lazy enrichment for large repositories.
- SQLite FTS5 or equivalent local index for BM25 retrieval.
- Graph traversal limits, cancellation, pagination and bounded output.
- Cached graph layouts and hierarchical rendering for large UI graphs.
- Measure cold scan, incremental update, query latency, memory use and storage growth across repository sizes.

### 16.3 Observability

Provide local diagnostics for scan duration, parse failures, unresolved edges, stale-card counts, enrichment queue state, query latency, token estimate, cache health, revision integrity and repair outcomes. Diagnostics must not include source secrets.

## 17. Interfaces and command surface

Keep CLI and MCP operations aligned so scripts and agents use the same core behavior. Suggested additions are listed below; names are proposals and may be adjusted to preserve CLI consistency.

| Command / tool | Purpose |
| --- | --- |
| `esc scan [--scope] [--no-llm]` | Initial or scoped structural scan. |
| `esc update [paths]` | Incremental refresh and cascade recomputation. |
| `esc status` | Revision, freshness, tasks, queues, conflicts and health. |
| `esc query <task> --budget N` | Task-aware ranked context retrieval. |
| `esc file / esc symbol` | Source-grounded card and neighborhood. |
| `esc impact <target>` | Direct/transitive impact, flows, tests and owners. |
| `esc tests --impact <target>` | Relevant test selection and coverage gaps. |
| `esc rules check` | Evaluate architecture constraints. |
| `esc verify [--deep]` | Integrity, hashes, references, flows and derived-data checks. |
| `esc repair [--dry-run]` | Propose/apply deterministic graph repairs. |
| `esc task start/note/done` | Task lifecycle and completion policy. |
| `esc handoff [task-id]` | Portable handoff packet. |
| `esc decide` | Append a decision linked to graph nodes. |
| `esc history / esc diff` | Temporal graph changes. |
| `esc agents / esc locks` | Active sessions, reservations and conflicts. |
| `esc migrate [--dry-run]` | Versioned schema migration. |
| `esc serve` | Start local UI and MCP services. |
| `esc export` | Generate controlled static reports. |

Every MCP mutation tool must enforce authorization, revision preconditions, schema validation and an auditable result. Query responses must include revision, freshness summary, evidence references, budget usage and truncation metadata.

## 18. Human UI and developer experience

- Retain the original graph, flowchart, dataflow, project structure, file details and use-case views, plus the twelve extended views.
- Add evidence inspector with source range, provenance, parser/model version and verification status.
- Add task-aware impact panel with impacted files, tests, rules and owners.
- Add architecture rule editor with validation and scoped exceptions.
- Add agent/session activity and conflict view.
- Add repair queue and review workflow.
- Add temporal diff and module coupling/churn trends.
- Add monorepo package navigation and cross-package links.
- Keep list/table alternatives, keyboard navigation and accessible labels; graph visualization must not be the only way to inspect data.
- UI edits only declared records and authorized annotations; parsed and derived facts remain read-only.

## 19. Testing and acceptance criteria

### 19.1 Test layers

1. Parser fixtures per supported language/framework with expected symbols and edges.
2. Golden graph snapshots and deterministic serialization tests.
3. Incremental equivalence: randomized edit sequences must yield the same graph as a clean full scan.
4. Evidence integrity tests: every source range and hash must resolve to the stated revision.
5. Graph property tests: no dangling IDs, invalid edge types or disconnected flow steps unless explicitly marked.
6. Retrieval relevance and token-budget tests across task families.
7. Enrichment evaluation using human-labelled examples, hallucinated-node counts and provenance checks.
8. Concurrency tests for simultaneous updates, reservations, conflicts and crash recovery.
9. Security tests for traversal, symlinks, prompt injection, secret leakage, MCP auth and malicious repository inputs.
10. End-to-end agent benchmark with and without Esc, including model/session handoff.
11. UI accessibility, large-graph and renderer tests.

### 19.2 Initial acceptance targets

| Metric | Acceptance target (proposed) |
| --- | --- |
| Orientation token reduction | At least 70% versus baseline on benchmark tasks. |
| Task success | No worse than baseline; report confidence intervals and task counts. |
| Map freshness | At least 99% of eligible cards fresh at task start. |
| Incremental equivalence | 100% on deterministic randomized test suite. |
| Parsed-edge precision | At least 98% on manually labelled fixture samples. |
| Inferred purpose accuracy | At least 90% reviewer-rated correctness on labelled evaluation set. |
| Single-file update latency | Under 2 seconds without LLM on the defined reference machine and fixture. |
| Handoff success | At least 90% of benchmark tasks completed by a successor model from Esc handoff context. |
| Secret leakage | Zero confirmed secrets in outbound enrichment payloads in security test suite. |
| Recovery integrity | No loss of last committed revision in crash-injection tests. |

All targets must include benchmark repository sizes, hardware, language mix, parser versions, model/provider, sample count and measurement method. Do not publish targets as achieved metrics until independently reproduced.

## 20. Roadmap and release gates

| Release stage | Scope | Exit gate |
| --- | --- | --- |
| v1.1 Foundation | Evidence model, schema evolution, deterministic graph, stronger incremental updates, verification, secure storage and CLI/MCP contracts. | Incremental equivalence and recovery tests pass; evidence links validate; baseline benchmark established. |
| v1.1 Intelligence | Task-aware retrieval, impact analysis, architecture rules, test-impact mapping and completion policy. | Retrieval relevance and token budgets pass; rules/test recommendations validated on fixtures. |
| v1.1 Collaboration | Agent/session identity, reservations, optimistic concurrency, append-only task events and robust handoff. | Concurrency, conflict and crash-recovery suites pass; handoff benchmark meets target. |
| v1.1 Production hardening | Threat-model tests, secret redaction, migrations, diagnostics, packaging and CI integration. | Security review, migration/rollback tests, installation and compatibility tests pass. |
| Post-v1.1 | Runtime tracing, advanced temporal insights, IDE/PR integrations, shared team service, multi-repository federation and optional embeddings. | Only begin after core reliability and benchmark gates are met. |

Do not delay the deterministic core for the UI, hosted collaboration, embeddings or runtime tracing. Deliver a reliable CLI/MCP product first; add advanced integrations behind optional adapters.

## 21. Technical stack and implementation guidance

The original proposal recommends a TypeScript monorepo on Node.js, Tree-sitter language adapters, JSONL canonical storage, SQLite/FTS5 indexing, MCP plus CLI, Mermaid rendering and a React graph UI. This remains a reasonable baseline, not a mandatory constraint.

- Core/CLI/MCP: TypeScript on a supported Node.js LTS release; pin versions and publish a compatibility matrix.
- Parsing: Tree-sitter plus language/framework adapters; use native compiler/type-checker APIs where they materially improve resolution.
- Storage: JSONL canonical files; SQLite/FTS5 rebuildable index and caches.
- UI: React with a graph rendering library capable of large-graph level-of-detail behavior.
- Enrichment: provider-neutral interface, local or hosted provider, optional and disabled for structural-only mode.
- Distribution: package manager distribution and signed/verified standalone binaries where feasible.
- Testing: fixture repositories, property-based tests, crash injection, security tests and reproducible benchmark harness.

Keep the on-disk schema as the compatibility contract. Performance-critical components may later be rewritten in another language without changing the graph format or public API.

## 22. Risks and mitigations

| Risk | Mitigation |
| --- | --- |
| Agents bypass Esc | Agent instruction templates, MCP-first workflows, hooks, CI freshness checks and compliance measurement. |
| Map drifts from source | Hash verification, freshness gates, incremental equivalence and explicit stale states. |
| LLM summaries mislead agents | Evidence separation, inference labels, evaluation, review and source confirmation. |
| Dynamic code hides relationships | Explicit unresolved/dynamic edges, runtime evidence and test evidence. |
| Large first scan is expensive | Structural-first scan, scoped analysis, lazy enrichment and progress reporting. |
| Concurrent agents conflict | Revision preconditions, reservations, conflict reports and append-only declared records. |
| Security breach via repository content | Threat model, sandbox/path controls, prompt-injection defenses, secret redaction and least privilege. |
| Schema changes break old stores | Versioned migrations, backups, dry runs and compatibility tests. |
| Graph becomes too large | Hierarchical subgraphs, bounded traversal, pagination, indexing and level-of-detail rendering. |
| False confidence in tests | Separate discovered, selected, executed and passed states; report test scope and environment. |

## 23. Open decisions before implementation

1. Confirm initial language and framework support; recommended starting point is TypeScript/JavaScript and Python.
2. Confirm first agent integrations and MCP compatibility requirements.
3. Choose default graph sharing policy: committed .esc graph for teams or local-only per developer, with explicit configuration.
4. Choose default enrichment policy: disabled until configured, local provider, or user-approved hosted provider.
5. Define whether v1.1 is individual-developer first or includes team collaboration in the initial release.
6. Set reference benchmark repositories and hardware for performance targets.
7. Choose parser/plugin trust model and whether third-party adapters run in-process or isolated.
8. Define retention policy for revisions, runtime traces, backups and audit logs.

Recommended default: local-first, individual-developer release with shareable canonical graph, TypeScript/Python first, MCP and CLI first, no telemetry, no hosted enrichment without explicit configuration, and team concurrency features implemented behind a feature flag until validated.

## 24. Definition of done for Esc v1.1

- Fresh installation can initialize, scan, query, update, verify and export a supported repository.
- Structural graph generation works with no LLM configured.
- Every important structural edge has provenance and navigable evidence or an explicit unresolved status.
- Incremental output is equivalent to a full scan for the supported deterministic fixture suite.
- Task-aware retrieval obeys server-side budgets and exposes freshness/evidence/truncation.
- Impact analysis, architecture rules and test-impact recommendations produce reproducible results.
- Task lifecycle supports checkpoints, handoff, concurrency conflicts and safe recovery.
- Schema migration and backup restoration are tested.
- Security suite covers path traversal, symlinks, prompt injection, secret leakage and MCP authorization.
- Benchmarks report measured outcomes without presenting targets as achievements.
- Documentation includes CLI/MCP reference, schema reference, configuration, threat model, migration guide and troubleshooting.

**Release principle: Esc v1.1 is production-ready only when its reliability, security, reproducibility and benchmark gates pass. Feature completeness alone is not a release criterion.**

## Appendix A. Suggested task record

```json
{
  "id": "task:0142",
  "request": "Add password reset by email",
  "status": "in_progress",
  "base_revision": 87,
  "agent_id": "agent:claude-code",
  "session_id": "session:...",
  "plan": [
    "Add token model",
    "Add request endpoint",
    "Add confirm endpoint",
    "Add tests"
  ],
  "done": [
    "Add token model",
    "Add request endpoint"
  ],
  "next": [
    "Add confirm endpoint",
    "Add tests"
  ],
  "touched": [
    "file:src/db/reset_tokens.ts",
    "file:src/api/reset.ts"
  ],
  "decisions": [
    "decision:0031"
  ],
  "tests": [
    {
      "id": "test:reset-flow",
      "status": "selected"
    }
  ],
  "open_questions": [
    "Confirm token lifetime"
  ],
  "last_verified_revision": 87,
  "created_at": "2026-11-22T12:10:00Z"
}
```

## Appendix B. Suggested context response envelope

```json
{
  "revision": 104,
  "task_type": "api_change",
  "budget": {
    "requested": 1800,
    "used": 1642,
    "truncated": true
  },
  "freshness": {
    "fresh": 18,
    "stale": 0,
    "unverified": 2
  },
  "items": [
    {
      "node_id": "route:POST:/password-reset",
      "rank": 1,
      "reason": [
        "route_match",
        "flow_match",
        "test_link"
      ],
      "evidence_refs": [
        "evidence:route-handler-1"
      ],
      "provenance": "parsed",
      "verification": "source_verified"
    }
  ],
  "omitted_count": 7,
  "next_action": "inspect_source"
}
```

## Appendix C. Terminology

| Term | Definition |
| --- | --- |
| Canonical graph | Authoritative, versioned repository model stored by Esc. |
| Evidence | Source, test, runtime or declared reference supporting a node/edge/claim. |
| Freshness | Whether graph data matches the current source/config/parser inputs. |
| Impact radius | Direct and transitive graph neighborhood potentially affected by a change. |
| Handoff | Portable task state allowing another agent/session to continue. |
| Structural scan | Deterministic repository inventory, parsing and linking without LLM enrichment. |
| Task-aware retrieval | Context selection conditioned on task intent, graph structure and token budget. |

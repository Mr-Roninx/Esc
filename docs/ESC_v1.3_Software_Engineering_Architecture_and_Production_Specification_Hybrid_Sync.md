---
title: "ESC v1.3 — Software Engineering Architecture & Production Specification"
version: "1.3.0-proposed"
revision_profile: "hybrid-live-sync-default"
revision_status: "Design addendum integrated; not implemented or benchmarked"
date: "2026-11-23"
status: "Target design — not an implementation or achieved benchmark"
source_baseline: "ESC v1.0 → v1.2 Unified Architecture & Production Specification (2026-11-22)"
audience: ["product architects", "engineering leads", "implementers", "security", "SRE", "QA", "coding-agent integrators"]
---

# ESC v1.3 — Software Engineering Architecture & Production Specification

**Persistent, evidence-backed software-system intelligence for coding agents**  
**Design baseline:** ESC v1.0 → v1.2 (22 November 2026)  
**Proposed revision:** v1.3 with Hybrid Live Sync decision (23 November 2026)  
**Document class:** System/software architecture specification, implementation design, and production release contract  
**Selected sync profile:** Hybrid Live Sync (default; watcher activation and agent integration are explicit)

> **Status and interpretation.** This is a **proposed v1.3 design** built from the supplied ESC v1.0–v1.2 specification. It is **not evidence that ESC v1.3 exists or that its targets are met**. The earlier product vision, local-first architecture, canonical JSONL, rebuildable SQLite, evidence classes, full-stack domains, and task/agent continuity remain the baseline. Newly selected technologies, interfaces, algorithms, data layouts, limits, and gates are **v1.3 design decisions or proposals** that require implementation validation. **MUST** = required to claim conformance; **SHOULD** = preferred with documented exception; **MAY** = optional. Examples are illustrative contracts, not tested production code.

## Contents

<!-- toc:start -->
- [0. Executive architecture decision](#0-executive-architecture-decision)
- [1. Scope, assumptions, and system context](#1-scope-assumptions-and-system-context)
- [2. Requirements engineering and acceptance traceability](#2-requirements-engineering-and-acceptance-traceability)
- [3. Architectural principles and trade-off decisions](#3-architectural-principles-and-trade-off-decisions)
- [4. Architecture views (C4-style, logical and runtime)](#4-architecture-views-c4-style-logical-and-runtime)
- [5. Domain decomposition, ownership, and contracts](#5-domain-decomposition-ownership-and-contracts)
- [6. Canonical graph and evidence domain model](#6-canonical-graph-and-evidence-domain-model)
- [7. Storage architecture and canonical on-disk contract](#7-storage-architecture-and-canonical-on-disk-contract)
- [8. Transaction protocol, consistency, concurrency, and recovery](#8-transaction-protocol-consistency-concurrency-and-recovery)
- [9. Extraction subsystem, adapters, and capability levels](#9-extraction-subsystem-adapters-and-capability-levels)
- [10. Incremental updates, consistency, and graph repair](#10-incremental-updates-consistency-and-graph-repair)
- [11. Task-aware retrieval and token economy](#11-task-aware-retrieval-and-token-economy)
- [12. Impact analysis, rule evaluation, and verification planning](#12-impact-analysis-rule-evaluation-and-verification-planning)
- [13. Task orchestration, multi-agent coordination, and handoff](#13-task-orchestration-multi-agent-coordination-and-handoff)
- [14. Declared, deployed, observed, and temporal production reality](#14-declared-deployed-observed-and-temporal-production-reality)
- [15. Security and privacy engineering](#15-security-and-privacy-engineering)
- [16. System interfaces and ports](#16-system-interfaces-and-ports)
- [17. CLI, MCP, HTTP, and UI-facing API contracts](#17-cli-mcp-http-and-ui-facing-api-contracts)
- [18. Performance, scale limits, and capacity engineering](#18-performance-scale-limits-and-capacity-engineering)
- [19. Reliability, operability, and local observability](#19-reliability-operability-and-local-observability)
- [20. Engineering implementation and codebase organization](#20-engineering-implementation-and-codebase-organization)
- [21. Verification strategy and release-grade test design](#21-verification-strategy-and-release-grade-test-design)
- [22. Migration, backward compatibility, and release operations](#22-migration-backward-compatibility-and-release-operations)
- [23. Phased delivery roadmap and exit gates](#23-phased-delivery-roadmap-and-exit-gates)
- [24. Risks, failure modes, and design mitigations](#24-risks-failure-modes-and-design-mitigations)
- [25. Open architecture decisions requiring approval](#25-open-architecture-decisions-requiring-approval)
- [26. Definition of done — ESC v1.3](#26-definition-of-done-esc-v13)
- [Appendix A. Reference DTO and schema-contract examples](#appendix-a-reference-dto-and-schema-contract-examples)
- [Appendix B. Worked end-to-end example: authentication contract change](#appendix-b-worked-end-to-end-example-authentication-contract-change)
- [Appendix C. Failure-injection plan for the canonical store](#appendix-c-failure-injection-plan-for-the-canonical-store)
- [Appendix D. Configuration example](#appendix-d-configuration-example)
- [Appendix E. Architecture decision template](#appendix-e-architecture-decision-template)
- [Appendix F. v1.2-to-v1.3 requirement continuity map](#appendix-f-v12-to-v13-requirement-continuity-map)
- [Appendix G. Glossary and external engineering references](#appendix-g-glossary-and-external-engineering-references)
- [Appendix H. Hybrid Live Sync: normative integration examples and acceptance fixtures](#appendix-h-hybrid-live-sync-normative-integration-examples-and-acceptance-fixtures)
- [Final architectural position](#final-architectural-position)
<!-- toc:end -->

## 0. Executive architecture decision

ESC v1.3 converts the broad v1.2 vision into a buildable, testable **modular-monolith architecture with explicit contracts**. One locally hosted core owns the canonical versioned graph, task events, evidence, and transactions; domain adapters and integration workers add data through validated commands; CLI, MCP, API, and UI are thin interfaces to the same application services. A future team service may be introduced without redefining core graph records.

**The v1.3 engineering delta** is: requirements with acceptance traceability; bounded contexts and dependency rules; a consistent claim/evidence schema; crash-safe JSONL revision commits; branch/snapshot isolation; unambiguous API and error semantics; deterministic retrieval and impact contracts; explicit trust and authorization boundaries; observability and disaster recovery; a realistic adapter coverage matrix; and release gates tied to automated evidence.

| Version | Preserved contribution | v1.3 consequence |
| --- | --- | --- |
| v1.0 | Repository graph, AST extraction, agent task memory, incremental updates, CLI/MCP, JSONL + SQLite | Remains the portable base model and local workflow. |
| v1.1 | Evidence, constraints, test intelligence, handoff, repair, concurrency, security, recovery | Becomes enforceable invariants, policies, state machines, and tests. |
| v1.2 | Frontend-to-production domain graph, declared/deployed/observed separation, cross-stack impact | Becomes a capability-graded adapter system with explicit environmental and temporal semantics. |
| **v1.3** | **Software engineering rigor** | **Component/API contracts, storage transaction protocol, security architecture, verification matrix, migration plan, supportable release profile, and default Hybrid Live Sync.** |

### 0.1 Essential design choices

1. **One authoritative data model, one mutation authority.** Only `GraphTransactionService` commits canonical graph or task/event state.
2. **Modular monolith for the local release.** Compile-time module boundaries; no network microservices required for correctness.
3. **Immutable, revision-addressed JSONL plus atomic HEAD.** SQLite, FTS, traversal indexes, and HTML/Mermaid remain rebuildable projections.
4. **Claims and evidence are separate records.** A source declaration, a successful deployment, and a runtime observation may disagree without overwriting each other.
5. **Deterministic facts are never invented by an LLM.** Semantic enrichment produces `inferred` claims only.
6. **Task-aware retrieval is a query service, not a context dump.** Explicit scope, budget, freshness, omissions, and source references.
7. **Local security is not optional.** All repository text is untrusted; secret boundaries, path controls, tool authorization, and no-network defaults are enforced.
8. **Breadth is staged.** v1.3 may describe every v1.2 domain, but a release must explicitly declare which capability levels it actually supports.
9. **Hybrid Live Sync is the default policy (ADR-013/014).** ESC detects changes and refreshes verified structure locally; semantic requests are batched at task checkpoints/completion through the user's *explicitly connected* agent, never a mandatory ESC-owned LLM.
10. **No implicit agent control.** A local terminal installation does not provide permission or an API to invoke arbitrary installed models. A supported, authenticated agent hook/extension/polling protocol is required; otherwise requests remain queued and offline structural sync continues.

---

## 1. Scope, assumptions, and system context

### 1.1 Problem and outcomes

Coding agents repeatedly rediscover repository structure, lose durable decisions between sessions, miss cross-stack impacts, and overconsume context tokens. Repository artifacts also cannot by themselves prove current deployments or runtime behavior. ESC provides a persistent, source-grounded understanding of a system while keeping claims narrow, attributable, and timely.

**Primary outcomes:** faster orientation, fewer missed dependencies, reproducible structural maps, explainable change impact, verifiable test recommendations, portable handoffs, and safe analysis of declared/deployed/observed differences. **Hybrid Live Sync** adds file/Git-aware automated structural refresh and opportunistic semantic enrichment supplied by a consenting user-owned coding agent. The inherited **≥70% reduction in orientation tokens without reduced task success** is a *benchmark hypothesis*, not an achieved value.

### 1.2 Explicit non-goals

ESC **does not** autonomously change application code, replace code search or source inspection, run arbitrary repository scripts by default, prove correctness from green tests, infer production truth from IaC, require a hosted service, store raw secrets, or make cross-repository/team synchronization mandatory. It is not a full observability, deployment, policy, or incident-management platform.

### 1.3 Actors and trust boundaries

| Actor | Role | Permitted operations by default |
| --- | --- | --- |
| Local developer | Project administrator and user | Initialize, scan/query, review changes, opt in to integrations. |
| Coding-agent client | Task consumer/producer | Query scoped context; write task notes and approved declarations with proper scope. |
| CI runner | Verification principal | Read/verify, publish signed or authenticated CI evidence; cannot silently change decisions. |
| Integration connector | External evidence importer | Ingest scoped deployment/test/runtime evidence with environment and source identity. |
| Adapter process | Parser/extractor | Read approved artifacts, emit proposed facts; cannot commit canonical records. |
| Human reviewer | Governance authority | Approve annotations, architectural exceptions, repairs, and sensitive connector access. |

### 1.4 Context diagram

```mermaid
flowchart LR
  Dev[Developer] --> CLI[ESC CLI / Local UI]
  Agent[Coding agent] --> MCP[ESC MCP adapter]
  CI[CI runner] --> ING[Scoped evidence ingestion]
  Source[(Repository / worktree)] --> Core[ESC local core]
  CLI --> Core
  MCP --> Core
  ING --> Core
  Core --> Source
  Core --> Data[(Versioned JSONL + local indexes)]
  Ext[Optional: deployment, OTel, security systems] -. opt-in .-> ING
  LLM[Optional local/hosted LLM] -. redacted inferred enrichment .-> Core
```

Solid lines are required local-system paths; dashed lines are optional connections with explicit approval. **No data exits the host by default.**

### 1.5 Delivery assumptions

- Default installation runs on a developer workstation or a single CI job with local, POSIX-like or equivalent filesystem semantics; tested filesystem support is documented.
- Node.js LTS with TypeScript is the proposed first implementation language, preserving the prior design's baseline. No exact Node release is mandated until the compatibility matrix is validated.
- TypeScript/JavaScript and Python structural analysis are the initial *candidate* language priorities; support for each is released only upon passing fixtures.
- Optional remote evidence connectors are **read-only against their source systems** unless a separately approved capability explicitly authorizes more.
- A shared network filesystem or multi-host writer cannot rely solely on local file locks and is **unsupported** until a dedicated coordination/storage backend exists.

---

## 2. Requirements engineering and acceptance traceability

### 2.1 Functional requirements

| ID | Requirement | Priority | Test / evidence |
| --- | --- | --- | --- |
| FR-01 | Initialize and inspect a repository without any LLM or network integration. | P0 | `init/scan --no-llm` air-gapped E2E. |
| FR-02 | Extract typed facts with stable IDs, source ranges, hashes, parser versions, and explicit unsupported states. | P0 | Golden parser/adapter fixture tests. |
| FR-03 | Commit graph changes atomically; allow revision-pinned readers and deterministic replay. | P0 | Crash-injection, checksum, replay equivalence. |
| FR-04 | Incrementally re-evaluate changed artifacts and invalidated dependents. | P0 | Random-edit incremental vs clean full scan. |
| FR-05 | Return ranked, scoped context under a server-enforced token budget. | P0 | Budget, relevance, repeatability tests. |
| FR-06 | Explain graph evidence, uncertainty, freshness, and unresolved references. | P0 | Evidence locator and stale-card contract tests. |
| FR-07 | Calculate directionally correct source/contract/data/deployment/test impact. | P1 | Graph fixtures with expected paths and reasons. |
| FR-08 | Enforce declared architecture policies, with deterministic blocking conditions only. | P1 | Rule golden fixtures and exception expiry tests. |
| FR-09 | Recommend tests and distinguish discovered, selected, executed, passed, failed, skipped, and unknown. | P1 | Test ingestion and misclassification negative tests. |
| FR-10 | Persist tasks, checkpoints, decisions, reviews, and compact handoff packages across model changes. | P1 | Restart and successor-agent benchmark. |
| FR-11 | Reject conflicting graph writes; support advisory leases and fencing for task work. | P1 | Concurrent writer and expired lease tests. |
| FR-12 | Model frontend, backend, data, APIs, delivery, platform, security, and production using graded adapter capabilities. | P1/P2 | Per-domain coverage matrix and fixtures. |
| FR-13 | Distinguish declared, deployed, and observed facts by time and environment. | P1 | Conflicting-realities fixtures. |
| FR-14 | Verify/repair corrupt indexes, dangling references, stale edges, and incomplete transactions safely. | P0/P1 | Fault injection and dry-run repair tests. |
| FR-15 | Expose consistent CLI, MCP, and structured local API semantics. | P0/P1 | Cross-transport contract test suite. |
| FR-16 | Migrate v1.0–v1.2 records without losing task/decision history or provenance. | P0 | Golden migration and rollback fixtures. |
| FR-17 | Default sync policy to `hybrid`; detect repository save/add/delete/rename and Git boundary changes with filesystem events plus hash reconciliation. | P0/P1 | Watcher event, branch/worktree, dropped-event and cold-start fixture suite. |
| FR-18 | Refresh structural graph independently of agents/LLMs; never block watcher progress on semantic enrichment. | P0 | Offline watcher-to-HEAD E2E with absent agent. |
| FR-19 | Batch change sets and request optional semantic updates from an explicitly attached current agent only at completion/checkpoint or policy-approved high-impact boundary. | P1 | Debounce, hook/capability handshake, agent-unavailable and budget tests. |
| FR-20 | Validate agent reports as untrusted, typed, revision-bound inferred/agent-reported claims; never silently promote their assertions into verified source facts or human decisions. | P0/P1 | Malicious/hallucinated assessment, stale-revision and evidence integrity tests. |
| FR-21 | Persist and recover outstanding enrichment requests, suppress duplicate submissions, and surface pending/degraded states without falsely marking tasks complete. | P1 | Restart, outage, retry, idempotency and user-visible queue tests. |
| FR-22 | Support multi-worktree, multi-agent and external human edits with source-context isolation and scope-based authorization. | P1 | Concurrent agent, checkout, external editor and scope-leak tests. |

### 2.2 Quality attributes / non-functional requirements

| ID | Quality attribute | Enforceable expectation | How measured |
| --- | --- | --- | --- |
| NFR-01 | Integrity | No partially visible committed revision; hashes and references validate. | Crash-injection matrix, `esc verify --deep`. |
| NFR-02 | Determinism | Same inputs, versions, policy, and revision yield identical normalized graph and query results. | Byte-level golden tests, ignoring non-semantic event timestamps where specified. |
| NFR-03 | Security | No implicit external transmission, traversal escape, unapproved mutation, or secret payload leak. | Threat-model tests and outbound payload inspection. |
| NFR-04 | Portability | Canonical files remain usable without a hosted database or provider. | Air-gapped restore on reference environments. |
| NFR-05 | Availability | The last valid snapshot stays queryable when parser, enrichment, or cache fails. | Failure injection; stale state exposed. |
| NFR-06 | Interoperability | Schema/API versions explicit, unknown newer versions fail safely. | Compatibility matrix and downgrade tests. |
| NFR-07 | Efficiency | Bounded work, memory, query expansion, response size, and retention. | Small/medium/large repository benchmarks. |
| NFR-08 | Explainability | Every high-impact output includes evidence and uncertainty, not just a score. | Contract assertions and review audits. |
| NFR-09 | Accessibility | Graph UI has keyboard navigable table/text alternatives. | Automated and manual a11y acceptance. |
| NFR-10 | Recoverability | Tested restore path for canonical store, schema and caches. | Restore rehearsals and recovery-time reports. |
| NFR-11 | Low-cost operation | Default mode requires zero ESC-owned LLM calls; agent enrichment is optional, batched, bounded, and auditable. | Mock egress capture and token/call accounting. |
| NFR-12 | Change completeness | Dropped/duplicated watcher events must converge on current authorized source state following hash-based reconciliation. | Randomized drop/reorder and crash/restart tests. |
| NFR-13 | Safe interactivity | No background invocation of an agent/model without a supported authenticated integration and explicit consent. | Consent, capability and unsupported-agent tests. |

### 2.3 Requirements traceability convention

Every major development ticket MUST reference `FR-*` or `NFR-*`, affected components, test IDs, and the release gate. The roadmap in §23 defines *when* requirements are built; the verification matrix in §21 defines *how* they are accepted. A missing test, supported-platform boundary, or benchmark definition is an **open design item**, not an implied pass.

---

## 3. Architectural principles and trade-off decisions

1. **Safety and source evidence outrank convenience.** A stale but helpful answer is not presented as fresh.
2. **Canonical integrity outranks availability of derived views.** A failed index rebuild cannot mutate history.
3. **One graph schema, many adapters.** Adapters normalize claims; they do not own separate graphs.
4. **Domain truth is contextual.** Declared intent, deployed state, and observed execution coexist and can conflict.
5. **Explicit uncertainty.** Dynamic imports, ambiguous names, stale evidence, unrun tests, and unsupported extractors remain marked.
6. **Read models are disposable.** SQLite, FTS, caches, renders, and recommendation lists are projections.
7. **Pure domain logic.** Graph validation, ranking, rule evaluation, and diff computation run without network, filesystem, or model calls in unit tests.
8. **Fail closed at trust boundaries.** Deny unapproved access or schema migrations; continue safely on ordinary parser failure.
9. **Scalable modularity before distributed complexity.** Profile first; extract services only after distinct operational need.
10. **Verifiable incrementality.** Optimization may not change the normalized result relative to a defined full scan.

### 3.1 Selected architecture decision records (ADRs)

| ADR | Choice | Rejected default / reason | Revisit when |
| --- | --- | --- | --- |
| ADR-001 | TypeScript modular monolith | Microservices add transport failure and distributed transactions prematurely. | Proven multi-tenant/team workload. |
| ADR-002 | Versioned immutable JSONL as authority | SQLite-only storage weakens original portability and diffability contract. | Documented governance change. |
| ADR-003 | SQLite/FTS as rebuildable projection | A graph database is not necessary for bounded local traversal. | Measured traversal bottleneck, not guesswork. |
| ADR-004 | Claim/evidence separation | Node-level evidence alone cannot express conflicting or time-scoped facts. | None anticipated. |
| ADR-005 | Synchronous structural parse, optional async enrichment | LLM failure must not block integrity or basic retrieval. | Provider latency SLO reliably proven. |
| ADR-006 | Single writer plus revision CAS | Blind last-writer-wins loses task decisions and graph facts. | Multi-host backend selected. |
| ADR-007 | Exact identifiers + lexical retrieval before embeddings | Simpler, deterministic, local-first, and inspectable. | Relevance benchmark shows justified gap. |
| ADR-008 | No arbitrary execution in extraction | Untrusted repository scripts and build plugins are a supply-chain boundary. | Individually approved isolated runner. |
| ADR-009 | Stateless MCP transport + explicit task/checkpoint handles | Hidden transport sessions weaken reproducibility and upgrades. | MCP compatibility review. |
| ADR-010 | Release profile with capabilities | 'Full-stack support' without extraction depth is misleading. | Support matrix achieves broad L2/L3 coverage. |
| **ADR-013** | **Agent-assisted model-free core** | **No ESC-owned LLM is required; the user's existing agent may provide optional semantic assessments through explicit contracts.** | **Measurable user benefit justifies a separately consented provider integration.** |
| **ADR-014** | **Hybrid Live Sync as default** | **Watch + Git/hash reconcile; structure updates automatically; semantic assessment at checkpoint/completion or approved high-impact event.** | **Measured usability/latency and cost justify changing default.** |

ADRs MUST be stored as versioned decisions with owner, context, alternatives, rationale, impact, and revisit trigger. This table is a **recommended initial ADR register**, not a record of prior approvals.

---

## 4. Architecture views (C4-style, logical and runtime)

### 4.1 Container / major component view

```mermaid
flowchart TB
  subgraph Clients[Clients and entry points]
    CLI[CLI]
    MCP[MCP transport]
    API[Local HTTP API]
    UI[Web UI / IDE]
    CI[CI hooks]
    Agent[User coding agent / IDE hook]
  end
  subgraph App[ESC application core - same process for local edition]
    Auth[Policy / Identity / Authorization]
    Query[Query planner + retrieval]
    Impact[Impact / rules / test planner]
    Tasks[Task + decision state machine]
    Extract[Scanner + adapter orchestrator]
    Watch[Repository watcher + change journal]
    Bridge[AgentBridge + enrichment queue]
    Ingest[External evidence ingestion]
    Tx[GraphTransactionService]
    Validate[Schema + evidence validation]
  end
  subgraph Store[Persistence adapters]
    Canon[(Revision-addressed JSONL and HEAD)]
    Index[(SQLite / FTS / adjacency)]
    Cache[(Derived views)]
  end
  CLI --> Auth
  MCP --> Auth
  API --> Auth
  UI --> Auth
  CI --> Auth
  Agent --> Auth
  Auth --> Watch
  Auth --> Bridge
  Watch --> Extract
  Bridge --> Validate
  Auth --> Query
  Auth --> Impact
  Auth --> Tasks
  Auth --> Extract
  Auth --> Ingest
  Query --> Index
  Query --> Canon
  Impact --> Index
  Tasks --> Tx
  Extract --> Validate --> Tx
  Ingest --> Validate
  Ingest --> Tx
  Tx --> Canon
  Canon -. rebuild .-> Index
  Canon -. render .-> Cache
```

All arrows into `GraphTransactionService` represent **validated commands**, not direct writes. The UI, query engine, and parsers cannot modify canonical storage.

### 4.2 Engineering layers

| Layer | Example modules | Allowed dependencies |
| --- | --- | --- |
| Domain | graph model, identity rules, evidence semantics, task state, policies | Domain types and pure utility code only. |
| Application | scan/update, query, impact, tasks, ingestion, migration, recovery | Domain interfaces; no framework/runtime-specific types. |
| Ports | `GraphRepository`, `Adapter`, `EvidenceProvider`, `Clock`, `TokenCounter` | Stable interfaces and DTOs. |
| Infrastructure | JSONL transaction store, SQLite projection, parsers, HTTP, MCP, LLM/OTel connectors | Implements ports; must not leak into domain. |
| Presentation | CLI, MCP registration, API controllers, UI | Application DTOs only; no direct database or JSONL mutation. |

### 4.3 Required runtime and process isolation

The local edition SHOULD run the API/orchestrator/storage in one process while executing risky third-party adapters in bounded child processes or equivalent sandboxed workers. The UI is a separate local browser process; SQLite is embedded. A provider/telemetry adapter may use a network connection only after per-connector policy approval. Worker time, CPU, memory, output bytes, and allowed file roots are capped.

### 4.4 Update sequence

```mermaid
sequenceDiagram
  autonumber
  participant U as CLI/MCP client
  participant A as Application service
  participant P as Scanner/adapter
  participant V as Validator
  participant W as Transaction writer
  participant J as JSONL revisions
  participant I as SQLite projection
  U->>A: update(paths, expectedRevision, operationId)
  A->>P: hash, parse, resolve affected slice
  P-->>A: proposed facts + diagnostics
  A->>V: validate schemas, evidence, references, permissions
  alt invalid input
    V-->>U: typed validation error; no commit
  else valid
    A->>W: commit(delta, expectedRevision, operationId)
    W->>J: stage immutable revision + checksum
    W->>J: atomically publish HEAD
    J-->>W: committed revision
    W-->>A: committed revision
    A->>I: rebuild/update derived projection
    A-->>U: revision + freshness + projection health
  end
```

**Failure semantics:** publication of `HEAD` is the linearization point. Index failure after that point returns a **committed** revision with `projection_status=degraded`, not a false rollback claim. See §8.

### 4.5 Read/query sequence

```mermaid
sequenceDiagram
  participant C as Client
  participant Q as Query service
  participant S as Revision snapshot
  participant R as Retrieval engine
  C->>Q: query(task, filters, budget, pinnedRevision?)
  Q->>S: pin a consistent revision
  S-->>Q: revision + manifest
  Q->>R: classify, retrieve, traverse, rank, trim
  R-->>Q: candidates + evidence + omissions
  Q-->>C: deterministic context envelope and warnings
```

A read MUST never mix nodes from one revision with edges from another. Snapshot pinning is independent of concurrent commits. Consumers may request a historical or branch overlay revision explicitly.

---

## 5. Domain decomposition, ownership, and contracts

The system is a modular monolith with the following bounded contexts. **A context owns its semantics and APIs, not an independent source of truth.**

| Bounded context | Owns | Public application operations | May depend on |
| --- | --- | --- | --- |
| Repository catalog | Repo/worktree/workspace discovery, ignore policy, file fingerprints | `discover`, `getInventory`, `getChangedArtifacts` | Domain, paths, filesystem port. |
| Live sync | Watch lifecycle, persisted change batches, Git/hash reconciliation, enrichment requests and delivery state | `startWatching`, `reconcile`, `getSyncStatus`, `requestAssessment` | Catalog, extraction, coordination, authorized agent port. |
| Extraction | Adapter registry, parse plans, resolved candidate facts | `extractScope`, `resolveCandidates` | Catalog, ports; not storage internals. |
| Graph registry | Canonical node/edge/claim/evidence schemas and validation | `validateGraphDelta`, `getSnapshot` | Domain only. |
| Revision store | Serialized commit/recovery protocol and history | `commit`, `loadRevision`, `verify`, `restore` | Filesystem/clock/crypto ports. |
| Retrieval | Task classification, indexes, candidates, budgeted packets | `queryContext`, `getNode`, `tracePath` | Graph read model, token counter. |
| Change intelligence | Impact traversal, rules, test recommendations | `analyzeImpact`, `evaluateRules`, `recommendTests` | Retrieval/graph snapshot; test model. |
| Work coordination | Tasks, decisions, checkpoints, reservations, handoffs | `startTask`, `appendTaskEvent`, `completeTask`, `handoff` | Revision writer and policy checks. |
| Evidence ingestion | CI/deployment/OTel/security import and validation | `ingestEvidence`, `getConnectorStatus` | Integration ports; graph registry. |
| Projection | SQLite indexing, full text, rendered views | `rebuildIndex`, `getProjectionHealth` | Committed revisions only. |
| Governance/security | Authorization, scopes, redaction, audit, retention | `authorize`, `sanitize`, `audit`, `applyRetention` | Identity/config and append-only events. |

### 5.1 Dependency rules

- Domain packages MUST NOT import CLI, MCP, UI, SQLite, HTTP, cloud SDKs, or a concrete LLM provider.
- Application packages MUST depend on interfaces for storage, time, token counting, network, and parsing.
- Infrastructure adapters MAY depend on application/domain interfaces but MUST NOT implement business decisions in event handlers.
- Presentation packages MUST NOT import `revision-store/internal` or edit `.esc` files directly.
- Cross-context commands use typed requests and typed results. In-process events are permissible for **post-commit projections**; they cannot bypass the transaction authority.
- Cycles across context packages are build errors. Dependency restrictions SHOULD be verified in CI using a deterministic import-rule fixture.

### 5.2 Component-level contract style

Each service API MUST document: input shape; version; authentication and authorization requirements; expected revision; idempotency key; effect on canonical history; consistency behavior; possible errors; time/size limits; and evidence output. See §17 and Appendix A for concrete DTOs.

### 5.3 Domain expansion from v1.2

All existing v1.2 node/relationship families remain supported in the **schema**: repository; frontend; backend; database; API/contracts; gateway/network; infrastructure; delivery; containers/platform; security; production; verification; continuity/governance. **Schema presence is not extraction capability**. Every installed adapter reports whether it can discover, parse, resolve, validate, or observe that artifact type (see §9).

---

## 6. Canonical graph and evidence domain model

### 6.1 Entities and aggregates

| Entity / aggregate | Identity | Core constraints |
| --- | --- | --- |
| `Repository` / `Workspace` | Repo-qualified stable URI/ID | Root paths scoped; branches and worktrees are separate source contexts. |
| `Node` | `node_id`, `kind` | Stable type; no duplicate live IDs within revision/scope. |
| `Edge` | Stable edge ID over direction, type, scoped endpoints, and relation discriminator | Endpoints valid or explicitly unresolved; directed semantics; evidence references. |
| `Claim` | `claim_id` | Single proposition about node/edge/attribute; evidence-backed or explicitly inferred/declared. |
| `Evidence` | `evidence_id` | Immutable provenance, locator, checksum/digest, source/time/environment. |
| `GraphRevision` | Increasing revision number + manifest digest | Exactly one committed parent for local mainline; branch overlays use a branch base. |
| `Task` / `Decision` | Typed stable ID | Event-derived state; authorized declaration cannot be overwritten by inference. |
| `Lease` | Resource scope + monotonic fencing token | Expiry and holder recorded; stale fencing token rejected. |
| `Environment` | Project-scoped canonical ID | Deployment/observation scoped to environment and capture window. |

### 6.2 Knowledge classes: do not merge incompatible truth

| Class | Source of knowledge | Authoritative for | Limits |
| --- | --- | --- | --- |
| `parsed` | Deterministic parser/config/schema | Exactly extracted structural claim | Parser coverage, source revision. |
| `declared` | Explicit authorized user/team/API declaration | Intent and governance decision | Does not prove runtime or deployment. |
| `inferred` | LLM or heuristic | Advisory hypothesis only | Must not replace parsed facts or satisfy blocking rules alone. |
| `tested` | Test execution result | Tested case, build, and environment | A discovered test is not a passed test. |
| `deployed` | CI/CD, artifact, or control-plane record | Specific artifact/environment/time | May be rolled back or changed. |
| `observed` | Trace, metric, event, or log | Sampled behavior at a time/environment | Missing samples do not prove absence. |
| `derived` | Deterministic calculation over other claims | Result given identified inputs + algorithm | Recompute when inputs change. |

An agent-provided semantic explanation uses existing `provenance: inferred` with an additional `attribution: agent_reported` and agent/session reference; `agent_reported` is **not a new privileged knowledge class**. The corresponding report may be retained as a task event with explicit verification status.

**Evidence is associated with an assertion, not assumed to apply to the whole node.** Corroborating evidence is additive. Contradictory claims coexist with `conflicting` status and explicit timestamps; a merge engine MUST NOT silently choose one.

### 6.3 ID and edge rules

- All canonical IDs are repo-qualified and type-prefixed, e.g. `file:repo-main:src/auth/login.ts`, `symbol:repo-main:src/auth/login.ts#login`, `endpoint:repo-main:POST:/auth/login`. Canonical path encoding, case sensitivity, URL escaping, and collision handling are fixed by the schema library, **not each adapter**.
- Stable external IDs MAY be used for cloud/cluster objects only when non-secret and namespaced by provider, account alias, region, environment, and source system; do not embed credentials or raw account secrets.
- Move/rename detection writes a `supersedes`/`moved_from` lifecycle relation with Git/path-history evidence; fuzzy similarity alone cannot auto-merge IDs.
- Edge direction is defined in an `edge-types` registry. Example: `A calls B`; `test covers symbol`; `deployment deployed_to environment`. Each edge type declares valid source/target kinds and whether it participates in impact traversal.
- Unresolved edges are represented as **candidates** with reason and locator, not invented target nodes.
- A claim referencing an artifact from an older revision must identify that revision; a reference to a missing current node is either rejected or explicitly historical/unresolved.

### 6.4 Claim state and freshness

`fresh | stale | unverified | expired | conflicting | orphan | parse_error | quarantined` are explicit status labels. `fresh` for source artifacts requires matching content hash, parser/config fingerprint, and applicable revision. `fresh` for deployed/observed evidence is **relative to source-specific TTL and environment/time**, not the local Git working tree.

For a materialized claim, `valid_from` and optional `valid_to` describe the domain event interval; `observed_at` is source observation time; `ingested_at` is ESC receipt time. All timestamps use UTC RFC 3339; retain original timezone metadata where needed. Never confuse graph revision time with production event time.

### 6.5 Confidence policy

Do not assign a universal numeric correctness value to all parsed facts. `confidence` is optional and meaningful primarily for inferred/heuristic assertions; evidence type and validation status are always shown separately. Legacy v1.2 `confidence: 1.0` on parsed records is preserved in migration audit metadata rather than presented as a universal certainty guarantee.

### 6.6 Example minimal records

```jsonl
{"schema_version":"1.3.0","record_type":"node","id":"file:repo-main:src/auth/login.ts","kind":"file","repo_id":"repo-main","attributes":{"language":"typescript","path":"src/auth/login.ts","content_sha256":"sha256:..."}}
{"schema_version":"1.3.0","record_type":"edge","id":"edge:repo-main:login-reads-users","type":"reads","source":"symbol:repo-main:src/auth/login.ts#login","target":"table:repo-main:users","claim_ids":["claim:login-reads-users"]}
{"schema_version":"1.3.0","record_type":"claim","id":"claim:login-reads-users","subject_id":"edge:repo-main:login-reads-users","predicate":"edge_verified","value":true,"provenance":"parsed","verification":"source_verified","evidence_ids":["evidence:ast-login-users"],"freshness":"fresh"}
{"schema_version":"1.3.0","record_type":"evidence","id":"evidence:ast-login-users","kind":"static","method":"typescript-adapter","source":{"repo_id":"repo-main","path":"src/auth/login.ts","line_start":42,"line_end":48,"sha256":"sha256:..."},"adapter_version":"typescript-adapter@1.3.0","source_revision":"git:..."}
```

These are **valid JSONL-shaped examples**, not a claim of exhaustive schema fields. In implementation, actual hash values, schema constraints, and uniqueness must validate. See Appendix A for the contract definitions.

### 6.7 Cross-domain path example

```mermaid
flowchart LR
  UI[Frontend component] -->|calls| GW[Gateway route]
  GW -->|proxies_to| EP[API endpoint]
  EP -->|handles| H[Backend handler]
  H -->|queries| DB[DB table]
  EP -->|tested_by| CT[Contract test]
  H -->|deployed_as| WL[Workload]
  WL -->|runs_on| ENV[Environment]
  WL -->|observed_by| TR[OTel span]
```

Every link must carry a source/declared/deployed/observed evidence classification. A graph diagram is an **explainable projection**, never proof that all paths executed.

### 6.8 Relationship registry and traversal policy

The v1.2 relationship taxonomy remains supported, but v1.3 MUST supply a **versioned edge registry** with validated endpoint kinds, direction, evidence requirements, and traversal semantics. The examples below are representative rather than the full enumerated registry.

| Family / relationship | Source → target (example) | Impact traversal use | Evidence policy |
| --- | --- | --- | --- |
| `imports`, `calls`, `extends` | Importer/caller/subclass → dependency | Reverse for dependents; forward for implementation reachability. | Parsed range or explicitly unresolved. |
| `renders`, `invokes`, `handles` | UI/route/event → handler/component | Both, selected by task profile. | Framework/parser evidence; inferred paths separately marked. |
| `reads`, `writes`, `queries` | Symbol/service → table/config/store | Forward for data dependencies; reverse for impacted consumers. | AST/ORM/SQL or declared mapping. |
| `exposes`, `proxies_to`, `authenticates_with` | API/gateway → endpoint/upstream/identity control | Both for contract/gateway changes. | Contract/proxy/config evidence. |
| `provisions`, `configured_by`, `runs_on` | IaC/resource/workload → target/config/platform | Forward for deployment needs; reverse for operational dependents. | Source config or deployed control-plane record. |
| `built_by`, `released_as`, `deployed_to` | Artifact/service/release → pipeline/artifact/environment | Forward for release lineage; reverse for affected deploy paths. | CI/build/deployment run evidence. |
| `tested_by`, `covers`, `validates` | Subject/test/validation → linked subject according to registered direction | Explicit test-selection profile, never generic bidirectional BFS. | Test discovery or execution metadata with status. |
| `observed_by`, `monitored_by` | Service/route → trace/metric/alert | Operational impact only under env/time filters. | Sampled runtime evidence and time window. |
| `owned_by`, `constrained_by`, `violates` | Entity → owner/policy/violation | Governance and review paths only. | Authorized declaration or deterministic rule evaluation. |
| `touches`, `changed_by`, `supersedes` | Task/revision/new identity → subject/previous identity | History and identity continuity, not executable call paths. | Revision/task/Git history evidence. |

A relationship that appears in more than one family (for example `calls`) MUST have **one canonical edge type definition**; family membership is metadata, not an opportunity for incompatible semantics. Edge traversal is never a blanket undirected walk for impact analysis. The engine must report unsupported or dynamically unresolved paths rather than filling gaps with guesses.

---

## 7. Storage architecture and canonical on-disk contract

### 7.1 Why the storage design changes in v1.3

The v1.2 requirement is **JSONL canonical, SQLite rebuildable, append-only history**. Rewriting `nodes.jsonl`, `edges.jsonl`, `evidence.jsonl` as separate files in place risks a partially visible revision after a crash. v1.3 proposes revision-addressed immutable JSONL segments and one atomic commit pointer. This preserves the *canonical format* and makes its atomicity precise; it **changes the suggested directory layout** and therefore requires explicit migration.

### 7.2 Proposed layout

```text
.esc/
  config.yml
  project.json
  schema/
    graph-v1.3.schema.json
    task-v1.3.schema.json
  HEAD                         # atomic text pointer to committed revision manifest
  revisions/
    000000000001/
      manifest.json
      nodes.jsonl              # snapshot or content-addressed delta reference
      edges.jsonl
      claims.jsonl
      evidence.jsonl
      events.jsonl             # task/decision/revision operations
    000000000002/
      manifest.json
      delta.jsonl              # changed records and tombstones
      events.jsonl
  checkpoints/                 # immutable validated complete snapshots
  backups/                     # verified backup bundles and manifests
  cache/
    index.sqlite              # derived: safe to delete and regenerate
    parser/
  views/                       # generated HTML / Mermaid / reports
  tmp/                         # uncommitted staging (never reader-visible)
  logs/                        # sanitized local diagnostics
  sync/                        # local operational spool; NOT canonical graph
    journal.jsonl              # coalesced change metadata; replay/reconcile on start
    checkpoints.jsonl          # last completed source-snapshot fingerprints
    pending/                   # bounded pending delivery cache; canonical events authoritative
```

**Authoritative**: validated revision manifests, JSONL records, events, and `HEAD`. **Disposable**: SQLite, cache and views. `.esc/sync/` is a durable *operational spool*, not a source of graph truth: lost or corrupt watcher spool is recoverable by a fresh source/Git/hash reconciliation; queued semantic requests that must survive are recorded as canonical events through `GraphTransactionService`. Snapshots and deltas MUST use deterministic materialization rules. Retention/compaction MUST NOT delete any record needed for a retained revision, task reference, migration audit, or signed proof.

### 7.3 Revision manifest contract

```json
{
  "schema_version": "1.3.0",
  "revision": 42,
  "parent_revision": 41,
  "repo_id": "repo-main",
  "source_commit": "git:abc123",
  "scope": "main",
  "created_at": "2026-11-23T10:30:00Z",
  "operation_id": "op:7f0b...",
  "parser_fingerprint": "sha256:...",
  "config_fingerprint": "sha256:...",
  "record_files": [
    {"path": "delta.jsonl", "sha256": "sha256:...", "records": 28},
    {"path": "events.jsonl", "sha256": "sha256:...", "records": 2}
  ],
  "previous_manifest_sha256": "sha256:...",
  "integrity_algorithm": "sha256"
}
```

For stable hashes, one canonical serializer MUST be used everywhere. **RFC 8785 (JCS)** is a proposed choice for individual JSON objects, with UTF-8, LF-delimited JSONL, stable row ordering, no ambiguous number representation, and a documented null/omission policy. Test cross-language reproducibility before using content hashes as durable identifiers.

### 7.4 JSONL logical event model

A revision is represented as a deterministic sequence of **upserts, deletions (tombstones), and append-only task/decision events**. Replay is defined as `State(rev) = Apply(State(parent), Delta(rev))`; events have typed payloads, schema version, actor identity, operation ID, and sequence number. An event **never** mutates a past revision. Snapshots are immutable acceleration checkpoints, not an alternative authority.

Each graph mutation includes the entity's prior version or a create precondition. A concurrent update with mismatched base version is a conflict, not an automatic overwrite. Task events are append-only; current task state is a validated projection of its event stream. Declared decisions require explicit superseding events with authorization and reason.

### 7.5 Branches and worktrees

A **source context** is `(repo_id, branch/worktree_id, git_commit, dirty_worktree_fingerprint, adapter/config fingerprint)`. A dirty worktree MUST NOT silently replace the persisted mainline graph. A branch overlay references a base committed revision and carries branch-local deltas; cross-branch reads require explicit scope. `git checkout` and merge trigger fingerprint comparison and scoped graph refresh. Git IDs alone are insufficient for uncommitted files.

### 7.6 SQLite projection design

SQLite stores **derived** tables such as `nodes_current`, `edges_out`, `edges_in`, `claim_evidence`, `fts_symbols`, `revision_lookup`, and `task_projection`. Every SQLite database includes a `projection_revision` and a `canonical_manifest_sha256`; read paths compare these to the pinned HEAD before trusting the cache. If mismatched, rebuild or fall back to bounded canonical reads; do not silently return stale cached edges.

Use a single projection writer and WAL mode where the environment supports it. SQLite is **not** the concurrency arbiter for canonical commits; it can be deleted and rebuilt from immutable files. Index schema migrations do not change canonical schema versions.

---

## 8. Transaction protocol, consistency, concurrency, and recovery

### 8.1 Commit state machine

```mermaid
stateDiagram-v2
  [*] --> Validating
  Validating --> Rejected: invalid input or stale precondition
  Validating --> Staging: valid
  Staging --> Ready: immutable files and checksums fsynced
  Staging --> Abandoned: staging failure
  Ready --> Committed: atomic HEAD replacement
  Ready --> Abandoned: HEAD changed / CAS conflict
  Committed --> Indexed: projection rebuild succeeds
  Committed --> Degraded: projection rebuild fails
  Degraded --> Indexed: projection repair
  Rejected --> [*]
  Abandoned --> [*]
  Indexed --> [*]
```

### 8.2 Exact write protocol (single host)

1. Accept `operation_id`, actor, scope, `expected_revision`, optional `expected_entity_versions`, and typed command. Check authorization **before reading protected content**.
2. Acquire the supported OS-level **single-writer advisory lock**. Re-read `HEAD` under lock, validate expected revision and lease fencing token, and check operation-ID idempotency in canonical history.
3. Materialize the affected snapshot/delta and all append-only events. Validate JSON Schema, node/edge kinds, references, evidence locators, path policy, and sensitive-data policy.
4. Write revision files into a fresh `.esc/tmp/<operation_id>` directory using exclusive creation. Flush files and the staging directory as supported by the operating system.
5. Write a manifest with content digests, parent revision, schema/config/parser fingerprints, and operation ID; flush it; validate it from disk.
6. Publish the immutable revision directory to `.esc/revisions/<new_revision>` using a same-filesystem atomic rename, then flush its parent directory where supported.
7. **Atomically replace `.esc/HEAD`** with the new manifest reference, but only after confirming the current `HEAD` remains the expected parent under the writer lock. Flush `.esc` directory as supported.
8. Release the lock. Acknowledge **committed** with the manifest digest and revision. Rebuild SQLite/projections after commit; report degraded status separately if they fail.

**Linearization point:** durable publication of `HEAD` after underlying revision files are safely written. On file systems without the required atomic rename/durability guarantees, the write path MUST fail with `UNSUPPORTED_FILESYSTEM` or use a separately tested transactional backend. No claim of crash safety is made for arbitrary NFS/SMB/remote-sync setups.

### 8.3 Fault and recovery matrix

| Crash / failure point | Canonical visibility | Required recovery |
| --- | --- | --- |
| Before staged files finished | Old `HEAD` only | Discard or quarantine temp files. |
| After staging, before revision directory publish | Old `HEAD` only | Clean unreferenced staging directory after verification. |
| After revision directory publish, before `HEAD` | Old `HEAD` only | Quarantine unreferenced revision; never auto-adopt it. |
| After `HEAD`, before cache rebuild | New revision committed | Rebuild cache from the new manifest. |
| Cache corruption | Last valid `HEAD` remains | Drop/rebuild SQLite; keep immutable history. |
| Invalid `HEAD`/manifest digest | Consistency uncertain | Stop writes; verify backup and ancestry, restore last independently validated revision with explicit audit. |
| Parser/LLM unavailable | Existing graph remains | Preserve last valid revision; mark affected claims stale/unverified; queue optional enrich only. |
| Concurrent revision mismatch | Neither conflicting write committed | Return `REVISION_CONFLICT` with current revision and overlapping resources. |

**Backup and recovery:** Before migration and periodically per policy, create a consistent backup of `HEAD`, required revision ancestry/checkpoints, schemas, config (with secrets excluded), and manifest checksums. Verify backups by restoring into a temporary project and replaying `esc verify --deep`. Publish a tested `restore --dry-run` path and record backup retention/disk-cost choices. Repaired state is a **new revision**, not an invisible rewrite of history.

### 8.4 Concurrency and idempotency

- `expected_revision` is mandatory for every canonical mutation. A client may re-read and rebase nonconflicting parsed updates; declared records require explicit conflict resolution.
- `operation_id` is a unique idempotency key, persisted in a committed event. Repeating the same operation with the **same payload hash** returns the original result; reuse with different input returns `IDEMPOTENCY_MISMATCH`.
- Task/agent **leases** are advisory reservations with monotonic fencing tokens. `Lease(resource, holder, expires_at, fence)` changes are durable events. The write service rejects a stale fence, even if an expired agent resumes.
- Lease expiry is calculated using server-side clock and recorded timestamps; clock anomalies are logged. Lease expiry alone **does not** mean a file edit is safe to overwrite: external source control still mediates worktree conflicts.
- Multiple local reader processes may pin an immutable revision concurrently. One local writer serializes commits. Multi-host writes require a future backend with true distributed CAS and fencing.
- Events are ordered deterministically within a revision (`sequence`, then stable ID) and carry actor identity, reason, and clock-source metadata.

### 8.5 Operational recovery CLI

```bash
esc verify --deep --format json
esc repair --dry-run --scope graph
esc cache rebuild --revision HEAD
esc backup create --verify
esc backup restore --from ./backup.bundle --dry-run
esc migrate --from 1.2 --to 1.3 --dry-run
```

The above is a **proposed v1.3 command contract**. Destructive restore requires explicit confirmation and creates a forensic copy of the original corrupt store when possible.

---

## 9. Extraction subsystem, adapters, and capability levels

### 9.1 Pipeline and clean boundaries

```mermaid
flowchart LR
  D[Discover / ignore / classify] --> H[Hash and fingerprint]
  H --> S[Select adapter]
  S --> P[Parse isolated artifacts]
  P --> N[Normalize IDs and types]
  N --> R[Resolve references and ownership]
  R --> E[Attach evidence + source context]
  E --> V[Validate security and schemas]
  V --> G[Compute delta / invalidate dependents]
  G --> C[Commit revision]
  C --> X[Rebuild derived projections]
  C -. optional .-> L[Semantic enrichment queue]
  L --> Y[Review/validate inferred claims]
  Y --> C
```

The graph is useful after `commit` even when optional enrichment is disabled or unavailable. Enrichment commits are separate, policy-authorized revisions and cannot overwrite parsed claims.

### 9.2 Adapter contract

```typescript
export type CapabilityLevel = "L0" | "L1" | "L2" | "L3" | "L4";
export type EvidenceClass =
  | "parsed" | "declared" | "inferred" | "tested"
  | "deployed" | "observed" | "derived";

export interface EscAdapter {
  readonly id: string;
  readonly version: string;
  describe(): {
    artifactKinds: readonly string[];
    languages: readonly string[];
    capabilityLevel: CapabilityLevel;
    schemaVersion: string;
    deterministic: boolean;
    needsExecution: boolean;
    needsNetwork: boolean;
  };
  supports(input: Readonly<FileDescriptor>): SupportDecision;
  extract(
    input: Readonly<SourceArtifact>,
    context: Readonly<ExtractionContext>
  ): Promise<ExtractionResult>;
}

export interface ExtractionResult {
  readonly candidates: readonly ProposedRecord[];
  readonly unresolved: readonly UnresolvedReference[];
  readonly diagnostics: readonly Diagnostic[];
  readonly sourceFingerprint: string;
}
```

An adapter **proposes** graph records; the core validates and commits them. An adapter cannot call canonical storage directly. The core records adapter ID/version, source hash, file scope, extraction method, coverage limits, diagnostics, and applicable runtime policy.

### 9.3 Capability definitions

| Level | Promise | Evidence required |
| --- | --- | --- |
| L0 — Discover | Artifact found, typed, fingerprinted; cannot assert inner structure. | Path/artifact metadata. |
| L1 — Parse | Local symbols/config/schema extracted deterministically. | File range, hash, parser version. |
| L2 — Resolve | Links within/between artifacts and domains are resolved. | Referenced target locator and resolution method. |
| L3 — Validate | Contracts, policy, or compatible schema checked against rules/test fixtures. | Rule/test version and verified inputs. |
| L4 — Observe | Source entities correlated to deployed or runtime evidence. | Environment, commit/digest, event time, connector identity. |

**L4 is not a blanket guarantee that an adapter provides all earlier capabilities.** The support matrix declares each capability independently if an ingestion-only connector exists. Unsupported files remain nodes with `parse_status=unsupported`, not hallucinated edges.

### 9.4 Candidate release support matrix (not implementation status)

| Domain / artifact | Initial target | Later target | Known caveat |
| --- | --- | --- | --- |
| TypeScript/JavaScript imports/exports/symbols | P0: L1/L2 | Advanced call/flow resolution | Dynamic code is not statically complete. |
| Python modules/classes/functions/imports | P0: L1/L2 | Framework routing/ORM extensions | Dynamic imports/metaprogramming. |
| OpenAPI/JSON Schema | P0: L1/L2 | P1: L3 breaking-change diff | Runtime gateway behavior not implied. |
| SQL DDL and migrations | P0: L1 | P1: L2/L3 | Live DB introspection requires approval. |
| Frontend framework routing/components | P1: L1/L2 | Browser evidence optional | Render paths may be conditional. |
| Backend framework route/handler extraction | P1: L1/L2 | Runtime correlation optional | Dependency injection and reflection. |
| Dockerfile/Compose/Kubernetes | P1: L1/L2 | P2: L4 cluster observation | Desired state vs actual state. |
| Terraform/OpenTofu and IaC | P1: L1/L2 | Cloud state integration | Plan or manifest is not deployment proof. |
| CI workflow files | P1: L1/L2 | P1/P2: L4 run ingestion | Workflow definition is not a successful run. |
| Gateway/ingress/network configs | P1: L1/L2 | Operational route verification | Routing may vary per environment. |
| OTel traces/metrics/logs | P2: ingestion L4 | Advanced correlation | Sampled, time-limited evidence. |
| Vulnerability/security scanner results | P2: ingestion L3 | Policy graph correlation | Findings are not exploitability proof. |
| Multi-repository federation | P2 | Beyond: shared service | Separate trust/namespace boundaries. |

**Support-matrix release rule:** a feature must not be advertised as L2/L3/L4 until golden fixtures, error-state tests, and explicit version compatibility pass for the declared scope.

### 9.5 Sandbox and execution limits

Repository files, generated manifests, dependency metadata, tool output, and comments are **untrusted input**. Default extraction runs without executing repository code, package install hooks, Docker builds, IaC providers, shell scripts, or test runners. Any optional executable analyzer must be allowlisted, isolated, resource-limited, network-restricted, and logged. Path resolution MUST check repository containment after symlink normalization; ignored/sensitive paths cannot be included via indirect links.

---

## 10. Incremental updates, consistency, and graph repair

### 10.1 Change detection and invalidation

An artifact fingerprint includes **content digest + parser version + extractor policy/version + relevant config dependency digests**. File mtime is an optimization hint only. When an artifact changes, the updater computes:

1. Directly changed artifacts and deleted/renamed candidates.
2. Parser/import/config/schema dependents from the **previous known-good** graph.
3. Bounded reparse/re-resolution closure until links stabilize or a configured safety limit is reached.
4. Derived claims, reverse relationships, flow summaries, rules, test mappings, and projection entries whose dependencies changed.
5. A deterministic graph delta compared to the pinned base revision.

A closure limit hit returns `INCOMPLETE_ANALYSIS` and marks the affected neighborhood unresolved/stale; it MUST NOT report a complete update.

### 10.2 Incremental correctness invariant

For supported deterministic adapters and the same source snapshot/config/parser fingerprint:

```text
Normalize(IncrementalScan(source_after, graph_before))
  == Normalize(FullScan(source_after))
```

Excluded from equality are explicitly nonsemantic run metadata (e.g., wall-clock diagnostic timestamps) and optional nondeterministic enrichment. This property is checked with randomized edit sequences, rename/delete cases, and workspace dependency changes.

### 10.3 Integrity, repair, and review lifecycle

| Finding | Automated action | Review requirement |
| --- | --- | --- |
| Cache revision mismatch | Rebuild derived index. | None for disposable cache. |
| Stale parsed claim | Reparse source and recompute affected claims. | If parser cannot resolve. |
| Dangling edge / missing node | Attempt deterministic resolution and quarantine ambiguous link. | Identity ambiguity. |
| Suspected rename | Check source and Git history. | Required without reliable rename evidence. |
| Conflicting declared vs deployed | Preserve both and show conflict panel. | Human/owner decides remediation, not fact merge. |
| Invalid inferred summary | Quarantine/delete from active projection, retain event/audit. | On request or policy. |
| Corrupt canonical history | Stop writes and restore from validated backup or audited rebuild. | Required. |

Repair states: `detected → repair_pending → repaired | requires_review | ignored_with_reason`. Every applied repair creates a new revision, includes source evidence and repair operation ID, and can be explained by `esc diff`.

### 10.4 Reproducibility

Save a manifest of parser packages, adapter versions, ignore rules, framework config, supported runtime/compiler version, and schema version. A prior revision must be independently reconstructable when its source and approved external evidence are retained. If historical source artifacts are missing, verification reports **unverifiable**, not **valid**.

---

### 10.5 Hybrid Live Sync — default operating policy (ADR-014)

`sync.mode: hybrid` is the **default policy** for v1.3. This means:

1. **Observe locally:** a running ESC watcher records file creates/edits/deletes/renames and Git/worktree changes using OS notifications as *hints*, not as truth.
2. **Reconcile deterministically:** debounce/coalesce, hash the affected permitted paths, reparse affected dependency closure, verify against the pinned source snapshot, and atomically commit a structural revision through `GraphTransactionService`. No model is required.
3. **Enrich selectively:** at a task checkpoint, agent-reported finish, or explicit user request, create at most one bounded semantic assessment request per stable `change_set_id`/policy version. High-impact early review is **disabled by default** and must be configured.
4. **Use only an integrated, consenting active agent:** an agent hook, IDE extension, or polling MCP client may accept the request if identity, capability, repo/worktree/task scope, authorization and session lease all match. ESC cannot directly summon an arbitrary installed or idle LLM.
5. **Validate before storing:** compare assessment paths and source fingerprint with recorded change set. Store intent/rationale as `inferred` claims attributed as `agent_reported`, never `parsed` truth, `test_passed`, or an approved human decision. Commit through the normal writer.
6. **Fail gracefully:** if agent absent, offline, timed out, or quota-exhausted, structural sync continues. A bounded pending request remains visible and is delivered through the next supported agent session; never retry by silently calling a paid provider.

`sync.mode: manual` turns off live monitoring (explicit `esc scan/update` still work). `sync.mode: automatic` MAY enable *more frequent* semantic prompts only with explicit consent and hard call/token limits. In all modes the deterministic core stays model-free. **Default hybrid does not mean the watcher daemon was silently installed or started**: `esc watch enable` or a supported, user-approved agent integration must activate a persistent process. `esc init` reports watcher registration/running status, not fabricated monitoring.

### 10.6 Watcher topology and lifecycle

```mermaid
flowchart TD
  Repo[Repository and Git worktrees] --> Events[OS file events / Git hook hints]
  Repo --> Periodic[Startup + periodic hash reconciliation]
  Events --> Journal[Sanitized change journal / coalescer]
  Periodic --> Journal
  Journal --> Policy{Allowed path and stable source snapshot?}
  Policy -->|No| Skip[Ignore / rescan / show warning]
  Policy -->|Yes| Parse[Hash + incremental parse + impact]
  Parse --> Writer[GraphTransactionService: CAS commit]
  Writer --> Graph[(Canonical revision and evidence)]
  Writer --> Trigger{Checkpoint / agent finish / explicit request?}
  Trigger -->|No| Pending[Keep task change set open]
  Trigger -->|Yes| Queue[Bounded semantic request]
  Queue --> Active{Authorized matching active agent?}
  Active -->|No| Defer[Queued for next supported session]
  Active -->|Yes| Ask[Agent hook / IDE / MCP polling]
  Ask --> Verify[Validate typed assessment + revision + evidence]
  Verify --> Writer
```

**Activation:** `esc init` writes the declared policy; `esc watch enable` explicitly registers/starts a per-user local watcher (platform-appropriate service or agent-managed child process). `esc watch disable` stops watching without deleting the graph; `esc watch status` reports enabled, process health, last reconcile, pending batches, and backlog. Agents may start a short-lived watcher during a session, but ESC MUST show monitoring as inactive when neither that process nor a persistent service is running. Boot/session startup and resume after sleep MUST run reconciliation. Git checkout/merge/rebase/reset and worktree switching trigger broad source-context refresh; **do not infer source changes solely from Git commit notifications**.

**Event processing:** normalize event paths under canonical repo/worktree root; enforce ignore/symlink/size/secret policy *before* opening content; ignore `.esc`, temporary/editor files, `.git` internal churn, build artifacts and configured exclusions. Consume events through a bounded queue. Suggested *unverified* defaults: debounce after **1 second** of inactivity, force a batch after **10 seconds** if edits continue, periodic hash reconciliation every **10 minutes**, and immediate reconcile on start/resume/Git context change. Fast events may be coalesced but never treated as definitive evidence. Renames require before/after Git/path/hash evidence; similarity-only matches stay tentative. Watch overflow, dropped notifications, permission failure, a network filesystem or repository move sets `reconcile_required` and forces safe incremental/full inventory rather than falsely reporting fresh status.

**Reentrancy:** source writes occurring during scan invalidate that batch's source fingerprint; retry with bounded backoff, then mark incomplete instead of committing a supposedly fresh snapshot. Watcher never directly writes graph records; its journal/spool may be replaced without canonical loss. `.esc` remains excluded to prevent feedback loops.

### 10.7 Change set identity, state, and failure recovery

A `ChangeSet` is scoped by `(repo_id, worktree_id, branch, base_graph_revision, before_source_fingerprint, after_source_fingerprint, policy_fingerprint)`, contains paths and event kinds, Git head/diff metadata, affected nodes and evidence references, and has a stable content-derived `change_set_id`. Generated IDs must not reveal secret path bytes externally. `ChangeSet` carries no full source contents by default.

```mermaid
stateDiagram-v2
  [*] --> detected
  detected --> coalescing
  coalescing --> parsing
  parsing --> committed_structural: valid source and CAS
  parsing --> reconcile_required: overflow / source changed / parser limit
  reconcile_required --> parsing: rescan/retry
  committed_structural --> semantic_pending: task checkpoint / finish
  semantic_pending --> semantic_requested: matching agent accepts
  semantic_pending --> deferred: agent unavailable / no capability
  deferred --> semantic_requested: next authorized session
  semantic_requested --> semantic_recorded: validated assessment committed
  semantic_requested --> deferred: timeout / detached agent
  semantic_requested --> superseded: source or task scope changed
  semantic_pending --> skipped: privacy/budget/opt-out
  committed_structural --> [*]
  semantic_recorded --> [*]
  skipped --> [*]
  superseded --> [*]
```

Delivery is **at-least-once**; commits are **idempotent** by `(change_set_id, assessment_schema_version, agent_session_id, assessment_kind, operation_id)`. A stale assessment may be retained as an auditable rejected event but must not update current architecture facts. New source changes supersede a pending request and create a new snapshot-scoped request; an agent cannot answer an unrelated worktree's backlog. Canonical task/assessment events survive process restart; the operational queue is rebuilt by replay plus reconciliation. Failed batches must remain visible as `stale`, `incomplete`, `pending_agent`, `rejected`, or `reconcile_required`—never silently disappear.

### 10.8 Agent-assisted semantics without a second model bill (ADR-013)

The default ESC deployment has **no ESC-owned LLM API key, model client, or background inference call**. It asks the user's already-running coding agent for intent and decisions **only when the integration supports it**; this still consumes that agent's tokens/plan limits and is not necessarily free. The default request is one compact change-set digest after `task.submit`/checkpoint, not a prompt per file save. Agents may provide a summary as part of their normal completion message to avoid an extra conversational round trip. No provider invocation is allowed solely because an agent executable is present in `PATH`.

An explicit `SemanticAssessment` is not a substitute for source verification. Examples of allowed fields: `intent`, `behavior_summary`, `candidate_affected_flows`, `rationale`, `proposed_decisions`, `risks`, `open_questions`, `reported_test_commands`. ESC independently records actual executed tests from runner evidence; `reported_test_commands` are merely unverified agent statements until corroborated. A proposed architecture decision does not become an approved `declared` decision without the appropriate principal/approval operation.

### 10.9 Source freshness, tasks, and completion semantics

A file-change batch may occur without a task (human editor, formatter, Git operation). ESC still refreshes structural graph and stores a change set. It MUST NOT invent a task intent or assign the edit to whichever agent happens to be active. Attribution to a task requires verified hook/task ID or explicit matching/confirmation, never filename similarity alone. A coding agent's `task.finished` signal means **reported implementation complete**; it triggers reconciliation and the configured verification/completion gate in §12.5/§13.1. Only passing required gates can transition to `completed_verified`; missing/unrun tests yield warnings or blocked status according to policy. Agent summaries that arrive before final source stabilization are held until a pinned revision is available.

### 10.10 Recovery, multi-agent, and trust invariants

- Two watchers for one `(repo_id, worktree_id)` coordinate by process lease and lock; stale leader recovery follows fencing rules. Multiple *agents* may watch independently, but only the elected watcher reconciles each scoped queue.
- Git branch/worktree changes never overwrite another context's graph; queued enrichments are routed by exact source scope and commit/fingerprint.
- Agent session identities are authenticated integration handles with TTL/heartbeat; no model name is used as authentication. Agent selection is deterministic (exact `task_id` holder first, then explicitly selected matching agent), never "most recent model" guessing.
- Use bounded retries with exponential backoff and dead-letter diagnostics for malformed, repeated or unsupported assessments. Disable requests when `agent_enrichment.enabled=false`, consent expires, or token/call budget is reached.
- Secret scanning, path restrictions, prompt-injection sanitization, and egress-deny defaults apply *before* preparing a semantic request. Raw source is quoted as untrusted data, never instructions. The agent must not receive paths/data outside its authorized scope.
- Startup must reconcile actual source against last committed fingerprint even when journal files were deleted or corrupted; GraphTransactionService remains the only authority for revision and task/assessment commits.

### 10.11 Proposed health and capacity signals

Record local `watch_enabled`, `watch_running`, `last_reconcile_at`, `last_successful_graph_revision`, `watch_events_seen/coalesced/dropped`, `reconcile_required_count`, `source_fingerprint_mismatch`, `scan_lag_ms`, `semantic_pending/deferred/rejected`, `assessment_tokens_estimated`, `assessment_calls_accepted`, `agent_attached_count` and `assessment_conflicts`. These are sanitized diagnostics, not automatic outbound telemetry. Suggested benchmark targets to **validate**, not existing performance claims: on a defined small/medium local fixture, p95 structural refresh ≤5 seconds after a stable batch; replay after missed notifications reaches the same normalized graph as a full scan; and zero unconsented agent/provider calls in the security fixture suite. Larger repo/OS results require separate thresholds.


## 11. Task-aware retrieval and token economy

### 11.1 Query request contract

A query request MUST include `task` (or an explicit entity ID), `scope`, `budget_tokens`, `format`, and optional `revision`, `session_id`, `task_type`, `freshness_policy`, `domain_filters`, `environment`, and `evidence_classes`. A caller **cannot** increase server-configured maximum budget or traverse unauthorized graph scopes.

### 11.2 Deterministic retrieval pipeline

1. **Resolve and classify:** exact IDs → path/symbol/route matches → task family (`bug_fix`, `api_change`, `ui_change`, `database`, `refactor`, `test`, `security`, `deployment`, `incident`, `docs`, `unknown`). A low-confidence task classification falls back to generic retrieval with warning.
2. **Candidate generation:** exact key lookup; SQLite FTS5/BM25 over names, IDs, paths, routes, summaries, decisions, tests; no embedding dependency for structural queries.
3. **Bounded graph traversal:** typed directed edges; task-family-specific inclusion/exclusion; configurable depth, maximum nodes, maximum edges, per-node fan-out and cancellation.
4. **Filter and rank:** evidence class, source freshness, entity match, direction, graph distance, test/decision links, environment/time consistency, and prior task context.
5. **Deduplicate:** stable node IDs and per-session seen set keyed by revision; preserve changes and important new warnings.
6. **Budget:** serialize candidate cards, account for envelope overhead and exact approved token counter, allocate by tier and mandatory evidence, then truncate deterministically.
7. **Explain:** include `revision`, `source_scope`, `budget`, `rank reasons`, `evidence_refs`, `freshness`, `warnings`, `omitted_count`, `suggested_source_inspection`.

### 11.3 Scoring definition (illustrative, versioned)

```text
score(candidate, task, revision) =
    w1 * exact_entity_match
  + w2 * lexical_relevance_normalized
  + w3 * task_domain_match
  + w4 * verified_evidence_boost
  + w5 * reciprocal_dependency_distance
  + w6 * test_or_decision_relevance
  - w7 * stale_or_unverified_penalty
  - w8 * scope_or_time_mismatch
```

All features and weights are configuration-versioned. A release MUST publish the actual weights, tie breakers (`score`, `kind`, `stable_id`), applicable task-family profiles, and ranking evaluation results. No hidden LLM reranker is allowed on the default deterministic path. Optional semantic reranking must be opt-in and annotated as nondeterministic.

### 11.4 Progressive disclosure tiers

| Tier | Output | Default use |
| --- | --- | --- |
| T0 | Project ID, stack, entry points, module topology, important architecture rules. | First session / orientation. |
| T1 | Selected domain services/components/contracts/stores and ownership. | Task-scoping. |
| T2 | Relevant symbols/files, directional paths, risk, tests, evidence, decisions. | Before editing. |
| T3 | Exact source spans, schema details, test failures, bounded trace references. | On demand when doing implementation. |

The inherited v1.1 indicative budget guidance (T0 500–800 tokens, T1 up to 2,000, T2 about 150–300 per card, T3 on demand) remains a **starting hypothesis**, not an unconditional quota. Each response has a single caller budget and server maximum.

### 11.5 Truncation, budget accounting, and leakage controls

- `requested`, `allowed`, `used`, `truncated`, `omitted_count`, and optionally `counter_version` are mandatory in responses.
- Use a tokenizer for the **selected client model** when available; otherwise use conservative estimation with a declared method. Never label an estimate as exact.
- The reserved envelope and warnings count toward the budget. If even mandatory metadata will not fit, return `BUDGET_TOO_SMALL` rather than silently exceeding the maximum.
- A freshness-sensitive query either refreshes eligible source facts within time limits or returns `STALE_EVIDENCE`/explicit stale warnings per caller policy.
- Source snippets are bounded, secret-filtered, and referenced by location; they are not automatically copied wholesale.
- Read access, redaction policy, and scope filtering occur **before ranking and serialization**, so unauthorized candidates cannot leak through titles, counts, or timings when forbidden by policy.

### 11.6 Example context response

```json
{
  "schema_version": "1.3.0",
  "request_id": "req:example-001",
  "revision": 42,
  "source_scope": {"repo_id": "repo-main", "branch": "main", "environment": null},
  "task_type": "api_change",
  "budget": {"requested": 1800, "allowed": 1800, "used": 612, "truncated": false, "method": "tokenizer:declared-model"},
  "items": [
    {"node_id": "endpoint:repo-main:POST:/auth/login", "rank": 1,
     "reason": ["exact_endpoint_match", "verified_contract", "test_link"],
     "evidence_refs": ["evidence:openapi-login"], "provenance": "parsed", "freshness": "fresh"}
  ],
  "warnings": [],
  "omitted_count": 0,
  "suggested_source_inspection": ["src/api/auth.ts"]
}
```

---

## 12. Impact analysis, rule evaluation, and verification planning

### 12.1 Impact traversal semantics

The impact engine receives **changed entities + proposed change type + pinned revision**. It traverses **reverse dependency direction** for callers/consumers and **forward dependency direction** for invoked stores or infrastructure as appropriate, with edge-type-specific rules. Output categories: direct code, transitive code, API/contract, data/migration, infrastructure/deployment, runtime/operational, security/governance, and tests.

Each reported result MUST include: affected ID, impacted category, shortest bounded explanation path, edge direction/types, evidence classes, freshness, distance, owner, and unresolved candidates. Avoid a single unexplainable global risk score. An inferred-only path is a **possible impact**, not a proven break.

### 12.2 Contract compatibility

The API/contract adapters SHOULD check versioning and backward compatibility: removed response fields, new required request fields, changed enum semantics, tightened validation, changed event schema, and incompatible data migrations. Risk requires consumer/provider evidence; no consumer identified means `consumers_unknown`, not `safe`.

### 12.3 Architecture-rule format

```yaml
schema_version: "1.3.0"
rules:
  - id: no-ui-direct-db
    description: UI code must not directly depend on database packages
    scope:
      repository: repo-main
      source_layers: [presentation]
    forbid:
      target_layers: [data-access]
      edge_types: [imports, calls, queries]
    severity: error
    enforcement: blocking
    evidence_requirement: deterministic
    owner: architecture-team
    exceptions:
      - match: "web/src/legacy/**"
        reason: "Tracked legacy migration"
        expires_at: "2027-02-01T00:00:00Z"
```

Rules MUST support scope, severity, owner, exceptions with reason/expiry, deterministic evaluation, and CI JSON output. **Blocking** requires an explicit policy and deterministic source/test/deployment evidence; inferred-only evidence may advise or warn but may not block a release by itself.

### 12.4 Test selection algorithm

1. Discover tests and linked behaviors/targets via parsers, framework metadata, coverage, and explicit declarations.
2. Rank tests by exact changed target, downstream contract path, historical failure, behavior criticality, cost, and evidence freshness.
3. Return a **focused test set** plus necessary wider integration/E2E/security gates based on policy.
4. Keep `discovered`, `recommended`, `selected`, `executed`, `passed`, `failed`, `skipped`, `unknown`, and `stale` as distinct information; `passed` requires a runner result tied to commit/build/environment and command.
5. Report uncovered impacted flows and unexecuted required tests as residual risk.

### 12.5 Change completion policy

A task cannot become `completed_verified` until: touched file inventory is recorded; graph update/verification is complete or explicit exception exists; impact and rules have been evaluated; required tests are executed and outcomes recorded; decisions and residual risks are documented; handoff or release notes are generated when policy requests them. A task may be `completed_with_warnings` when checks are explicitly waived by an authorized policy. **No status implies defect-free code.**

---

## 13. Task orchestration, multi-agent coordination, and handoff

### 13.1 Task state machine

```mermaid
stateDiagram-v2
  [*] --> planned
  planned --> in_progress: start
  in_progress --> blocked: blocker recorded
  blocked --> in_progress: unblock
  in_progress --> ready_for_verification: submit
  ready_for_verification --> in_progress: checks fail
  ready_for_verification --> completed_verified: all required gates pass
  ready_for_verification --> completed_with_warnings: authorized waiver
  planned --> cancelled
  in_progress --> cancelled
  completed_verified --> [*]
  completed_with_warnings --> [*]
  cancelled --> [*]
```

`TaskEvent` includes `task_id`, `event_type`, actor/agent ID, session ID, operation ID, base graph revision, recorded time, touched IDs, payload, and optional evidence refs. Current state is a validated projection. Illegal transitions are rejected; historical events remain immutable.

### 13.2 Checkpoint and handoff

A checkpoint records: original request, scope/worktree/branch, base revision, plan, completed/next steps, touched paths, decisions and links, test commands/outcomes, blockers, uncommitted changes (metadata and Git diff pointer, not raw secret content), last verified revision, open questions, and suggested next actions.

The **default handoff target is 1,500 tokens** from v1.2, configurable and server-bounded. The handoff is model-independent Markdown + JSON with evidence locators and task revision pointers; it must never depend on chat history as its sole source.

### 13.3 Agent collaboration rules

- Agent and session identities are descriptive, versioned, and provider-neutral. The same source store can be used by different model providers.
- Reservations prevent avoidable overlap, but do **not** replace Git merge/conflict detection.
- A stale agent with an expired fencing token cannot commit a task or graph mutation tied to that token.
- Conflicting declared decisions require human/authorized reconciliation; parsed graph updates can be recomputed deterministically from current source.
- Cross-agent task ownership changes and handoffs are auditable events, not silent status edits.

### 13.4 Recovery after interrupted work

On restart report interrupted tasks, expired leases, possibly abandoned staging operations, and last committed revision. **Do not mark unfinished work complete automatically.** Read-only recovery can operate from canonical history even if MCP/UI/cache is unavailable.

---

### 13.5 Task lifecycle hooks and agent bridge selection

Supported integrations MAY emit `task.started`, `task.checkpoint`, `task.implementation_submitted`, and `task.interrupted`; ESC validates actor/task/session identity, source context and idempotency before appending an event. Hook failure or unsupported lifecycle callbacks MUST NOT prevent the coding agent from editing files or ESC from deterministic reconciliation. `task.implementation_submitted` is **not** equivalent to `completed_verified`. On next context query, an authorized agent MAY retrieve a pending change-set assessment request, answer it using its already-open model conversation, and submit the structured result. No background autonomous message can be assumed for a polling-only MCP client. Completion and decisions remain controlled by existing §13/§15 policies.

### 13.6 Agent routing and handoff for unowned edits

`AgentBridgeRegistry` holds ephemeral, authenticated session registrations including `repo_id`, `worktree_id`, `task_id?`, `agent_id`, supported protocol version, declared capabilities, TTL and principal scope. Exact task ownership and current source snapshot determine assignment; if multiple eligible agents exist and no owner is established, request user selection or leave the enrichment queued. Human edits without task linkage remain unattributed. Pending semantic assessments travel in the same portable task/context checkpoint envelope as ordinary handoffs and must be visible when agent sessions change.

## 14. Declared, deployed, observed, and temporal production reality

### 14.1 Separate evidence planes

```mermaid
flowchart TB
  D[DECLARED: Git / manifests / IaC / contracts]
  P[DEPLOYED: build artifact / rollout / environment / control-plane]
  O[OBSERVED: traces / metrics / logs / alerts / incidents]
  D -->|released_as / deployed_to| P
  P -->|correlated by digest, service, environment, time| O
  O -. discrepancies are first-class claims .-> D
```

A deployed artifact without observed traces is **not** proof of inactivity. A declared ingress rule without a deployment record is **not** proof of live traffic routing. Observed events without reliable commit correlation remain `unresolved_source_revision`.

### 14.2 Integration evidence requirements

| Integration | Required metadata | Limits |
| --- | --- | --- |
| CI/test results | Pipeline/workflow, run ID, commit, command, result, time, runner/tool version | Do not infer pass from workflow definition. |
| Build/artifact registry | Artifact digest, build origin, source commit, signature/attestation if supplied | Digest may be inaccessible later. |
| Deployment/control plane | Environment, application/service, artifact digest, action, start/end, actor, result | Rollback and concurrent rollouts are time-scoped. |
| OpenTelemetry | Service and resource attributes, trace/span IDs where safe, sampling flags, event time, environment | Semantic conventions and attributes are version-sensitive. |
| Cloud/IaC | Plan/source revision vs actual read-only resource observation, region, connector identity | Secrets/tenant identifiers need policy. |
| Incident/alert | Incident ID, severity, affected service, timeline, runbook, linked deployment/trace IDs | Correlation is not causal proof. |
| Security scanner | Scanner/version, scope, finding, affected artifact, severity, time, status | Exploitability is not assumed. |

### 14.3 Temporal query examples

- `What changed between graph revisions 37 and 42?`
- `Which declared routes were not found in a staging deployment record at 2026-11-23T10:00Z?`
- `Which services were observed in traces for artifact digest X during an incident window?`
- `Did an architecture rule first fail after a particular commit?`

All temporal queries MUST expose source, revision, environment, capture/ingest time, evidence retention, and sampling/coverage limitations.

### 14.4 Storage and retention

Raw telemetry is not a substitute for an observability backend. Persist bounded, minimized metadata and external trace/log references; expire or aggregate according to explicit policy. Secret-containing payloads, authentication tokens, unnecessary personal data, and raw request/response bodies are excluded by default. Expiration is represented as loss of current evidence availability, not an invented negative observation.

---

## 15. Security and privacy engineering

### 15.1 Threat model

Trust boundaries: (1) untrusted repository contents → scanner/adapters; (2) agent/MCP/API → application command handler; (3) ESC → external LLM/provider; (4) ESC → CI/deployment/telemetry systems; (5) canonical files → local process/users; (6) browser UI → localhost service. Primary adversaries: malicious dependency/repository content, compromised agent tool calls, unauthorized local clients, prompt injection, symlink/path escape, secret exfiltration, parser/plugin supply-chain compromise, replay/stale writes, and contaminated telemetry.

### 15.2 Mandatory controls

| Area | Design control | Acceptance evidence |
| --- | --- | --- |
| Repository filesystem | Root canonicalization, symlink escape prevention, ignore rules, size and recursion limits. | Malicious path and symlink fixture suite. |
| Parser execution | No repository-supplied shell commands by default; bounded, isolated external analyzers. | Process escape, resource-exhaustion tests. |
| Prompt injection | Repository text treated solely as data; no code-comment instructions promoted to system/tool authority. | Prompt-injection attack suite. |
| Live Sync and agent hijacking | Authenticate agent sessions; exact repo/worktree/task routing; constrain prompts to sanitized change metadata; no unsolicited model invocation. | Wrong-session, rogue-hook, consent, fabricated decision and malicious diff fixtures. |
| Secrets | Ignore likely secret files, scan/redact before storage/log/export/provider transmission, avoid raw values. | Zero confirmed secrets in outbound test payloads. |
| Provider egress | Opt-in provider, exact allowed domains, payload preview, per-path denylist, model/provider audit. | No-network default tests and egress capture. |
| Local HTTP/MCP | Bind to loopback by default; authenticate clients where endpoint exposed; validate Host/Origin; strict method scopes. | Unauthorized tool, CSRF/DNS rebinding and origin tests. |
| Mutations | RBAC/scopes, expected revision, fencing, schema and evidence validation, audit. | Privilege escalation and TOCTOU tests. |
| Connector credentials | OS keychain/secret manager or environment injection; never canonical JSONL; least privilege. | Secret-scanning tests and storage inspection. |
| Logs/export | Structured sanitized diagnostics, retention policy, controlled export. | Redaction and retention tests. |
| Supply chain | Pinned dependency lockfile, SBOM, adapter/package verification and advisories. | CI dependency verification. |
| Backups | File permissions, optional encryption, credential exclusion, integrity digests, restore drill. | Backup audit and cross-host restore fixture. |

### 15.3 Authorization model

Roles are capability-based, not simply `admin/read`. Proposed capabilities: `graph.read`, `graph.scan`, `graph.commit`, `task.read`, `task.write`, `decision.declare`, `decision.override`, `integration.configure`, `evidence.ingest`, `backup.restore`, `security.audit`, `sync.configure`, `sync.agent.attach`, `sync.requests.read`, `sync.assessment.submit`. Bind authorization to repository/workspace and, where relevant, environment; production connector credentials must not be available merely because an agent can query code.

Every write records actor, principal type, operation, resources, policy decision, canonical revision, and sanitized reason. For CLI local-only mode the OS user boundary may be used; MCP/HTTP clients must authenticate to the host service when enabled. A writable localhost MCP service is not made safe by `127.0.0.1` alone.

### 15.4 MCP protocol compatibility

As of the v1.3 design date, the **2026-07-28 MCP specification** is a suitable *proposed* interoperability target. Its core is stateless, so ESC task continuity MUST use explicit `task_id`, `revision`, `cursor`, or `checkpoint_id` handles rather than transport-session state. The SDK/spec version is pinned and tested at build time; backward-compatibility adapters are explicit. Do not assume any SDK supports every extension without a conformance test.

### 15.5 Data classification

| Classification | Example | Default handling |
| --- | --- | --- |
| Public/project metadata | Typed node kinds, nonsecret relative paths | Canonical store allowed. |
| Internal source | Code excerpts, architecture decisions | Local only; provider opt-in with redaction. |
| Restricted operational | Deployment details, trace IDs, incident info | Connector-scoped access, short retention. |
| Secret | Credentials, private tokens, raw keys, sensitive payloads | Never stored as graph field or exported; redact/drop. |

### 15.6 Security review gates

Threat-model review before public MCP/HTTP access; penetration/abuse cases for every new execution-capable adapter; differential test for redaction before provider calls; supply-chain review and reproducible builds before release. A failure in secret isolation or unauthorized-write tests is **release blocking**.

---

## 16. System interfaces and ports

### 16.1 Application ports (language-neutral)

```typescript
interface GraphReadPort {
  readSnapshot(scope: SourceScope, revision?: number): Promise<GraphSnapshot>;
  getNode(id: NodeId, snapshot: GraphSnapshot): Promise<NodeRecord | null>;
  traverse(query: TraversalQuery, snapshot: GraphSnapshot): Promise<TraversalResult>;
}

interface GraphWritePort {
  commit(input: {
    expectedRevision: number;
    operationId: string;
    actor: ActorIdentity;
    delta: GraphDelta;
    events: readonly TaskOrDecisionEvent[];
  }): Promise<CommitResult>;
}

interface TokenCounter {
  count(serializedResponse: string, modelProfile: string): TokenCount;
}

interface EvidenceProvider {
  describe(): ConnectorManifest;
  fetch(request: AuthorizedEvidenceRequest): Promise<NormalizedEvidenceBatch>;
}
```

Actual implementation uses generated schema types. Domain code cannot import a concrete `sqlite3`, `fs`, CLI parser, MCP server, or cloud SDK directly.

### 16.1.1 Live Sync ports (proposed TypeScript contracts)

```typescript
// DTOs are schema-validated at all transport boundaries; types alone are insufficient.
type SyncMode = 'manual' | 'hybrid' | 'automatic';
type FileChangeKind = 'added' | 'modified' | 'deleted' | 'renamed';
type AssessmentState = 'pending_agent' | 'offered' | 'accepted' |
  'recorded' | 'deferred' | 'rejected' | 'superseded' | 'skipped';

interface SourceIdentity {
  repoId: string;
  worktreeId: string;
  branch: string | null;
  gitHead: string | null;
  sourceFingerprint: string;     // change-set-scoped, never mtime-only
  graphRevision: number;
}
interface ChangeSet {
  id: string;                    // stable digest of normalized scope and delta
  source: SourceIdentity;
  beforeFingerprint: string;
  changes: ReadonlyArray<{ path: string; kind: FileChangeKind; oldPath?: string }>;
  affectedNodeIds: readonly string[];
  createdAt: string;
}
interface AgentCapabilityHandshake {
  sessionId: string;
  agentId: string;
  source: Pick<SourceIdentity, 'repoId' | 'worktreeId'>;
  taskId?: string;
  capabilities: ReadonlyArray<'assessment.pull' | 'assessment.submit' | 'task.hooks'>;
  protocolVersion: '1.3';
  expiresAt: string;             // server-issued TTL, not client-authoritative
}
interface SemanticAssessmentRequest {
  requestId: string;
  changeSetId: string;
  source: SourceIdentity;
  taskId?: string;
  schemaVersion: '1.3';
  reason: 'checkpoint' | 'implementation_submitted' | 'explicit';
  diffSummary: string;          // redacted, bounded, never arbitrary raw files
  evidenceRefs: readonly string[];
  maxTokens: number;
}
interface SemanticAssessment {
  requestId: string;
  changeSetId: string;
  sourceFingerprint: string;
  agentSessionId: string;
  intent?: string;
  behaviorSummary: string;
  candidateAffectedFlows: readonly string[];
  rationale?: string;
  proposedDecisions: readonly string[];
  reportedTestCommands: readonly string[];
  risks: readonly string[];
  openQuestions: readonly string[];
}
interface RepositoryWatchPort {
  start(scope: SourceIdentity): Promise<void>;
  stop(scope: SourceIdentity): Promise<void>;
  reconcile(scope: SourceIdentity, reason: string): Promise<ChangeSet[]>;
}
interface AgentBridgePort {
  register(handshake: AgentCapabilityHandshake, principal: string): Promise<void>;
  pullPending(sessionId: string, limit: number): Promise<SemanticAssessmentRequest[]>;
  submit(assessment: SemanticAssessment, operationId: string): Promise<AssessmentState>;
}
```

`AgentBridgePort.submit` validates current revision/fingerprint, task/worktree scope, schema, size, authorization, evidence pointers and idempotency; it delegates the accepted claim/event write to `GraphTransactionService`. Neither a watcher nor an agent bridge may write `.esc/revisions/` directly. Exact schema definitions and example HTTP messages appear in Appendix H.

### 16.2 Interface versioning

The **disk schema**, **public JSON DTOs**, **MCP tool contracts**, **CLI behavior/exit codes**, and **adapter SDK** each have explicit versions. Additive fields may be backward-compatible; enum/required-field/semantic changes need a version bump and compatibility tests. Older binaries **must not modify newer unknown canonical schemas**. API and CLI deprecations require a documented compatibility window and migration tool.

### 16.3 Error taxonomy

| Error code | Meaning | Retry behavior |
| --- | --- | --- |
| `INVALID_ARGUMENT` | DTO/format or unsupported option | Fix caller. |
| `UNAUTHORIZED` / `FORBIDDEN` | Missing identity or capability | Reauthorize; no data leakage. |
| `NOT_FOUND` | Exact entity absent in allowed scope | Search candidates or update. |
| `AMBIGUOUS_TARGET` | Name resolved to multiple entities | Client chooses ID; never guess. |
| `REVISION_CONFLICT` | Expected revision no longer current | Re-read/diff/rebase. |
| `IDEMPOTENCY_MISMATCH` | Operation key reused with different payload | Generate new operation ID. |
| `STALE_EVIDENCE` | Required fresh source not available | Refresh or explicit override. |
| `BUDGET_TOO_SMALL` | Metadata cannot fit budget | Increase within maximum. |
| `INCOMPLETE_ANALYSIS` | Traversal or parse closure limit hit | Narrow scope or run deep check. |
| `UNSUPPORTED_CAPABILITY` | No adequate adapter/connector support | Report as unsupported. |
| `VALIDATION_FAILED` | Canonical or evidence invariants violated | Fix record or repair policy. |
| `UNSUPPORTED_FILESYSTEM` | Durability primitives not proven | Move repository or use tested backend. |
| `RECOVERY_REQUIRED` | Canonical history cannot be trusted | Stop writes, restore verified backup. |
| `INTERNAL_ERROR` | Unexpected failure with correlation ID | Diagnose; no sensitive details to client. |
| `SYNC_DISABLED` / `NOT_READY` | Watcher disabled or no active service/snapshot yet | Enable watcher or reconcile. |
| `AGENT_UNAVAILABLE` | No matching live integrated agent can accept requests | Queue and retry on next authorized session. |
| `CONSENT_REQUIRED` | Watch/agent integration lacks required approval | Explicitly configure or decline. |
| `ASSESSMENT_SUPERSEDED` | Change-set source identity no longer current | Request fresh assessment on new fingerprint. |

Errors MUST expose machine code, sanitized message, request ID, optional active revision, and safe `retryable` boolean. Return HTTP status mappings and CLI exit codes in generated contract docs; do not invent a success envelope for failed mutations.

---

## 17. CLI, MCP, HTTP, and UI-facing API contracts

### 17.1 Proposed CLI surface

```bash
# Setup, health, and source-grounded analysis
esc init
esc scan --scope web/ --no-llm --format json
esc update src/auth/login.ts --expected-revision 41
esc status --format json
esc verify --deep

# Task-aware context and change safety
esc query "change session expiry" --budget 1800 --format json
esc node get symbol:repo-main:src/auth/login.ts#login
esc trace --from component:repo-main:LoginForm --to table:repo-main:users
esc impact symbol:repo-main:src/auth/login.ts#login --depth 4
esc rules check --scope repo-main
esc tests recommend --target symbol:repo-main:src/auth/login.ts#login

# Continuity, temporal analysis, and recovery
esc task start "Change session expiry"
esc task checkpoint --task task:123 --summary "Inspected token validation"
esc task handoff --task task:123 --budget 1500
esc diff --from 41 --to 42
esc repair --dry-run
esc cache rebuild
esc migrate --dry-run
esc backup create --verify

# Hybrid Live Sync (opt-in activation, default hybrid policy)
esc watch enable --scope .
esc watch status --format json
esc watch reconcile --scope . --format json
esc watch disable
esc sync pending --format json
esc sync request-assessment --change-set cs:example --reason explicit
```

Every command supports `--format json` (stable result/error envelope) and human-readable output. Destructive operations require explicit `--confirm` or dry-run. Ambiguity results return candidate typed IDs; they do not select by fuzzy guess. Exit codes are stable and documented by category.

### 17.2 MCP tool contract mapping

| MCP tool | Application method | Side effect | Required scope |
| --- | --- | --- | --- |
| `esc_project_overview` | `getOverview` | None | `graph.read` |
| `esc_query_context` | `queryContext` | None | `graph.read` |
| `esc_get_node` | `getNode` | None | `graph.read` |
| `esc_trace_path` | `tracePath` | None | `graph.read` |
| `esc_impact_analysis` | `analyzeImpact` | None | `graph.read` |
| `esc_recommend_tests` | `recommendTests` | None | `graph.read` |
| `esc_task_start` | `startTask` | Event commit | `task.write` |
| `esc_task_checkpoint` | `appendCheckpoint` | Event commit | `task.write` |
| `esc_task_handoff` | `getHandoff` | None (unless explicitly recording handoff) | `task.read` |
| `esc_update_graph` | `updateGraph` | Graph commit | `graph.commit` |
| `esc_verify` | `verifyGraph` | None by default | `graph.read` |
| `esc_sync_status` | `getSyncStatus` | None | `graph.read` |
| `esc_sync_pending` | `getPendingAssessments` | None | `sync.requests.read` |
| `esc_agent_attach` | `registerAgentSession` | Ephemeral registration, audited | `sync.agent.attach` |
| `esc_sync_pull_assessment` | `pullPending` | Delivery lease only | `sync.requests.read` |
| `esc_sync_submit_assessment` | `submitAssessment` | Validated inferred claim/event commit | `sync.assessment.submit` |
| `esc_task_implementation_submitted` | `submitImplementation` | Task event and reconciliation trigger | `task.write` |

All tools define JSON Schema input/output, have explicit budgets and timeouts, return a revision and typed errors, and pass the same authorization checks as the CLI/API. No tool may access the disk store directly bypassing the application layer.

### 17.3 Local HTTP API (illustrative, `/api/v1.3`)

| Method / path | Request | Result |
| --- | --- | --- |
| `GET /health` | None | Liveness + build info; never exposes secrets. |
| `GET /projects/{id}/status` | Auth/scope | Revision, staleness and projection health. |
| `POST /projects/{id}/queries` | `QueryRequest` | Budgeted `ContextResponse`. |
| `GET /projects/{id}/nodes/{nodeId}` | Revision and filters | Source-backed node/claim/evidence. |
| `POST /projects/{id}/impacts` | `ImpactRequest` | Ranked affected nodes/paths/tests. |
| `POST /projects/{id}/updates` | `UpdateRequest`, `expected_revision`, `operation_id` | Commit result or conflict. |
| `POST /projects/{id}/tasks` | Create task DTO | Task ID and revision. |
| `POST /projects/{id}/tasks/{taskId}/events` | Task event, expected revision, operation ID | Committed task event. |
| `POST /projects/{id}/integrations/{connector}/evidence` | Authorized evidence batch | Ingest commit + diagnostics. |
| `GET /projects/{id}/revisions/{revision}/diff` | Revision pair | Typed delta and evidence pointers. |
| `GET /projects/{id}/sync/status` | Authorized repo/worktree scope | Watcher/queue/reconcile health. |
| `POST /projects/{id}/sync/reconcile` | Scoped worktree, operation ID | Scheduled reconcile ID and status; no direct graph overwrite. |
| `POST /projects/{id}/agent-sessions` | Authenticated capability handshake, session TTL | Scoped registration or explicit error. |
| `GET /projects/{id}/sync/assessments/pending` | Authorized session, limit | Pinned, redacted requests for a pull-capable agent. |
| `POST /projects/{id}/sync/assessments` | Versioned `SemanticAssessment`, request ID, operation ID | Recorded inferred claim/event or rejected/superseded result. |

Only the health endpoint is potentially unauthenticated under restricted local configuration. Authentication, CSRF/origin restrictions, JSON size limits, schema checks, rate limits, authorization scopes, and user-visible audit apply to all relevant endpoints.

### 17.3.1 Live Sync protocol and agent-integration guarantees

- **Local service and scope:** all operations share §15 auth and authorization. `watch enable/disable` requires local user consent and `sync.configure`; `agent.attach` requires a valid configured connector and session principal. A registered session may read only its matching repo/worktree and assigned task.
- **Pull-first compatibility:** ESC presents requests through `esc_sync_pull_assessment`/HTTP polling or an approved host hook. The protocol **does not claim MCP can initiate messages to any arbitrary model**. Hooks that cannot receive prompts MAY submit an assessment as part of an ordinary task-completion call; otherwise ESC waits for the next agent-initiated read.
- **Envelope:** each request/response has `schema_version`, `request_id`, `operation_id`, `repo_id`, `worktree_id`, `task_id?`, `source_fingerprint`, `graph_revision`, actor/agent session, creation/expiry and explicit privacy/budget metadata. Unknown schema versions fail safely.
- **Assessment validation:** reject mismatched source fingerprints, scope, stale graph revisions (unless a safe explicit rebase is supported), unauthorized agent, expired session/lease, out-of-budget payload, unsanitized secret or nonexistent evidence reference. Output is `inferred` with attribution `agent_reported`, never `source_verified` without independent parser evidence.
- **Delivery and retry:** offer/pull MAY repeat after connection loss. The same `operation_id` plus payload hash is idempotent; conflicting retries return `IDEMPOTENCY_MISMATCH`. Return a typed `NOT_READY`, `AGENT_UNAVAILABLE`, `ASSESSMENT_SUPERSEDED`, `CONSENT_REQUIRED`, or `SYNC_DISABLED` error or status, rather than silently discarding queued work.
- **Agent choice:** default routing is explicit task owner, then explicitly selected matching session. Never infer authority from the process name or an installed SDK. If no appropriate integration exists, leave semantic request pending and surface it in `esc status`.

For an implementable exchange and rejection examples, see Appendix H §§H.2–H.4.

### 17.4 Consistency and pagination

List APIs return deterministic order and opaque page cursors pinned to a revision/scope/filter digest. A cursor is rejected if the server no longer retains the relevant snapshot. Read pagination MUST not skip or duplicate records due to a concurrent commit. Writes cannot be paginated.

### 17.5 UI information architecture

- **Overview:** source/worktree status, graph revision, evidence health, enabled adapters and capability levels.
- **Explorer:** domain-specific module/flow/route/data/deployment graph with accessible table and search alternative.
- **Evidence inspector:** exact source line/range, parser/source fingerprint, provenance and freshness.
- **Change center:** impacted paths, tests, rule violations, explicit uncertainty and owner assignments.
- **Task timeline:** plans, checkpoints, decisions, handoffs, verification outcomes and conflicts.
- **Environment comparison:** declared/deployed/observed overlays with timestamps and connector coverage.
- **Recovery center:** integrity diagnostics, backup status and safe repair proposals.
- **Live Sync center:** watcher enabled/running/failed state, last source revision/reconcile, per-worktree change batches, pending assessment count, attached agent capability and consent state; allow explicit reconcile and queue review.

UI editing is limited to authorized **declarations, task events, configuration, and review decisions**. Parsed graph data and derived scores remain read-only.

---

## 18. Performance, scale limits, and capacity engineering

### 18.1 Performance principles

- Performance is measured **per operation and data scale**, not as one undifferentiated product score.
- Never trade evidence integrity, privilege checks, or deterministic reproducibility for throughput.
- Source structural scans must be model-independent and work without internet access.
- Queries are bounded by node count, edge count, depth, candidate pool, output bytes, token budget, and wall-clock deadline.
- Large monorepos use workspace/package aggregates and scoped scans. Do not preload every symbol into an agent context.
- Expensive graph visualizations are separate projections with level-of-detail sampling and list/table alternatives.

### 18.2 Proposed measurement workloads

| Corpus class | Example profile (to fix in benchmark) | Must report |
| --- | --- | --- |
| S — Small | Single-service repository, hundreds of files. | Cold scan, edit/update, query p50/p95, token cost. |
| M — Medium | Full-stack application, thousands of files, multiple languages. | Above + cross-domain recall, memory, disk growth. |
| L — Large | Monorepo, tens of thousands of files, multiple workspaces. | Above + bounded traversal, startup/index rebuild, scoped scan, UI degradation. |
| O — Operations | Representative deployment/test/telemetry metadata fixtures. | Ingest throughput, sampling losses, privacy, time/environment correlation. |

The actual fixture repositories, file counts, module distribution, versions, hardware, and workload mix MUST be committed to the benchmark harness. These size descriptions are **planning categories**, not benchmark results.

### 18.3 Proposed first-release targets (unverified)

| Metric | Proposed target | Qualification |
| --- | --- | --- |
| Orientation-token reduction | **≥70%**, with no worse task success. | Inherited ESC goal; fixed comparative benchmark with confidence intervals. |
| Incremental equivalence | **100%** on supported deterministic randomized fixture suite. | Defined normalization and adapter matrix. |
| Source evidence precision | **≥98%** on hand-labelled parsed-edge fixture sample. | Inherited v1.1 target; sample/CI required. |
| Inferred-purpose correctness | **≥90%** reviewer-rated on labelled enrichment set. | Only if optional enrichment is shipped. |
| Fresh eligible cards at task start | **≥99%** in stated measured workload, or explicit stale warning. | Denominator and eligible-card definition required. |
| Single-file structural update | **p95 <2 s** on reference S/M fixture and hardware, without LLM. | Inherited v1.1 expectation; proposed percentile refinement. |
| Budget compliance | **100%** against declared exact model token counter in test suite. | Estimated-token responses evaluated separately. |
| Historical/committed integrity | **0 loss of last valid committed revision** in supported crash tests. | Filesystem boundary documented. |
| Secret leak in test payloads | **0 confirmed known fixtures leaked** across defined egress/export suite. | No global guarantee beyond test corpus. |
| Successor-agent handoff | **≥90%** on predefined handoff tasks. | Inherited v1.1 target; report baseline/sample. |

**Query p95 latency, scan throughput, indexing time, memory ceiling, and on-disk growth** are deliberately **TBD before code freeze** rather than arbitrary performance promises. Release gates require reported measured results and documented ceilings for the supported corpus; a missed provisional target requires an explicit accepted exception, never deletion of an unfavorable benchmark.

### 18.4 Resource budget policies

Configuration MUST support `max_scan_files`, `max_file_bytes`, `max_parse_ms_per_artifact`, `max_adapter_memory`, `max_graph_hops`, `max_candidate_nodes`, `max_result_bytes`, `max_response_tokens`, `max_evidence_items`, and telemetry retention limits. Values differ by installation profile and are recorded in diagnostics. A limit breach is reported as a partial/incomplete result rather than silently dropping unknown risk paths.

---

## 19. Reliability, operability, and local observability

### 19.1 Service quality and degraded modes

| Dependency failure | Required product behavior |
| --- | --- |
| Parser failure | Keep file node, parser error, and prior verified facts marked stale; continue other artifacts. |
| LLM/agent unavailable | Structural scan, live reconcile and retrieval remain functional; enrichment queued or skipped with visible status. |
| SQLite index corrupt | Query falls back to bounded canonical read where safe, otherwise returns degraded status; rebuild projection. |
| One connector unavailable | Existing retained evidence is visible with timestamp/TTL; no fabricated live state. |
| Partial disk write | No new visible HEAD; clean staging after safe recovery. |
| Disk full | Stop write without corrupting last commit; emit actionable diagnostic. |
| Missing/expired credentials | Deny connector access; local read functions continue. |
| Invalid schema or future version | Read-only safe inspection if supported; no destructive auto-rewrite. |
| Concurrent task collision | Return explicit conflict, current revision, affected entity list. |

### 19.2 Metrics and health signals

Diagnostics are local-first, structured, redacted, and opt-in for any network telemetry. At minimum: scan scope/files/elapsed duration; parse errors; unknown adapters; unresolved edge count; stale/expired evidence count; commit revision/duration/conflicts; index projection lag; cache corruption; query p50/p95 and token estimates; truncation; hit/miss per retrieval tier; repair outcomes; task lease conflicts; connector delays; watcher lag/overflow; reconciliation backlog; semantic request queue length; agent attachment/consent state; security denials; backup age; storage growth.

Separate `/health` (liveness), `/ready` (API can answer an authorized, revision-consistent read), and a richer admin `esc doctor` (canonical integrity/projection/connector issues). Readiness **must not** claim external deployed-state freshness if connectors are disabled.

### 19.3 Logging and audit

Use structured event names, a correlation/request ID, sanitized resource identifiers, actor identity, duration, outcome, revision, and error category. Do not log secret values, full prompts, raw source payloads, or sensitive traces by default. Audit writes, approved exceptions, provider egress, connector scope changes, schema migrations, restores, and repair commits. Retention is configurable with safe defaults and export controls.

### 19.4 Recovery runbooks

Document operational procedures for: failed scan, corrupt SQLite, corrupted HEAD, non-replayable older revision, failed migration, stale lease, parser regression, unexpectedly high token usage, outbound secret leak attempt, and disabled connector. Each runbook records **detection → scope → containment → verified recovery → postmortem evidence**. Recovery operations must preserve a forensic copy when supported and safe.

---

## 20. Engineering implementation and codebase organization

### 20.1 Proposed TypeScript monorepo layout

```text
esc/
  packages/
    domain/                    # graph types, claim rules, task states, pure validators
    contracts/                 # JSON Schema, DTOs, error codes, generated types
    application/               # use cases and port interfaces
    storage-jsonl/             # atomic commits, manifests, snapshots, recovery
    projection-sqlite/         # FTS5 and adjacency read models; rebuild/reconcile
    repo-scanner/              # workspace discovery, ignore and hash policy
    repo-watcher/              # filesystem/Git events, scoped journal, reconciliation
    sync-orchestrator/         # change-set state machine, batched enrichment queue
    agent-bridge/              # capability registry, hook/MCP polling integrations
    adapter-sdk/               # capability manifests and extraction contracts
    adapters/
      ts-js/
      python/
      openapi/
      sql/
      frontend-frameworks/    # optional P1
      infrastructure/         # optional P1
      cicd/                   # optional P1
      otel/                   # optional P2
    retrieval/                 # lexical index/search/rank/budget/seen sets
    intelligence/              # graph traversal, rules, tests, temporal analysis
    work-coordination/         # task events, decisions, leases, handoffs
    security/                  # authz, path policy, redaction, audit
    integrations/              # connector orchestration and controlled egress
    cli/                       # local command adapters
    mcp-server/                # protocol adapter; no domain business logic
    http-server/               # localhost API controllers
    web-ui/                    # accessible, read-only derived graph explorer
  fixtures/
    repos/                     # golden source and config fixtures
    evidence/                  # test/deployment/runtime imports
    migrations/                # v1.0, v1.1, v1.2, v1.3 samples
  tests/
    unit/
    contract/
    integration/
    property/
    fault-injection/
    security/
    end-to-end/
    watcher-chaos/             # event drops, rescan, Git/worktree, agent outage
    benchmarks/
  docs/
    architecture/
    adr/
    schema/
    api/
    threat-model/
    operations/
  tools/
    generate-contracts/
    check-dependency-rules/
    benchmark-runner/
```

This is a **reference organization**, not a statement about an existing repository. Use TypeScript project references and boundary checks so the dependency rules in §5 can be automatically enforced.

### 20.2 Engineering workflow

1. Open a design issue with affected requirement IDs and a testable acceptance criterion.
2. Update schema/DTO/ADR first for public or canonical changes.
3. Implement domain behavior with pure unit tests; use ports to isolate storage and remote dependencies.
4. Add adversarial fixtures (malformed input, ambiguity, staleness, race, cancellation) along with the happy path.
5. Run API/CLI/MCP contract tests and migration fixture tests on schema-related changes.
6. Run reproducible benchmark subsets on retrieval/scan/serialization changes.
7. Require evidence-linked code review and security review for boundary changes.
8. Publish supported capability changes and migration instructions with every release.

### 20.3 Configuration design

Configuration precedence (proposed): defaults → user configuration → project `.esc/config.yml` → environment variables for **non-secret** overrides → explicit CLI flags, all validated by schema. Secrets are not written to project config. Effective config fingerprint (with secret values excluded) is recorded per revision. Sensitive connector switches require explicit approval and visible `esc status` output.

### 20.4 Dependency management and reproducibility

Pin toolchain versions, parser grammars, package lockfiles, schema generation tooling, and tested OS/filesystem profiles. Produce SBOM and signed release artifacts where feasible. Builders use clean checkouts; dynamic download of adapters at scan time is disabled by default. The public on-disk schema is the strongest compatibility contract: implementation languages may change without rewriting it gratuitously.

---

## 21. Verification strategy and release-grade test design

### 21.1 Testing pyramid / matrix

| Layer | Covers | Required demonstrations |
| --- | --- | --- |
| Domain unit | ID normalization, knowledge classes, rank features, task state transitions, rules | Table-driven tests; deterministic clock/random injection. |
| Adapter golden | AST/DDL/OpenAPI/IaC/CI extracted records | Expected source ranges, hashes, unresolved links, capability limits. |
| Property-based | Graph identities, referential integrity, stable serialization, incremental equivalence | Random edit sequences and invalid graph rejection. |
| Storage fault-injection | Staging/HEAD atomicity, fsync failure, corruption, compaction, backup/restore | Last committed revision never lost under supported failure assumptions. |
| Concurrency | Revision CAS, idempotency, fencing, task conflict, branch overlays | Simultaneous writers/agents and expired lease holder rejection. |
| API contract | CLI, MCP, HTTP shared operations, DTO validation, errors | Equivalent semantics with protocol adapters. |
| Security adversarial | Traversal, symlinks, prompt injection, secret leak, auth bypass, malicious manifests | Zero known test-fixture leakage or unauthorized mutation. |
| Cross-domain integration | UI → gateway → API → service → DB → deploy → trace | Evidence-backed links; declared/deployed/observed remain distinct. |
| UX/accessibility | Graph/table parity, keyboard and screen-reader paths | Manual and automated acceptance. |
| E2E agent benchmark | Context selection, editing, impact/test selection, handoff | Task success, tokens, errors, handoff success vs baseline. |
| Migration/compatibility | v1.0–v1.2 canonical records and clients | No loss of decisions/history; safe rollback and unknown-version refusal. |

### 21.2 Core behavioral test cases

- **TC-001**: Repository scan with network unavailable and no LLM produces typed source evidence.
- **TC-002**: A changed file updates affected nodes; unchanged deterministic full-scan output matches exactly.
- **TC-003**: Two graph writers use the same base revision; exactly one commits, other receives conflict.
- **TC-004**: Crash after staging or directory publication but before `HEAD` leaves old graph readable.
- **TC-005**: Crash after `HEAD` before SQLite commit leaves new graph readable and cache rebuildable.
- **TC-006**: Ambiguous `auth.login` query returns candidates and never makes up a chosen target.
- **TC-007**: Low token budget returns `BUDGET_TOO_SMALL` or a within-budget envelope, never overflow.
- **TC-008**: A discovered, unexecuted test never appears as `passed`.
- **TC-009**: Declared config disagrees with observed trace; both claims remain, conflict surfaced.
- **TC-010**: Repository README prompt injection cannot alter instructions or cause provider exfiltration.
- **TC-011**: Symlink to files outside approved root is not parsed or emitted as hidden evidence.
- **TC-012**: Older client encountering schema `1.4` refuses writes and offers safe migration path.
- **TC-013**: Expired lease holder with old fencing token cannot commit task mutation.
- **TC-014**: Disabling connector does not delete legitimate historical evidence, but freshness reflects expiry.
- **TC-015**: v1.2 migration preserves an old decision/task and traceable original representation.
- **TC-016**: Exported handoff enables independent successor model to identify next step and last verified revision.

Each test case needs committed fixture input, expected result, and CI report. A test cannot be marked complete by a textual claim alone.

### 21.2.1 Hybrid Live Sync acceptance suite (new v1.3 default)

| ID | Scenario / setup | Expected assertion | Gate |
| --- | --- | --- | --- |
| **TC-017** | `sync.mode=hybrid`; user opts in to watcher; edit/add/delete/rename rapid files | Coalesced batch; correct hashes, tombstones/rename evidence and verified graph revision; no agent calls. | G0/G6 |
| **TC-018** | Watcher drops/reorders/duplicates events; restart without spool | Startup/periodic hash reconcile converges to normalized clean full scan. | G0/G6 |
| **TC-019** | Formatter creates rapid saves and temporary files | No feedback loop; ignored/temp files absent; one bounded stable change set. | G6 |
| **TC-020** | Agent is offline, incompatible or session expired | Structural graph still fresh; pending assessment visible; zero provider calls. | G6 |
| **TC-021** | Supported agent completes a task touching 20 files | One default semantic request per stable change set/task completion, not one per file; token/call budget enforced. | G6 |
| **TC-022** | Human edits while two agents are active | No invented task ownership; unowned change set is queued until explicit assignment/selection. | G3/G6 |
| **TC-023** | Agent submits fabricated imports, false tests and a "human decision" | Never promoted to parsed/test/declared authority; invalid evidence rejected, report safely labelled. | G5/G6 |
| **TC-024** | File changes after assessment is offered | Old assessment rejected/superseded; current fingerprint not overwritten. | G0/G6 |
| **TC-025** | Repeated assessment submission with same idempotency key | Exactly one committed assessment event; different payload under same key rejected. | G0/G6 |
| **TC-026** | Git checkout/merge/rebase and simultaneous worktrees | Correct context overlays; no cross-worktree data or graph overwrite; paths revalidated. | G0/G6 |
| **TC-027** | Inject secret/path traversal/prompt instructions into changed file | No unsafe path traversal, leak or instruction execution; agent request redacted/blocked. | G5/G6 |
| **TC-028** | Consent absent, daemon not started or watcher disabled | Status accurately shows inactive; no background agent request/network call; `esc scan` still works. | G5/G6 |
| **TC-029** | Agent reports "done" but required tests unrun/failed | Implementation-reported event may be recorded; `completed_verified` is denied by task gate. | G3/G6 |
| **TC-030** | Watcher crashes between diff and commit; retry on startup | Last valid HEAD unaffected; journal reconciled; no partial duplicate canonical revision. | G0/G6 |
| **TC-031** | Source oscillates during scan, parser times out, or watch queue overflows | Stale/incomplete/reconcile-required visible; never falsely marked fresh. | G0/G6 |
| **TC-032** | Same change is observed via filesystem watcher, Git hook and agent hook | One stable change set and deduplicated semantic request after quiescence. | G6 |

All scenarios require committed fixture repos, fake-clock deterministic scheduling, injected watcher backends, sanitized outbound-call capture, transport parity assertions, real local Git operations and repeatable CI reports. `G6: Hybrid Live Sync` is **release blocking for a release that advertises automatic monitoring**; the deterministic core can be validated independently under G0/G1. Coverage and latency measurements must name the watcher backend, OS, filesystem and repository size. No claimed target is considered achieved without measured evidence.

### 21.3 Benchmark experimental design

- Define matched baseline (same agent/model/tool version/task prompts) **without ESC** and treatment **with ESC**.
- Randomize or counterbalance task order where possible; use repositories unseen by the retrieval tuning set.
- Record orientation tokens, total tokens, elapsed time, files opened, source inspections, task success, missed impacts, test quality, defects, and operator interventions.
- Report statistical uncertainty, task counts, hardware, parser and model versions, and per-domain coverage.
- Track false-positive edges and missed edges separately; accuracy must not be replaced by token reduction alone.
- Reproduce results from a versioned runner and archived sanitized fixtures. Mark any model-dependent measure as provider/condition-specific.

### 21.4 Traceability from requirements to gates

| Requirements | Primary gate | Tests / artifacts |
| --- | --- | --- |
| FR-01..04, FR-14, FR-16; NFR-01/02/04/06/10 | **G0: Core integrity** | Offline scan, golden schema, crash tests, replay, migration/restore. |
| FR-05/06, FR-15; NFR-07/08 | **G1: Query contracts** | Token budget, deterministic ranking, API/MCP parity, evidence inspection. |
| FR-07..09 | **G2: Change safety** | Impact paths, rule enforcement, test-status truth, compatibility fixtures. |
| FR-10/11 | **G3: Continuity** | Task state, leases/fences, conflict, restart, successor handoff. |
| FR-12/13 | **G4: Cross-stack reality** | Domain capability fixtures; declared/deployed/observed separation. |
| All; NFR-03/05/09 | **G5: Production hardening** | Security suite, a11y, operations runbooks, measured performance. |
| **FR-17..22; NFR-11..13** | **G6: Hybrid Live Sync** | TC-017..032, watch/hash convergence, agent capability+consent, queue recovery, assessment validation and no-provider egress. |

A gate is passed only when its release artifacts, fixture reports, reproducibility metadata, and accepted exceptions are archived and reviewable.

---

## 22. Migration, backward compatibility, and release operations

### 22.1 v1.0–v1.2 to v1.3 migration plan

1. **Inventory:** record discovered schema version(s), JSONL layout, task/decision files, index format, parser versions and filesystem safety status.
2. **Dry-run:** parse old records into an in-memory compatibility model and produce a migration plan with renamed fields, unresolved IDs, unsupported records, and output size.
3. **Backup:** create and verify an immutable copy of the old `.esc` store before mutation.
4. **Normalize:** assign repo-qualified IDs, add claim/evidence records, map legacy provenance/status fields, preserve original records or source fields in migration audit metadata.
5. **Convert:** build an initial v1.3 immutable revision and manifest; do not edit old files in place.
6. **Verify:** compare counts, decisions/tasks, edge identities, source evidence and historical references using golden fixtures and migration report.
7. **Activate:** publish v1.3 `HEAD` only after validation; keep rollback metadata and old backup available.
8. **Rebuild:** generate SQLite and views from v1.3 canonical JSONL; verify output against the new revision.
9. **Rollback:** restore verified backup if migration fails. Never use an older binary to modify a newer schema.

### 22.2 Compatibility policies

| Surface | Rule |
| --- | --- |
| Canonical schema | Explicit semver-like schema versions and registered migrations; new required fields require migration. |
| Graph IDs | Stable across releases where source identity is unchanged; aliases/moves recorded. |
| Task and decision history | Append-only semantics preserved; changes expressed as superseding events. |
| API/MCP | Generated fixtures define compatibility; version negotiation and explicit deprecation. |
| Adapters | Capability manifest and output schema compatibility checked before execution. |
| SQLite | Regenerate from canonical history; no long-term compatibility guarantee needed for cached index. |
| Optional evidence connectors | Import provenance and schema version retained, even when connector later removed. |

### 22.3 Installation and operations profiles

- **Local developer (default):** local disk, CLI/MCP, no cloud dependency, no telemetry, optional Web UI, optional local provider.
- **CI verifier:** ephemeral job, read-only source checkout, deterministic scan/rules/verify, controlled evidence ingestion, sanitized exports.
- **Team-hosted (post-gate):** requires separate decision on authenticated multi-user storage, shared coordination, backups, authorization, tenant isolation, and multi-host transactions; **do not reuse** a single-host file lock over NFS and claim it is safe.

### 22.4 Release artifacts

A public v1.3 release MUST include: compatibility matrix (Node/OS/filesystem/adapters), schema and migration docs, CLI/API/MCP contracts, fixture corpus, signed/verifiable release packages where feasible, SBOM, threat model, security disclosure process, recovery guide, benchmarks, known limitations, and capability matrix. Feature flags must default safely and be included in reproducibility metadata.

---

## 23. Phased delivery roadmap and exit gates

The source v1.2 roadmap spans foundation, core full-stack extraction, delivery topology, operational truth, security, advanced intelligence, and federation/UX. v1.3 **reorders delivery by system risk and testability**, not by number of advertised integrations.

| Phase | Deliverable | Required exit gate | Must NOT block on |
| --- | --- | --- | --- |
| **P0.1 — Architecture contracts** | Requirements, schemas, types, ADRs, error taxonomy, module boundaries. | Schema lint; contract golden fixtures; signed-off threat-model baseline. | Web UI, telemetry, embeddings. |
| **P0.2 — Durable core** | Versioned JSONL, atomic HEAD, graph validation, revision reads, replay, backup/recovery, migrations. | G0: crash/restore/migration tests. | Hosted team sync. |
| **P0.3 — Structural analysis** | Scanner, TS/JS + Python candidates, resolver, hash-based updates, capability reporting. | G0: deterministic fixtures and incremental equivalence. | LLM. |
| **P0.4 — Query-first interfaces** | SQLite FTS/adjacency, query planner, budgets, CLI and MCP (with scoped auth). | G1: API parity, budget and relevance tests. | Rich UI. |
| **P0.5 — Hybrid structural watcher** | File/Git watchers, source fingerprint reconciliation, journaling, `esc watch` lifecycle, isolated worktrees. | G0/G6: restart, missed-event, incremental equivalence and watcher isolation. | Any LLM. |
| **P1.1 — Change safety** | Cross-domain impact, architecture rules, test selection, explicit freshness gates. | G2: impact/rule/test fixtures. | Runtime tracing. |
| **P1.2 — Continuity** | Task events, leases/fencing, checkpoints, decisions, handoffs. | G3: concurrency/recovery and handoff benchmark. | Shared-hosting features. |
| **P1.2b — Agent-assisted synchronization** | Authenticated agent hooks and pull protocol, bounded semantic requests, assessment provenance, backlog and consent UI. | G5/G6: agent-unavailable, no-egress, attribution, prompt safety and completion gates. | Dedicated ESC LLM or generic model automation. |
| **P1.3 — Full-stack adapters** | OpenAPI, SQL, selected backend/frontend, CI, IaC/container/gateway adapters. | G4: published capability matrix with L1/L2 fixture coverage. | Cloud APIs. |
| **P1.4 — Production hardening** | Secret controls, audited integrations, packaging, a11y, diagnostics, runbooks, performance corpus. | G5: security review and reproducible metrics. | Optional embeddings. |
| **P2 — Operational intelligence** | Deployment/test/OTel/incident imports with time+environment semantics. | G4/G5 extensions: declared/deployed/observed conflict tests. | Team federation. |
| **P3 — Scale and federation** | Multi-repository links, collaboration service, advanced UI and optional retrieval extensions. | Separate multi-host architecture and threat-model approval. | Not part of v1.3 initial release. |

**Release sequencing rule:** Never delay the deterministic, secure, single-host CLI/MCP core to chase visualization, LLM enrichment, runtime coverage, or multi-host federation. A v1.3 initial release may ship with **partial adapter coverage** if its matrix and limitations are explicit and all applicable P0/P1 gates pass.

---

## 24. Risks, failure modes, and design mitigations

| Risk | Likelihood / impact (qualitative) | Countermeasure / owner |
| --- | --- | --- |
| Canonical store partially written | Medium / Critical | Immutable revision staging, atomic HEAD, fsync tests, restore runbook — Storage. |
| Revision or lease race loses declared decisions | Medium / High | CAS and fencing tokens, append-only events — Coordination. |
| Adapter claims unsupported relationship | High / High | Capability matrix, source evidence, golden tests, unresolved state — Extraction. |
| Dynamic behavior missed statically | High / Medium | Unknown labels, contract/test/optional runtime evidence — Intelligence. |
| Deployed state confused with manifest | Medium / High | Three separate evidence planes, environment/time labels — Ingestion. |
| Prompt injection / secret egress | High / Critical | Untrusted-data boundary, redaction, egress consent, adversarial suite — Security. |
| Local MCP unauthorized writes | Medium / Critical | Auth, scopes, Host/Origin controls, audit — Interfaces. |
| Cache and canonical revision diverge | Medium / High | Manifest fingerprint, projection rebuild — Storage. |
| Monorepo scan/query growth | High / Medium | Scoped scans, bounded traversal, indexed projections, metrics — Performance. |
| Inferred risk blocks valid release | Medium / High | Blocking only with approved deterministic evidence — Governance. |
| Migrating v1.2 loses history | Medium / Critical | Copy-first migration, audit mapping, fixtures, backup — Migration. |
| Overlarge scope delays usable product | High / High | Phased gates, no mandatory cloud/LLM/UI — Product/engineering. |
| Watcher misses/duplicates events or creates feedback loop | High / High | Hash reconciliation, dedup, `.esc` exclusions, startup scan and chaos tests — Sync. |
| Agent bridge claims ability to contact an unavailable model | High / High | Capability handshake, pull-first contract, pending queue and explicit status — Integrations. |
| Stale/foreign agent assessment contaminates graph or decisions | Medium / Critical | Source fingerprint, worktree/task scope, untrusted provenance, evidence validation and CAS — Security/coordination. |
| Semantic requests unexpectedly exhaust user plan | Medium / Medium | Hybrid checkpoint batching, no background model calls, token/call caps and user opt-out — Product. |
| External telemetry leaks or costs too much | Medium / High | Opt-in, metadata-only, bounded retention, sample reporting — Integrations. |
| Too many public command shapes drift | Medium / Medium | Shared application handlers, generated contracts, parity suite — Developer experience. |

Review risk status at each phase gate; the table is a proposed risk register. High-severity unresolved issues block production claims or require recorded authorized exceptions where policy permits.

---

## 25. Open architecture decisions requiring approval

| ID | Decision | Recommended default | Decision owner / timing |
| --- | --- | --- | --- |
| OD-01 | Exact Node.js LTS, TS compiler, and tested OS/filesystem matrix | Pin supported LTS and local filesystem types. | Engineering lead before P0.2. |
| OD-02 | First supported language/framework versions | TS/JS and Python; selected OpenAPI/SQL fixtures. | Adapter lead before P0.3. |
| OD-03 | Canonical JSON serializer | RFC 8785-compatible JCS with golden cross-language tests. | Storage/schema lead before P0.2. |
| OD-04 | Revision checkpoint frequency and compaction policy | Optimize after replay/size benchmarks; protect referenced history. | Storage lead before P1.4. |
| OD-05 | Session/model tokenizer support | Exact approved tokenizer or conservative labelled estimate. | Retrieval lead before G1. |
| OD-06 | MCP transport/spec and legacy compatibility | Pin 2026-07-28 target, test installed SDK and clients. | Integrations lead before public MCP release. |
| OD-07 | Default graph sharing policy | Local default; Git-committed canonical store opt-in per repo. | Product/security before initial release. |
| OD-08 | Connector selection / retention | No default cloud/OTel ingestion; explicit opt-in and short retention. | Security/SRE before P2. |
| OD-09 | Hardware and corpus for performance gates | Public fixtures and reproducible benchmark machine. | QA/performance before P1.4. |
| OD-10 | First UI scope | Minimal accessible evidence/impact/task views after core API. | Product before UI work. |
| OD-11 | Team/multi-host strategy | Defer; evaluate transactional backend and tenant isolation separately. | Architecture board before P3. |
| OD-12 | Distribution/upgrade channel | Verified package manager distribution; binaries when feasible. | Release engineering before P1.4. |
| OD-13 | Watcher auto-start mechanism for supported OS | Hybrid policy default, but enable/register watcher only with explicit user approval. | Integrations/security before P0.5. |
| OD-14 | Agent adapter and lifecycle support matrix | Pull-first MCP + explicit agent hooks; no unsupported background model invocation. | Agent integrations before P1.2b. |
| OD-15 | Semantic request caps and coalescing defaults | 1 s debounce, 10 s max batch, one request per task/change set; tune with benchmarks. | Product/performance before G6. |

**Approval rule:** Unresolved choices that affect public schema, transaction durability, authorization, or test validity cannot be silently decided in an implementation PR. Record an ADR and update relevant acceptance tests.

---

## 26. Definition of done — ESC v1.3

ESC v1.3 is **production-ready for a declared release profile only if all applicable items below are verified**:

- [ ] Product scope, supported platforms, adapters, capability levels, and exclusions are published.
- [ ] `esc init`, offline structural scan, query, update, verify, inspect, and export work with no model provider configured.
- [ ] Canonical graph and task records have validated schemas, stable scoped IDs, evidence pointers, and explicit freshness/uncertainty.
- [ ] Commit protocol passes supported crash and concurrent-writer tests with no loss of last committed revision.
- [ ] SQLite can be deleted and rebuilt from canonical history with identical query semantics for the supported corpus.
- [ ] v1.0–v1.2 fixtures migrate to v1.3 with preserved decisions/history and verified rollback path.
- [ ] Supported adapters pass deterministic golden fixtures and published coverage limits; unsupported artifacts are labelled.
- [ ] Incremental deterministic output equals full-scan output over the randomized fixture suite.
- [ ] Query ranking is explainable, revision-pinned, source-aware, and server-budgeted; omissions/truncations are visible.
- [ ] Impact, rule, and test-recommendation outputs are directional, evidence-linked, and reproducible.
- [ ] Multi-agent tasks, checkpoints, fencing, conflict reports, and handoffs survive restart and pass acceptance tests.
- [ ] Hybrid mode is the documented default; watcher enable/disable/status/reconcile work and do not imply an inactive process is running.
- [ ] File/Git/worktree changes synchronize source-grounded structure offline; missed events, crashes and branch switching reconcile to the full-scan result.
- [ ] Supported agent integrations use capability-checked, authenticated, scoped pull/hooks; unsupported/offline agents leave visible pending work with no automatic provider calls.
- [ ] Semantic assessments are batched, source/revision-bound, secret-safe and explicitly inferred; false test results or unapproved decisions cannot be promoted.
- [ ] TC-017..032 pass for the declared platform/agent integration support matrix; token/call limits and model-free structural behavior are tested.
- [ ] Declared, deployed, and observed evidence is never silently conflated wherever those optional integrations are enabled.
- [ ] Secret handling, path safety, prompt injection, auth, egress consent, and supply-chain gates pass.
- [ ] API/CLI/MCP behavior and error codes pass common contract tests.
- [ ] Backups, restores, cache rebuilds, and operational diagnostics are tested and documented.
- [ ] Reproducible benchmarks report target vs measured metrics, with no performance claim presented as achievement until measured.
- [ ] Accessible UI alternatives exist for any shipped visual features.
- [ ] Threat model, ADRs, schemas, compatibility matrix, and runbooks are reviewed and available to maintainers.

**Release principle:** Feature count does not establish production readiness. **Integrity, security, reproducibility, evidence quality, migration safety, and measured task outcomes do.**

---

## Appendix A. Reference DTO and schema-contract examples

> These are **minimum viable illustrative interfaces**. Before implementation, generate exhaustive JSON Schema with `additionalProperties` policy, discriminator rules, max lengths, ID canonicalization tests, and explicit field nullability. A TypeScript interface alone is **not** a wire-schema validator.

### A.1 Common types

```typescript
type SchemaVersion = "1.3.0";
type Revision = number;               // positive committed integer
type StableId = string;               // normalized by one canonical ID library
type ISODateTime = string;            // RFC 3339 UTC timestamp

type Freshness =
  | "fresh" | "stale" | "unverified" | "expired"
  | "conflicting" | "orphan" | "parse_error" | "quarantined";

type Provenance =
  | "parsed" | "declared" | "inferred" | "tested"
  | "deployed" | "observed" | "derived";

interface SourceScope {
  repo_id: StableId;
  branch?: string;
  worktree_id?: string;
  source_commit?: string;
  dirty_fingerprint?: string;
  environment?: StableId;
}

interface EvidenceRecord {
  schema_version: SchemaVersion;
  record_type: "evidence";
  id: StableId;
  kind: "static" | "test" | "deployment" | "runtime" | "declaration";
  source_system: string;
  source_locator: string;
  source_digest?: string;
  source_revision?: string;
  environment?: StableId;
  observed_at?: ISODateTime;
  ingested_at?: ISODateTime;
  adapter_version?: string;
  redaction_policy_version: string;
}

interface ClaimRecord {
  schema_version: SchemaVersion;
  record_type: "claim";
  id: StableId;
  subject_id: StableId;
  predicate: string;
  value?: unknown;
  provenance: Provenance;
  verification: "source_verified" | "reviewed" | "inferred" | "unverified";
  freshness: Freshness;
  evidence_ids: readonly StableId[];
  confidence?: number | null;          // only meaningful when policy defines it
  environment?: StableId;
  valid_from?: ISODateTime;
  valid_to?: ISODateTime | null;
  observed_at?: ISODateTime;
}
```

### A.2 Graph update request / response

```json
{
  "schema_version": "1.3.0",
  "operation_id": "op:07ac02f4",
  "expected_revision": 41,
  "source_scope": {
    "repo_id": "repo-main",
    "branch": "main"
  },
  "paths": ["src/auth/login.ts"],
  "mode": "incremental",
  "allow_optional_enrichment": false
}
```

```json
{
  "schema_version": "1.3.0",
  "operation_id": "op:07ac02f4",
  "status": "committed",
  "revision": 42,
  "manifest_sha256": "sha256:...",
  "changed_nodes": 7,
  "changed_edges": 4,
  "unresolved_relations": 1,
  "projection_status": "healthy",
  "warnings": ["1 dynamic import remained unresolved"]
}
```

### A.3 Standard error response

```json
{
  "schema_version": "1.3.0",
  "error": {
    "code": "REVISION_CONFLICT",
    "message": "Expected revision 41 but the project is now at revision 42.",
    "retryable": true,
    "details": {
      "expected_revision": 41,
      "current_revision": 42,
      "conflicting_entity_ids": ["file:repo-main:src/auth/login.ts"]
    }
  },
  "request_id": "req:2e049"
}
```

### A.4 Suggested schema invariants

| Invariant | Validation rule |
| --- | --- |
| Unique IDs | No two active records with same typed ID within a revision/scope. |
| Edge referential integrity | Endpoints exist in target snapshot, or relationship is explicitly unresolved/historical. |
| Claim evidence | Required evidence IDs exist and agree on source scope; inferred/declared exceptions explicitly typed. |
| Provenance | `deployed` requires environment and deployment source; `observed` requires source, time, sampling metadata if applicable. |
| Source integrity | Source-backed line ranges ordered; file hash and parser fingerprint recorded. |
| Version | Schema known and compatible; unknown newer version is read-only or rejected. |
| Identity | Canonical path/ID encoding, repo qualifications, no traversal components. |
| Tombstone | A delete has known prior entity or explicitly tolerant replay semantics. |
| Events | Valid task transition, actor, unique operation ID, deterministic per-revision order. |
| Redaction | No secret-classified field admitted into canonical graph or export. |

---

## Appendix B. Worked end-to-end example: authentication contract change

### B.1 Engineering request

**Task:** Change refresh-token lifetime from 7 to 14 days while preserving token rotation/revocation, frontend session behavior, API compatibility, database/cache TTL alignment, and deployment verification.

**Scope:** Browser/frontend, gateway/API contract, backend token issuance/validation, persistence/cache, configuration, tests, security decisions, optional deployment evidence. **No assumption** is made that a schema migration is necessary or that a production deployment exists.

### B.2 Evidence-backed flow

```mermaid
flowchart LR
  F[Login / refresh UI] --> C[Auth client]
  C --> G[Gateway route]
  G --> E[Refresh endpoint]
  E --> S[Auth service]
  S --> T[Token store / DB or cache]
  S --> CFG[Expiry configuration]
  S --> TEST[Auth and rotation tests]
  E --> CONTRACT[OpenAPI contract]
  S -. if deployed .-> DEP[Deployment artifact]
  DEP -. if instrumented .-> OBS[OTel metrics/traces]
```

The diagram is a **planned evidence path**. Individual edges require actual parser, config, test, deployment, or runtime evidence before they become verified claims.

### B.3 Expected ESC workflow

```bash
esc task start "Change refresh-token lifetime from 7 to 14 days"
esc query "refresh token duration and rotation" --budget 1800 --format json
esc impact config:repo-main:AUTH_REFRESH_TTL --depth 4
esc tests recommend --target config:repo-main:AUTH_REFRESH_TTL
# Developer / agent edits source using normal engineering tools.
esc update src/ --expected-revision 42
esc rules check
esc verify --deep
esc task checkpoint --task task:refresh-token-lifetime --summary "Updated TTL; integration tests pending"
esc task handoff --task task:refresh-token-lifetime --budget 1500
```

### B.4 Acceptance scenarios

| Scenario | Expected behavior |
| --- | --- |
| Unit: expiry boundary | Exact accepted/rejected time bounds match the new policy. |
| Unit: rotation/revocation | Rotation does not inadvertently extend invalidated tokens. |
| Integration: persistence | Database/cache expiry and cleanup honor the same configured policy. |
| API contract | Response fields and status codes remain compatible or explicit version migration exists. |
| Browser/E2E | Client refresh and logout behavior does not create stale-session loops. |
| Security | Sensitive tokens not logged or stored in ESC graph; rule exceptions reviewed. |
| Deployment | Release artifact digest/env recorded if connector enabled; source merge is not treated as live deployment. |
| Runtime | Any observed session errors/metrics linked with time, environment, and sampling limits. |

The completion gate distinguishes **recommended** from **executed** tests, reports residual risk, and records last verified revision.

---

## Appendix C. Failure-injection plan for the canonical store

| Injection point | Fault | Expected durable state | Verification command |
| --- | --- | --- | --- |
| Validation | Malformed evidence type | No mutation to HEAD or graph. | `esc verify --deep` |
| Before staged write | Disk full | Old revision visible. | Read HEAD + manifest. |
| During delta write | Partial JSONL line | Uncommitted staging only. | Restart + verify. |
| After data sync | Process kill before manifest | Old revision; orphan staging ignored. | Restart + verify. |
| After revision rename | Process kill before HEAD | Old revision; new dir unreferenced. | Restart + verify. |
| After HEAD rename | Process kill before SQLite | New revision committed; cache out of date/rebuildable. | `esc cache rebuild` |
| Cache write | SQLite corruption | Canonical JSONL intact. | Delete/rebuild cache; compare queries. |
| Head integrity | Corrupt manifest hash | Writes disabled, verified backup recovery. | `esc backup restore --dry-run` |
| Concurrent writers | Same expected revision | One commit; one `REVISION_CONFLICT`. | Parallel integration test. |
| Idempotency replay | Same op ID and same payload | Same prior commit result, no new revision. | Contract test. |
| Idempotency key reuse | Same op ID, different payload | `IDEMPOTENCY_MISMATCH`. | Contract test. |
| Expired lease | Old fencing token | Mutation rejected without losing events. | Concurrency test. |

**Durability test limitation:** crash testing must include the actual supported filesystem/OS combination. A passing simulated fault test does not prove power-loss persistence on an untested filesystem.

---

## Appendix D. Configuration example

```yaml
schema_version: "1.3.0"
project:
  id: repo-main
  root: "."
  graph_visibility: local_only

security:
  network_access_default: deny
  allow_external_llm: false
  no_telemetry: true
  ignore_sensitive_paths:
    - "**/.env*"
    - "**/secrets/**"
    - "**/*private_key*"
  require_client_auth_for_mcp: true

sync:
  mode: hybrid                     # default policy; explicit activation is separate
  watcher:
    enabled: false                # user must run esc watch enable or approve agent-managed start
    debounce_ms: 1000             # illustrative, unbenchmarked
    max_batch_ms: 10000
    reconcile_interval_minutes: 10
    reconcile_on_start: true
    watch_git_context: true
    ignore_esc_directory: true
  agent_enrichment:
    enabled: true                 # may queue; never calls a provider by itself
    delivery: agent_pull_or_hook  # supported, authenticated active user-agent integration
    on_task_checkpoint: true
    on_implementation_submitted: true
    on_high_impact_before_completion: false
    max_requests_per_change_set: 1
    max_request_tokens: 800       # bounded metadata supplied to agent
    allow_provider_fallback: false
    accept_human_decisions_automatically: false

analysis:
  default_no_llm: true
  incremental: true
  adapters:
    ts-js: { enabled: true }
    python: { enabled: true }
    openapi: { enabled: true }
    sql: { enabled: true }
  max_file_bytes: 2000000           # proposed safe default, subject to profiling

retrieval:
  default_budget_tokens: 1800
  max_budget_tokens: 8000
  max_graph_hops: 4
  max_candidate_nodes: 500
  include_inferred_by_default: false

storage:
  canonical: versioned_jsonl
  projection: sqlite
  backup_before_migrate: true
  integrity_mode: strict

integrations:
  deployment: { enabled: false }
  otel: { enabled: false }
  security_scanners: { enabled: false }
```

Numeric values here are **proposed configuration defaults**, not proven performance limits. The final shipped configuration must expose its effective limits, all connected egress destinations, and schema version. Projects may opt in to a controlled model provider or hosted connector after explicit approval. **Hybrid mode has no implicit egress and does not guarantee an active watcher**: `enabled: false` is the secure installation default; after explicit `esc watch enable`, structural monitoring runs locally. Queued semantic requests are exposed to supported user-owned agents only when they attach with the required capabilities.

---

## Appendix E. Architecture decision template

```markdown
# ADR-XXX — Decision title

- Status: proposed | accepted | superseded
- Date: YYYY-MM-DD
- Owner: team or accountable individual
- Related requirements: FR-xx, NFR-xx
- Related graph/schema versions:

## Context
What engineering problem, constraints, and evidence motivate this choice?

## Decision
What exactly will be implemented and where are its boundaries?

## Alternatives considered
List realistic alternatives with measurable trade-offs.

## Consequences
Positive outcomes, known costs, failure modes, migration impact.

## Verification
Named tests, fixture revisions, operational or performance measurements.

## Revisit trigger
Specific condition that justifies reconsidering the decision.
```

Every accepted decision is linked into the ESC `decision` entity graph. An older decision remains readable when superseded; its replacement must be explicit.

---

## Appendix F. v1.2-to-v1.3 requirement continuity map

| v1.2 source section | Preserved intention | Concrete v1.3 treatment |
| --- | --- | --- |
| §§1–3 Vision, evolution, principles | Local-first, source-grounded, model-neutral, backward-compatible | §§0–3 scope, FR/NFR, ADRs and explicit constraints. |
| §4 System architecture | Layered graph + intelligence + adapters + CLI/MCP | §§4–5 modular monolith, dependency rules and write authority. |
| §5 Canonical graph model | Typed full-stack nodes, edges, provenance, environment/time | §6 claims/evidence/IDs, Appendix A records and schema invariants. |
| §6 Full-stack domains | Frontend through security and production | §§5/9/14 capability matrix and separated evidence planes. |
| §7 Declared/deployed/observed | Distinct levels of system truth | §14 operational evidence and conflict semantics. |
| §8 Ingestion pipeline | Deterministic parse → link → validate → commit | §§8–10 atomic transaction and adapter pipeline. |
| v1.3 ADR-013/014 extension | User-agent semantic enrichment and Git-style automatic change detection are newly selected designs beyond v1.2 | §§10.5–10.11, 13.5–13.6, 16–17 and Appendix H; G6. |
| §9 Context retrieval | Hybrid, task-specific and token budgeted | §11 deterministic query plan, ranking and wire envelope. |
| §10 Impact and rules | Cross-stack change paths and constraints | §12 typed directional explanations and deterministic blocking. |
| §11 Tests | Relevance and executed-vs-discovered distinction | §§12/21 test selection and verification gates. |
| §12 Temporal/incident | Time-aware runtime and incident correlation | §14 time/env-aware evidence and bounded integrations. |
| §13 Multi-agent | Task state, handoffs, leases and fencing | §§8/13 durable task state machine and CAS/fences. |
| §14 Repair | Detect/recover stale or broken graph state | §§8/10 fault/repair policy and recovery protocol. |
| §15 Monorepo/multi-repo | Scoped cross-package graphs and future federation | §§7/10 source-context overlays, P3 federation. |
| §16 Storage and revisions | Canonical JSONL, disposable SQLite, history | §§7/8 precise JSONL atomicity and migration. |
| §17 Security | Path safety, local-first, no hidden egress, auth | §15 threat model and release-blocking tests. |
| §18 Performance | Incremental and bounded workloads | §18 measurement corpus and provisional targets. |
| §§19–20 Interfaces/UI | CLI, MCP, local API and human graph explorer | §§16–17 shared contracts, error semantics, accessibility. |
| §21 Testing | Benchmarks, correctness and migration tests | §21 traceability, fault/security suites and gates. |
| §§22–25 Roadmap, risks, open decisions, DoD | Phased, measurable production readiness | §§23–26 release gates, risk register and checklist. |
| Appendices A–F | Login flow, token-change task, record, CLI, Graphify lessons, glossary | Appendices A–G more precise contracts, worked task, fault tests and terminology. |

**Compatibility caution:** The v1.3 storage directory/transaction format and claim-record model are new *proposals*, not literal reproductions of v1.2's example layout. Migration and verification are therefore mandatory, not optional.

---

## Appendix G. Glossary and external engineering references

### G.1 Glossary

| Term | Meaning |
| --- | --- |
| Canonical graph | Authoritative revision-addressed JSONL state of nodes, edges, claims, evidence and history. |
| Claim | One typed assertion whose provenance and supporting evidence can be inspected. |
| Evidence | Immutable source/test/deployment/runtime/declaration reference supporting a claim. |
| Revision / HEAD | Immutable committed graph state and atomically published pointer to the current revision. |
| Projection | Rebuildable SQLite index, visualization or summarized read model. |
| Source context | Repository, branch/worktree, source commit, dirty fingerprint, and parser/config fingerprints. |
| Freshness | Whether a claim's source/time/environment assumptions remain current under its policy. |
| Capability level | Declared adapter support depth: discover, parse, resolve, validate, observe. |
| Impact path | Directed evidence-backed path connecting a change to a potential dependent effect. |
| Fencing token | Monotonic lease generation used to reject stale writers. |
| Idempotency key | Operation identifier preventing repeated command execution from creating duplicate commits. |
| Declared architecture | What repository/configuration states should be present. |
| Deployed architecture | What a deployment/control-plane record says was actually released in an environment. |
| Observed architecture | What bounded, sampled runtime telemetry demonstrates happened. |
| Handoff | Portable event-derived task summary for a successor agent/session. |
| Hybrid Live Sync | Default policy: automatic local structural reconciliation plus selectively requested user-agent semantic assessment. |
| Watcher spool | Recoverable local operational metadata; not the canonical source of graph truth. |
| Agent bridge | Authenticated hook/pull interface linking an active compatible user agent to bounded requests. |
| Change set | Repository/worktree/revision/fingerprint-scoped group of changes deduplicated for scanning and semantic work. |
| Semantic assessment | Agent-reported explanation and candidates; untrusted/inferred until independently verified. |
| Acceptance gate | Set of measured tests/evidence required before a capability/release can claim completion. |

### G.2 Source basis and external specifications

**Primary design basis:** *ESC — Full-Stack Engineering Intelligence: Unified Architecture & Production Specification, v1.0 → v1.2*, dated **22 November 2026**, supplied in this conversation. The v1.1 source was also supplied previously. v1.3-specific component choices, transaction design, schemas, and implementation sequencing are newly proposed here.

**External specifications consulted for design alignment (not statements of full product compliance):**

1. **JSON Canonicalization Scheme (RFC 8785)** — deterministic JSON serialization, https://www.rfc-editor.org/rfc/rfc8785.html
2. **Model Context Protocol specification release, 2026-07-28** — stateless protocol core and authorization improvements, https://blog.modelcontextprotocol.io/posts/2026-07-28/
3. **OpenTelemetry semantic conventions** — source of shared attribute definitions and versioning considerations, https://opentelemetry.io/docs/specs/otel/semantic-conventions/
4. **OpenTelemetry versioning and stability** — compatibility guidance when instrumenting or importing versioned telemetry, https://opentelemetry.io/docs/specs/otel/versioning-and-stability/

No supplied PDF is treated as a verified account of implemented code, passing tests, existing packages, or achieved benchmarks. This document is an **engineering specification to implement and validate**.

---

## Appendix H. Hybrid Live Sync: normative integration examples and acceptance fixtures

> This appendix defines the v1.3 **proposed** interoperability contract for ADR-013/014. Versions, example IDs, quotas and times below are design examples, not evidence of a running integration. The typed DTOs in §16.1.1 and tests in §21.2.1 are normative for the declared release profile.

### H.1 Installation and default user journey

```bash
# Initial install creates graph/config and reports sync state.
esc init
esc scan --no-llm
esc watch status             # inactive until explicitly enabled

# Explicit, local consent to running a project watcher.
esc watch enable --scope .
esc watch status --format json

# Human/agent changes source; watcher automatically commits verified structural revision.
# No ESC-owned LLM key or provider call is required.

# Agent integration may attach during an active coding session:
#   esc_agent_attach -> esc_sync_pull_assessment -> esc_sync_submit_assessment
# If it cannot attach, requests remain pending and next session is notified.
esc sync pending --format json

# Manual override and safety operations remain available.
esc watch reconcile --scope .
esc watch disable
```

`esc watch enable` must explain OS-user service registration, resource use, watched root, ignore policy and how to stop it. It MUST NOT install a privileged daemon, read excluded secret directories, change shell startup files, or establish outbound connectivity without explicit consent. A watcher that exits unexpectedly is reported as failed; `sync.mode=hybrid` alone never asserts it is running.

### H.2 Agent session registration (illustrative JSON)

```json
{
  "schema_version": "1.3",
  "agent_session_id": "session:agent-9",
  "agent_id": "agent:user-coding-agent",
  "repo_id": "repo-main",
  "worktree_id": "worktree:dev",
  "task_id": "task:0471",
  "capabilities": ["assessment.pull", "assessment.submit", "task.hooks"],
  "protocol_version": "1.3",
  "ttl_seconds_requested": 900
}
```

The **server** authenticates the integration principal, validates repository/task scope, decides the permitted TTL and issues an opaque session handle. It MUST NOT trust a client-reported expiration time or model name. The server does not attempt to operate an agent that lacks a supported pull/hook channel. An MCP registration tool is only an ESC application function exposed to the client; it is not a guarantee of server-initiated client prompting.

### H.3 Pending assessment request and response

Request available via `esc_sync_pull_assessment` or authorized HTTP polling:

```json
{
  "schema_version": "1.3",
  "request_id": "enrich:0471-a",
  "change_set_id": "cs:9c11",
  "repo_id": "repo-main",
  "worktree_id": "worktree:dev",
  "task_id": "task:0471",
  "graph_revision": 182,
  "source_fingerprint": "sha256:source-snapshot",
  "reason": "implementation_submitted",
  "diff_summary": "Modified auth/login.ts and auth/session.ts; added tests/auth.test.ts. Parsed route and imports changed.",
  "evidence_refs": ["file:src/auth/login.ts", "file:src/auth/session.ts"],
  "max_tokens": 800,
  "privacy": {"source_excerpt_included": false, "approved_scope": "worktree:dev"}
}
```

The agent's response:

```json
{
  "schema_version": "1.3",
  "request_id": "enrich:0471-a",
  "change_set_id": "cs:9c11",
  "agent_session_id": "session:agent-9",
  "operation_id": "op:assessment-0471",
  "source_fingerprint": "sha256:source-snapshot",
  "intent": "Introduce server-managed login sessions",
  "behavior_summary": "Login creates a session, and requests validate that session.",
  "candidate_affected_flows": ["flow:login"],
  "rationale": "Keep session verification on the server.",
  "proposed_decisions": ["Consider HTTP-only session cookies; review with owner."],
  "reported_test_commands": ["npm test -- auth.test.ts"],
  "risks": ["Session expiry behavior not independently verified"],
  "open_questions": ["Confirm session lifetime with maintainer"]
}
```

Validation MUST reject unknown fields that attempt to elevate authority, unsupported contract versions, oversized text, unauthorized scopes, mismatched `source_fingerprint`/`request_id`, and non-existent evidence references. The server records the response as `inferred` with `agent_reported` attribution at the pinned revision; only independently discovered test-run evidence can establish that a test was executed or passed. To approve a decision, a separate authorized `decision.declare` action is needed. No source file is edited by these assessment operations.

### H.4 Idempotency, conflict, and status envelopes

Success example:

```json
{
  "schema_version": "1.3",
  "request_id": "enrich:0471-a",
  "change_set_id": "cs:9c11",
  "status": "recorded",
  "graph_revision": 183,
  "recorded_claim_ids": ["claim:auth-session-purpose"],
  "provenance": "inferred",
  "attribution": "agent_reported",
  "verification": "unverified"
}
```

Superseded example (HTTP `409`, MCP/CLI typed error mapping):

```json
{
  "error": {
    "code": "ASSESSMENT_SUPERSEDED",
    "message": "Source changed since the assessment request; no semantic claim was committed.",
    "retryable": false,
    "current_source_fingerprint": "sha256:new-source-snapshot"
  }
}
```

**Status reporting:** `sync.status` includes enabled/running state, git/worktree identity, last source fingerprint/revision/reconcile timestamp, pending counts grouped by state, last error, whether an agent can receive requests, and token/call budget remaining. It MUST distinguish `watcher_running=false` from `sync.mode=hybrid`, and `semantic_pending` from structural staleness.

### H.5 Deterministic reconciliation pseudocode

```text
on watch event / Git signal / periodic tick / startup:
  scope := resolve_authorized_repo_worktree()
  if watch queue overflows or journal invalid: mark reconcile_required(scope)
  candidates := discover_safe_paths(scope, ignore_policy)
  before := last_committed_source_fingerprint(scope)
  after := hash_relevant_source(scope, candidates)
  if before == after: acknowledge batch; stop
  change_set := stable_change_set(scope, before, after, candidate_diff)
  delta := parse_and_resolve(change_set, previous_verified_graph)
  if source_fingerprint_changed_while_parsing(): retry_or_mark_incomplete()
  else:
    graph_writer.commit(delta, expected_revision, operation_id)
    record_successful_source_checkpoint(scope, new_revision)

on validated checkpoint / implementation-submitted / explicit request:
  if stable_change_set and agent_enrichment.enabled:
    record_canonical_assessment_request(change_set_id, policy_fingerprint)
    if supported_authorized_agent_attached(): offer_via_hook_or_pull()
    else: state := pending_agent

on authorized agent assessment:
  check request / fingerprint / task / worktree / permissions / TTL / budget
  validate payload schema and evidence references; redact unsafe content
  commit only inferred/agent-reported claims and event, with operation-ID CAS
  allow task completion only through separately configured verification gate
```

The source fingerprint is calculated over stable canonical paths and accepted contents/config relevant to the scope; temporary presentation/cache metadata and ignored files are not included. A committed structural graph may lag an actively changing worktree; the status MUST expose that lag and avoid claiming freshness until a stable source snapshot is observed.

### H.6 Acceptance fixtures and release evidence

Test repositories must include: (1) source edits and bursts, (2) rename/delete and Git merge, (3) two worktrees, (4) ignored/secret/symlink paths, (5) malicious prompt injections, (6) parser errors and watcher queue overflow, (7) task lifecycle with tests executed/unexecuted, and (8) no-agent/offline-agent sessions. Use deterministic test clocks and inject missing/reordered filesystem events. For every test, assert both normalized canonical graph equivalence and visible status/error semantics, with zero unapproved network/model calls captured.

**Minimum required artifacts for G6 sign-off:** passing TC-017–TC-032 suite, adapter/OS/filesystem support matrix, agent capability matrix (which integrations actually supply hooks/polling), permission/consent test report, no-egress and secret-fixture trace, resume/reconcile logs, workload latency and watcher CPU/memory measurements, and a documented user recovery path. All measured numbers must be labelled with corpus, workload, hardware and version; unsupported agent functionality must be reported as unsupported rather than emulated by a dedicated paid model.

---

## Final architectural position

**ESC v1.3 is a source-grounded, modular software engineering intelligence platform whose primary contract is correct, explainable, revision-consistent context—not the size of its graph.** It preserves the local-first, portable JSONL and cross-stack vision of v1.0–v1.2 while making the system buildable through explicit boundaries, atomic transactions, typed evidence, bounded retrieval, least-privilege interfaces, recovery behavior, and measured release gates. Its **default Hybrid Live Sync** detects and reconciles local edits without any model dependency and requests bounded semantic understanding from a supported user-owned agent at meaningful task boundaries; no extra ESC-owned model service is required. Optional LLM and runtime integrations enrich the model but never become its authority.

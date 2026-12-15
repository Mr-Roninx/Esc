# ESC — Full-Stack Engineering Intelligence

**Unified Architecture & Production Specification**  
**Version:** 1.0 → 1.1 → 1.2  
**Date:** 22 November 2026  
**Scope:** Original v1.0 architecture, v1.1 production evolution, and proposed v1.2 full-stack expansion

*Persistent, evidence-backed project memory for coding agents*  
*Local-first · Model-agnostic · Incremental · Token-budgeted*

> **Document status:** Consolidated target specification—not a claim that Esc is already implemented. MUST denotes a requirement, SHOULD a recommendation, and MAY an option. Proposed performance targets require independent measurement.

## Contents

- [Document control and reading guide](#document-control-and-reading-guide)
- [Executive summary](#executive-summary)
- [1. Product vision, problem and outcomes](#1-product-vision-problem-and-outcomes)
- [2. Version evolution and compatibility](#2-version-evolution-and-compatibility)
- [3. Design principles and precedence](#3-design-principles-and-precedence)
- [4. System architecture](#4-system-architecture)
- [5. Canonical graph data model](#5-canonical-graph-data-model)
- [6. Full-stack intelligence domains](#6-full-stack-intelligence-domains)
- [7. Declared, deployed and observed architecture](#7-declared-deployed-and-observed-architecture)
- [8. Analysis and ingestion pipeline](#8-analysis-and-ingestion-pipeline)
- [9. Task-aware context retrieval and token economy](#9-task-aware-context-retrieval-and-token-economy)
- [10. Impact analysis and architecture constraints](#10-impact-analysis-and-architecture-constraints)
- [11. Test intelligence and verification](#11-test-intelligence-and-verification)
- [12. Runtime, temporal and incident intelligence](#12-runtime-temporal-and-incident-intelligence)
- [13. Multi-agent coordination and task continuity](#13-multi-agent-coordination-and-task-continuity)
- [14. Self-healing, repair and graph integrity](#14-self-healing-repair-and-graph-integrity)
- [15. Monorepo, multi-repository and workspace model](#15-monorepo-multi-repository-and-workspace-model)
- [16. Storage, schema and revision model](#16-storage-schema-and-revision-model)
- [17. Security, privacy and trust boundaries](#17-security-privacy-and-trust-boundaries)
- [18. Performance and scalability](#18-performance-and-scalability)
- [19. Interfaces and command surface](#19-interfaces-and-command-surface)
- [20. Human UI and developer experience](#20-human-ui-and-developer-experience)
- [21. Testing, evaluation and acceptance criteria](#21-testing-evaluation-and-acceptance-criteria)
- [22. Roadmap and release gates](#22-roadmap-and-release-gates)
- [23. Risks and mitigations](#23-risks-and-mitigations)
- [24. Open decisions before implementation](#24-open-decisions-before-implementation)
- [25. Definition of done for Esc v1.2](#25-definition-of-done-for-esc-v12)
- [Appendix A — Example end-to-end flow: user login](#appendix-a-example-end-to-end-flow-user-login)
- [Appendix B — Example task: change refresh-token lifetime](#appendix-b-example-task-change-refresh-token-lifetime)
- [Appendix C — Example task record](#appendix-c-example-task-record)
- [Appendix D — Example repository layout and CLI](#appendix-d-example-repository-layout-and-cli)
- [Appendix E — Comparative design lessons from Graphify](#appendix-e-comparative-design-lessons-from-graphify)
- [Appendix F — Glossary](#appendix-f-glossary)
- [Final architecture statement](#final-architecture-statement)

---

## Document control and reading guide

| Field | Value |
| --- | --- |
| Document | Esc — Full-Stack Engineering Intelligence |
| Coverage | Original v1.0 architecture, v1.1 production evolution, proposed v1.2 full-stack expansion |
| Status | Consolidated target specification; not a statement that the product is already implemented |
| Primary audience | Product architect, engineering lead, implementers, coding-agent maintainers, QA and DevOps |
| Normative terms | MUST = required; SHOULD = recommended; MAY = optional |
| Source basis | User-provided Esc v1.0 architecture PDF and v1.1 specification; v1.2 additions developed in this design; Graphify PDF used only as comparative input |

How to interpret this document: v1.0 and v1.1 sections preserve the original design direction and production upgrades. v1.2 is the proposed extension that brings frontend, backend, databases, APIs, gateways, infrastructure, CI/CD, containers, security and production operations into the same evidence-backed model. Where a capability is a target rather than a verified implementation, it is explicitly labelled as such.

## Executive summary

Esc is a local-first, model-agnostic engineering intelligence and persistent architecture memory layer for coding agents. It maintains a verifiable model of a software system, retrieves only the context needed for a task, tracks work and decisions across sessions, predicts change impact, identifies relevant verification, and keeps its model synchronized with source and operational evidence.

Esc v1.0 established the core graph, deterministic structural extraction, optional semantic enrichment, compact views, CLI/MCP access and incremental updates. Esc v1.1 formalized evidence, task-aware retrieval, architecture constraints, test intelligence, temporal/runtime evidence, multi-agent coordination, graph repair, monorepo support, security and recovery. Esc v1.2 extends the same model across the full software delivery lifecycle: frontend, backend, data, APIs, gateways, networks, cloud resources, infrastructure-as-code, pipelines, containers, deployment, production telemetry, incidents and security posture.

Core operating principle: Analyze once, index incrementally, retrieve selectively, verify continuously. Esc is not a coding agent, a replacement for tests, or a replacement for exact text search. It is the shared, source-grounded context and impact layer used by agents and humans.

| Version | Main contribution | What it adds |
| --- | --- | --- |
| v1.0 — Foundation | Persistent project graph | Typed nodes/edges, file cards, parser-led structure, optional LLM enrichment, JSONL canonical store, SQLite cache, CLI/MCP/UI, incremental sync, task memory and handoff. |
| v1.1 — Production intelligence | Trust, continuity and verification | Evidence envelopes, hybrid task retrieval, strict budgets, impact analysis, architecture rules, test intelligence, runtime/temporal evidence, concurrency, repair, monorepo, security and operations. |
| v1.2 — Full-stack SDLC | Whole-system engineering model | Frontend/backend/database/API/gateway/ network/cloud/DevOps/container/security/ observability/production/incident intelligence and cross-domain task planning. |

## 1. Product vision, problem and outcomes

### 1.1 Problem statement

- Every new coding-agent session or model switch often repeats repository exploration and spends tokens rediscovering known structure.
- An isolated file edit can break distant callers, API contracts, database assumptions, infrastructure configuration or deployment behavior.
- Important design decisions, incomplete work, failed tests and blockers are often trapped in a previous chat context.
- Repository source alone does not fully describe a deployed system: configuration, pipelines, runtime traces, incidents and environment-specific state matter.
- Large context dumps are expensive and noisy; relevant information must be selected by task and bounded by a hard budget.

### 1.2 Product vision and goals

- Maintain one shared, persistent, evidence-backed system model accessible to any compatible agent or human.
- Reduce orientation-token consumption by at least 70% on a defined benchmark suite without reducing task success; this is a target to measure, not a guaranteed result.
- Return the smallest sufficient context slice for a task under a server-enforced token budget.
- Keep the graph fresh through content-hash-driven incremental analysis and explicit staleness checks.
- Connect code structure to user flows, data stores, API contracts, infrastructure, deployments, tests and observed runtime behavior.
- Enable model-independent task resumption, safe multi-agent collaboration, change-impact analysis and verification planning.
- Keep data local by default and make external model/runtime integrations explicit and configurable.

### 1.3 Non-goals

- Esc does not independently implement product changes or replace a coding agent.
- Esc does not replace grep/ripgrep, IDE search, source inspection, tests, static analysis, code review, observability platforms or incident-management systems.
- Esc does not claim a deployment is live merely because a manifest or pipeline definition exists.
- Esc does not treat inferred summaries, generated documentation or LLM output as verified facts.
- Esc is not cloud-dependent; team-hosted services may be optional later.
- Esc does not guarantee correctness simply because its graph is fresh or tests pass.

## 2. Version evolution and compatibility

| Capability | v1.0 foundation | v1.1 evolution | v1.2 extension |
| --- | --- | --- | --- |
| Graph model | Project/module/file/symbol/route/data store/config/flow/usecase/decision/task | Evidence envelopes, test/session/agent/rule/runtime observation | Typed full-stack domains and environment-aware deployment/operations |
| Analysis | Parser-led structural scan; optional LLM enrichment | Adapters, deterministic output, evidence validation and repair | Frontend/framework, SQL, API schema, IaC, pipeline, container and telemetry adapters |
| Retrieval | Keyword + graph neighborhood; compact views | Task-aware hybrid retrieval, ranking, seen sets, deltas, strict budgets | Cross-domain planning, environment filters and task-specific domain packs |
| Change safety | Hashes, stale cards, update hooks | Impact graph, architecture rules, test selection and gates | Cross-stack impact: code → contract → DB → gateway → deployment → runtime |
| Continuity | Task record and handoff packet | Session/agent coordination, leases, checkpoints | Cross-domain task state, release and incident workflows |
| Operations | Local-first, backups, verify | Security/recovery, temporal/runtime intelligence | Declared vs deployed vs observed architecture and incident correlation |
| Scale | Repository graph | Monorepo, scoped scans, revisions | Multi-service/multi-repo federation (phased; avoid premature centralization) |

Compatibility rule: v1.2 extends the canonical graph rather than replacing it. Existing stable IDs and v1.0/v1.1 records must remain readable through explicit schema migrations. New fields are optional until the corresponding adapter can populate them with evidence.

## 3. Design principles and precedence

- Truth is evidence-backed. Static structure comes from parsers; deployed state from deployment records; observed behavior from telemetry; human decisions from explicit declarations. LLMs may summarize or hypothesize, never fabricate structural truth.
- One canonical graph. Views, reports, indexes and UI projections derive from the same versioned source of truth.
- Query, do not dump. Return a task-relevant slice; full graph export is an explicit operation.
- Incremental by default. Content hashes and dependency invalidation drive updates; full scans are repair, migration or explicit audit operations.
- Evidence before assertion. Important nodes, edges and derived fields carry provenance, source locator, revision and freshness.
- Honest uncertainty. Parsed, declared, inferred, tested, deployed and observed evidence remain distinguishable.
- Local-first and secure by default. No telemetry or external transmission unless configured and disclosed.
- Model/provider independence. LLM enrichment is optional behind provider adapters; no provider-specific canonical format.
- Deterministic core. Same source, parser and config versions should produce reproducible structural output.
- Human authority. Explicit human decisions and declared overrides are not silently overwritten by inference.

## 4. System architecture

### 4.1 Logical architecture

```mermaid
flowchart TD
    A["Clients & entry points<br/>Coding agents · CLI · MCP · IDE hooks · Web UI · CI · Runtime connectors"]
    B["Interfaces & policy<br/>Auth/RBAC · Token budgets · Query API · Task API · Write validation · Audit"]
    C["Orchestration & intelligence<br/>Task classifier · Context planner · Hybrid retrieval · Impact engine<br/>Rules engine · Test selector · Handoff/leases · Temporal/incident correlator"]
    D["Analysis & evidence adapters<br/>File scanner · AST/framework · SQL/API · IaC/CI/container · Security · OTel<br/>Optional semantic enrichment · Normalization · Evidence validation"]
    E["Graph core<br/>Typed nodes/edges · Provenance · Freshness · Revisions · Constraints · Rules"]
    F["Persistence<br/>Canonical JSONL · SQLite indexes/cache · Append-only history · Task records<br/>Disposable rendered views · Backups · Optional encrypted evidence blobs"]
    A --> B --> C --> D --> E --> F
```

All writes to parsed or derived graph state MUST pass through a single validated update/transaction service. Read-only clients never mutate graph files directly. UI and agent tools may append declared decisions, task notes and approved annotations through authenticated APIs.

### 4.2 Core services

| Service | Responsibility | Must not do |
| --- | --- | --- |
| Repository scanner | Discover files, scopes, ignores, hashes and workspace boundaries | Read excluded secrets or send source externally by default |
| Adapter registry | Select parser/extractor by language, framework or artifact type | Embed domain-specific assumptions in the core graph engine |
| Extraction pipeline | Parse, resolve, normalize, validate and emit evidence | Let an LLM invent imports, routes, schema or deployment facts |
| Graph update service | Apply deterministic transactions, revisions and invalidation | Allow UI/MCP clients to write derived edges directly |
| Query/retrieval engine | Rank and return bounded subgraphs/cards | Return unbounded full graph by default |
| Impact/rules engine | Traverse affected paths and evaluate constraints | Present inferred risks as proven failures |
| Task orchestrator | Track plan, status, checkpoints, leases and handoff | Depend on chat history as the only durable task state |
| Projection/render service | Generate Mermaid/JSON/HTML and compact agent output | Become a second source of truth |
| Integration adapters | Import CI, deployment, telemetry and security evidence | Assume a third-party system is authoritative without provenance |

## 5. Canonical graph data model

### 5.1 Node taxonomy

| Domain | Node types | Examples / core attributes |
| --- | --- | --- |
| Core repository | project, repository, workspace, module, package, file, symbol | Path, language, hash, parser status, exports, scope, owner |
| Frontend | page, route_view, component, hook, state_store, design_token, asset | Framework, props, state, events, route, design-system token, source range |
| Backend | service, controller, handler, middleware, worker, job, queue, domain_entity | Runtime, entry point, business capability, handler, queue subscription |
| Database/data | database, schema, table, view, column, index, constraint, migration, query | Engine, schema version, columns, keys, migration order, query source |
| API/contracts | api, endpoint, operation, request_schema, response_schema, event_contract | Protocol, method/path, version, auth scheme, schema hash, compatibility |
| Gateway/network | gateway, proxy_route, load_balancer, ingress, dns_record, network, subnet | Host/path match, upstream, port, TLS, routing rule, environment |
| Infrastructure | cloud_resource, iac_resource, storage, secret_reference, identity, permission | Provider, resource ID, region, policy, IaC source, sensitivity label |
| Delivery | pipeline, pipeline_stage, build, artifact, release, deployment, environment | Commit, artifact digest, workflow, stage result, rollout strategy, timestamp |
| Containers/platform | container_image, container, cluster, namespace, workload, service_mesh | Image digest, resource limits, replicas, health checks, ingress link |
| Security | vulnerability, finding, trust_boundary, policy, control, threat | Severity, affected asset, scanner, status, evidence and remediation |
| Production | service_instance, incident, log_source, metric, trace, alert, SLO | Environment, observed time, service version, trace ID, severity, SLI/SLO |
| Verification | test, test_suite, test_run, coverage_record, validation_result | Framework, target, status, commit, timestamp, environment |
| Continuity/governance | flow, usecase, decision, architecture_rule, owner, task, session, agent | Rationale, status, scope, plan, checkpoint, ownership, lease |

### 5.2 Relationship taxonomy

| Relationship family | Types | Meaning |
| --- | --- | --- |
| Structural | imports, calls, extends, implements, part_of, exports | Static code structure and containment |
| Application flow | renders, routes_to, invokes, handles, calls, publishes_to, subscribes_to | Frontend/backend/event execution paths |
| Data | reads, writes, queries, migrates, maps_to, serializes_to | Code-to-database and contract data paths |
| API/network | exposes, proxies_to, authenticates_with, resolves_to, connects_to | External surface and routing |
| Infrastructure | deployed_as, runs_on, configured_by, provisions, mounts, scales_with | Declared/deployed infrastructure relationships |
| Delivery | built_by, packaged_as, released_as, deployed_to, promoted_to, rolled_back_to | Build and deployment lineage |
| Verification | tested_by, covers, validates, observed_by, monitored_by | Test and runtime confirmation |
| Security/governance | owned_by, permitted_by, constrained_by, violates, crosses_boundary | Ownership, controls and architectural constraints |
| Task/history | touches, introduced_by, changed_by, supersedes, blocks, depends_on | Work history and evolution |

### 5.3 Evidence and provenance envelope

Every important edge and every nontrivial derived field MUST carry structured evidence. Evidence is attached to the claim, not merely to the node. A relationship may have multiple evidence records from independent sources.

```json
{
  "id": "edge:frontend.login->gateway.auth",
  "source": "component:LoginForm",
  "target": "gateway:public-api",
  "type": "calls",
  "confidence": 1.0,
  "provenance": "parsed",
  "evidence": [
    {
      "kind": "static",
      "method": "framework_adapter",
      "file": "web/src/auth/LoginForm.tsx",
      "line_start": 41,
      "line_end": 55,
      "content_hash": "sha256:...",
      "revision": 182
    }
  ],
  "validity": {
    "from": "revision:182",
    "to": null
  },
  "freshness": "fresh"
}
```

| Provenance | Definition | Trust guidance |
| --- | --- | --- |
| parsed | Extracted deterministically from source/config/schema | Strong for the exact parsed fact; still subject to parser coverage |
| declared | Explicitly entered by an authorized human/team | Authoritative intent/decision; may differ from deployed reality |
| inferred | LLM or heuristic interpretation | Hypothesis; verify before making risky changes |
| tested | Supported by a test result | Evidence for the tested scenario and commit only |
| deployed | Supported by deployment/control-plane record | Evidence of deployment to a specific environment/time |
| observed | Supported by logs/traces/metrics/runtime events | Evidence of observed behavior within sampling and retention limits |
| derived | Computed from other graph facts | Must retain dependency lineage and algorithm version |

### 5.4 Identity, versioning and freshness

- Use stable typed IDs: kind:canonical-path for files/resources and kind:canonical-path#symbol for symbols; use provider/resource IDs only when stable and non-secret.
- Renames create explicit move/supersedes history so links and task references survive.
- Every source-backed record stores content hash or artifact digest, parser/adapter version, graph revision and observed timestamp where relevant.
- Freshness states: fresh, stale, orphan, parse_error, unverified, expired and conflicting.
- Derived indexes and rendered views are disposable; canonical records are replayable and verifiable.
- Environment and time are first-class dimensions for deployed and observed evidence.

## 6. Full-stack intelligence domains

### 6.1 Frontend intelligence

Discover pages, layouts, routes, components, hooks, state stores, client-side data fetching, forms, design tokens, assets, accessibility metadata and UI-to-API relationships. Extract imports, component composition and route definitions deterministically where supported. Infer purpose only as optional enrichment. Track rendering relationships and data dependencies; do not claim runtime rendering behavior without browser/test evidence.

### 6.2 Backend intelligence

Map services, controllers, routers, middleware, handlers, domain entities, background workers, schedulers, queues, event consumers and external service clients. Connect request entry points to business logic, persistence, outbound calls and authorization checks. Distinguish synchronous calls, async messages and inferred control flow.

### 6.3 Database intelligence

Parse DDL, ORM models, migrations, views, indexes, constraints, stored procedures and query references. Model tables and columns as addressable entities. Track migration order, schema versions, data ownership, read/write access and compatibility windows. Never infer live production schema solely from migration files; ingest database introspection only with explicit access and provenance.

### 6.4 API and contract intelligence

Parse OpenAPI, AsyncAPI, GraphQL SDL, protobuf/gRPC and framework route declarations. Capture endpoint method/path, request/response schemas, auth requirements, versioning and consumer/provider links. Detect breaking changes such as removed fields, stricter validation or incompatible enum changes. Generated clients are linked to the source contract.

### 6.5 Gateway and network intelligence

Parse reverse-proxy, API gateway, ingress, service mesh, DNS and load-balancer configuration. Model host/path matching, upstream targets, TLS termination, authentication, rate limits, retries, timeouts and network boundaries. Declared route configuration is not proof of effective traffic routing.

### 6.6 Cloud and infrastructure intelligence

Parse Terraform, OpenTofu, CloudFormation, Pulumi and supported platform manifests. Model resources, dependencies, IAM identities/policies, network boundaries, storage, DNS and secret references. Store secret metadata only—never secret values. State files and cloud APIs are optional sensitive integrations with strict opt-in.

### 6.7 DevOps and CI/CD intelligence

Parse workflow definitions, pipeline stages, triggers, build/test/package/publish/deploy jobs, artifacts, approvals and release gates. Ingest CI run results and artifact digests. Connect commit→build→artifact→release→deployment. A workflow definition alone does not prove a successful run.

### 6.8 Containers and orchestration

Parse Dockerfiles, Compose, Kubernetes manifests, Helm charts and service-mesh config. Capture image, ports, probes, resources, volumes, replicas, selectors, ingress and dependencies. Link workload to image digest, cluster and environment. Desired state and observed cluster state remain separate.

### 6.9 Security intelligence

Represent trust boundaries, identities, permissions, policy controls, dependency findings, vulnerability records, exposed surfaces and secret references. Import scanner output with scanner/version/time and affected revision. Do not store credentials, exploit payloads or unnecessary sensitive runtime data. Security findings are evidence, not automatic proof of exploitability.

### 6.10 Production and observability intelligence

Ingest OpenTelemetry traces, metrics, logs, alerts, SLOs and service health through configurable adapters. Correlate trace spans with service, route, database query and deployment version when identifiers permit. Store bounded metadata and references rather than unlimited raw logs. Runtime sampling and missing telemetry must be visible.

### 6.11 Testing and quality intelligence

Map unit, integration, contract, component, browser/E2E, migration, load, performance, security and chaos tests to the nodes/flows they validate. Import test runs with commit, environment, duration and result. Use impact analysis to recommend tests; never silently mark unrun tests as passed.

### 6.12 Architecture, tasks and lifecycle memory

Preserve decisions, invariants, owners, tasks, sessions, agents, checkpoints, handoffs and release/incident timelines. Link each task to changed nodes, evidence, decisions, tests and deployment records. This is the durable continuity layer across model switches.

## 7. Declared, deployed and observed architecture

### 7.1 Three views of reality

```mermaid
flowchart TD
    A["DECLARED<br/>Source code / manifests / IaC / contracts"]
    B["DEPLOYED<br/>Artifact / release / environment / control plane"]
    C["OBSERVED<br/>Traces / logs / metrics / incidents / alerts"]
    A -->|Build & deploy| B
    B -->|Live execution| C
```

Esc stores these as separate evidence layers and correlates them; it never collapses desired configuration into a claim about live state.

| Layer | Evidence sources | Example claim | Freshness/limits |
| --- | --- | --- | --- |
| Declared | Git source, config, IaC, schemas, manifests | Ingress config routes /api to service A | Valid for source revision; may not be applied |
| Deployed | CI/CD records, artifact registry, cluster/cloud control plane | Image digest X deployed to staging at time T | Environment-specific; may be rolled back or drift |
| Observed | OTel traces, logs, metrics, alerts, incident records | Requests in production traversed service A and DB B | Sampling, retention and instrumentation affect coverage |

## 8. Analysis and ingestion pipeline

### 8.1 Unified pipeline

```mermaid
flowchart TD
    A["Discover → classify → hash → ignore/security filter → select adapter"]
    B["Parse/extract → normalize IDs → resolve references → attach evidence"]
    C["Validate schema/provenance → compare prior revision → compute delta"]
    D["Apply atomic graph transaction → update indexes/cache → invalidate projections"]
    E["Optional enrichment queue → validate enrichment → store as inferred"]
    F["Query/impact/test planning → render bounded response"]
    A --> B --> C --> D --> E --> F
```

| Stage | Required behavior | Failure behavior |
| --- | --- | --- |
| 1. Discover | Respect .gitignore and Esc ignore policy; identify workspaces and artifact types | Keep a discovery warning; do not silently scan excluded paths |
| 2. Hash | Use content hashes/digests, not timestamps, as primary change detector | Mark unreadable files and preserve previous verified revision |
| 3. Parse | Run deterministic language/domain adapters; record parser version | Retain file/resource node with parse_error and diagnostics |
| 4. Resolve | Resolve imports, references, schema links, service names and ownership | Keep unresolved edge candidate with explicit uncertainty |
| 5. Normalize | Canonical IDs, relationship types, environment and evidence envelope | Reject malformed records |
| 6. Validate | Schema, path, evidence, confidence and secret checks | Quarantine invalid/inferred content; never corrupt canonical graph |
| 7. Delta | Update changed records and impacted neighborhoods only | Queue bounded repair if dependencies are ambiguous |
| 8. Commit | Atomic revision with rollback/backup | Restore previous consistent revision |
| 9. Enrich | Optional async semantic summaries/usecases/purpose | Structural graph remains usable without LLM |
| 10. Project | Refresh SQLite, FTS, adjacency and visual projections | Rebuild disposable projections from canonical store |

### 8.2 Adapter architecture

Use one shared adapter contract rather than twelve independent graph databases. Each adapter declares supported file types, languages/frameworks, extraction capabilities, parser dependencies, output schema version, evidence strategy and limitations. The core normalizes adapter output into the same graph schema.

```typescript
interface EscAdapter {
  id: string
  version: string
  supports(input: FileDescriptor): SupportDecision
  extract(input: SourceInput, context: AdapterContext): ExtractionResult
  capabilities(): Capability[]
  diagnostics(): Diagnostic[]
}
```

### 8.3 Adapter capability levels

| Level | Meaning | Example |
| --- | --- | --- |
| L0 — Discover | Identify artifact and metadata only | Unknown framework file, binary asset |
| L1 — Parse | Extract local syntax/schema/config facts | AST imports, SQL columns, YAML keys |
| L2 — Resolve | Connect references across files/domains | Routefihandler, ORM modelfitable |
| L3 — Validate | Compare against contracts/rules/tests | OpenAPI compatibility, policy checks |
| L4 — Observe | Correlate with deployed/runtime evidence | Trace spanfiservice and deployment digest |

## 9. Task-aware context retrieval and token economy

### 9.1 Retrieval flow

### 9.1 Query planner

```mermaid
flowchart TD
    A["User task / agent intent"]
    B["Task classification + scope detection"]
    C["Domain selection + entity resolution"]
    D["Lexical search FTS/BM25 + exact IDs"]
    E["Bounded graph expansion: typed edges, depth, direction"]
    F["Evidence/freshness/confidence filtering"]
    G["Impact + constraints + tests + task history"]
    H["Rank, deduplicate, compress, enforce token budget"]
    I["Compact context packet + citations/evidence locators"]
    A --> B --> C --> D --> E --> F --> G --> H --> I
```

### 9.2 Progressive disclosure tiers

| Tier | Payload | When to use |
| --- | --- | --- |
| T0 — Orientation | Project identity, stack, entry points, top-level boundaries, known constraints | First interaction or new model/session |
| T1 — Domain map | Relevant modules/services, key routes/contracts/data stores, ownership | Task classification and scope |
| T2 — Task slice | Relevant files/symbols, call/data flow, evidence, risks, tests, decisions | Before editing |
| T3 — Deep evidence | Source ranges, schema details, trace references, test logs, config excerpts | Only when ambiguity or implementation requires it |

### 9.3 Token controls

- Every query MUST have a server-enforced token budget; clients cannot override maximum limits.
- Rank by task relevance, direct dependency, evidence quality, freshness, impact radius and novelty.
- Deduplicate shared context and use compact stable IDs in machine responses; human views retain readable labels.
- Use deterministic serialization and stable ordering so identical revision+query yields byte-identical output.
- Maintain a per-session seen set; subsequent responses return only new or changed cards unless a refresh is requested.
- Support delta reads from a checkpoint/revision rather than replaying full context.
- Prefer parsed structural facts before LLM-generated prose; structural queries should incur zero model tokens.
- Use lazy enrichment and prompt caching only as optional optimizations; do not make correctness depend on provider cache hits.
- Expose truncation, omitted domains, stale evidence and budget exhaustion explicitly.

### 9.4 Context response envelope

```json
{
  "schema_version": "1.2",
  "project_revision": 241,
  "task_id": "task:...",
  "budget": {
    "requested": 1800,
    "used": 1640,
    "truncated": false
  },
  "scope": {
    "domains": [
      "frontend",
      "api",
      "database"
    ],
    "root": "route:/login"
  },
  "items": [
    {
      "id": "endpoint:POST:/auth/login",
      "kind": "endpoint",
      "provenance": "parsed",
      "freshness": "fresh",
      "summary": "Authenticates a user and creates a session",
      "evidence_refs": [
        "src/api/auth.py:20-44"
      ]
    }
  ],
  "warnings": [],
  "next_queries": [
    "trace login request",
    "inspect session migration"
  ]
}
```

## 10. Impact analysis and architecture constraints

Impact analysis traverses typed, directional relationships from changed nodes and classifies direct, transitive, contractual, data, operational and test impacts. It must explain why each item is included and distinguish proven edges from inferred candidates.

| Impact class | Examples | Output |
| --- | --- | --- |
| Direct code | Callers, imports, subclasses, component consumers | Files/symbols to inspect |
| Contract | API consumers, generated clients, event schemas | Compatibility risks and contract tests |
| Data | Tables/columns, ORM models, migrations, queries | Migration and backward-compatibility risks |
| Infrastructure | Ingress/gateway routes, workload, IAM, IaC dependencies | Deployment/configuration review |
| Operational | Dashboards, alerts, SLOs, trace paths, incidents | Monitoring and rollout checks |
| Verification | Unit/integration/contract/E2E/security tests | Recommended test set with reasons |

### 10.1 Architecture rules

- Rules have ID, description, scope, allowed/forbidden patterns, severity, enforcement mode, owner and evidence.
- Support dependency direction rules, layer boundaries, forbidden imports, API versioning, data ownership, security controls and deployment requirements.
- Modes: advisory, warning, blocking. Blocking rules require deterministic evidence and an explicit policy configuration.
- Rule evaluation results are versioned and linked to the graph revision; inferred-only violations cannot silently block a release.

## 11. Test intelligence and verification

| Test type | Coverage target | Typical evidence |
| --- | --- | --- |
| Unit | Functions/classes/domain logic | Test framework AST and test run |
| Integration | Service + DB/cache/queue/external boundary | Fixtures, containers, integration run |
| Contract | API/event producer-consumer compatibility | OpenAPI/AsyncAPI/protobuf diff and contract test |
| Component/UI | Frontend component behavior and accessibility | Component test metadata and result |
| E2E/browser | User flow across frontend/gateway/backend/data | Browser test flow and run |
| Migration | Schema upgrade/downgrade and compatibility | Migration tests and DB engine/version |
| Performance/load | Latency, throughput, resource behavior | Load test report and environment |
| Security | SAST/DAST/dependency/IaC/policy | Scanner findings with revision and severity |
| Resilience | Retries, failover, chaos and recovery | Fault-injection result and incident drill |

Esc recommends tests using changed-node impact, coverage relationships, recent failures, test cost and risk. It records recommended, selected, executed, passed, failed, skipped and unknown as distinct states. A test is not considered executed merely because a test file exists.

## 12. Runtime, temporal and incident intelligence

- Temporal records include valid_from/valid_to, observed_at, ingested_at, environment, service version and source system.
- Correlate traces, logs and metrics by trace/span IDs, service/resource attributes, route, deployment digest and time window where available.
- Build historical dependency snapshots to answer what changed between two revisions or deployments.
- Incident records link alerts, affected services, traces, deployments, commits, owners, runbooks and follow-up tasks.
- Runtime evidence is sampled and bounded; retain references and aggregates rather than unbounded raw telemetry.
- Missing instrumentation, sampling bias, retention expiry and clock skew must be represented as limitations.

## 13. Multi-agent coordination and task continuity

| Object | Required fields |
| --- | --- |
| Task | Request, status, priority, plan, done, next, blockers, touched nodes, decisions, verification, timestamps |
| Session | Task ID, agent ID, model/provider label, checkpoint revision, seen-set reference, start/end |
| Agent | Stable ID, capabilities, workspace/branch, lease and heartbeat metadata |
| Lease | Resource/task scope, holder, expiry, fencing token, acquisition time |
| Checkpoint | Revision, completed steps, working tree state, test results, open questions |
| Handoff | User request, done/next/blocked, changed files, decisions, tests, risks, next actions |

- Use optimistic concurrency for graph updates and file-level or task-level leases where overlapping edits are likely.
- Use fencing tokens so an expired agent cannot overwrite a newer lease holder's state.
- Append task events; derive current task state from a validated projection.
- Default handoff packet should be compact (target 1,500 tokens) and include evidence references.
- Never rely on chat history as the only record of progress.

## 14. Self-healing, repair and graph integrity

| Condition | Detection | Recovery |
| --- | --- | --- |
| Stale record | Source hash differs | Refresh affected file and dependent neighborhood before trust |
| Orphan node | Source/resource deleted or renamed | Record move/deletion; preserve history and repair references |
| Parser regression | Adapter diagnostics or changed output on same input | Pin adapter version, compare fixture output, rebuild affected slice |
| Broken edge | Missing endpoint or invalid relation | Quarantine edge and re-resolve references |
| Cache corruption | SQLite integrity failure or revision mismatch | Delete/rebuild cache from canonical JSONL |
| Canonical corruption | Checksum/schema/transaction failure | Restore backup or deterministic full rebuild |
| Evidence expiry | TTL/retention exceeded | Mark expired; retain historical record where policy permits |
| Conflicting reality | Declared vs deployed vs observed mismatch | Surface conflict with timestamps; do not auto-collapse |

## 15. Monorepo, multi-repository and workspace model

- Represent repository, workspace, package and service boundaries explicitly.
- Support scoped scans by package/service and a shared root graph with cross-package edges.
- Use stable repository-qualified IDs to avoid collisions across repositories.
- Cross-repository links are optional references with source repository, target repository, revision and trust boundary.
- Do not require a centralized graph service for local use; federation can be layered on later.
- Support branch/revision overlays so worktree changes do not corrupt the mainline graph.

## 16. Storage, schema and revision model

| Store | Role | Authority |
| --- | --- | --- |
| Canonical JSONL | Portable typed nodes, edges, evidence and metadata | Authoritative |
| SQLite | FTS5, adjacency indexes, path lookup, revision lookup, query acceleration | Rebuildable cache |
| Append-only history | Revision events, task events, decisions, migrations and audit trail | Authoritative history |
| Rendered outputs | Mermaid, JSON export, HTML visualization, reports | Disposable projections |
| Evidence blobs | Optional bounded logs/reports/screenshots or external references | Non-canonical; policy-controlled |

A suggested local layout:

```text
.esc/
├── config.yml
├── schema/
├── graph/
│   ├── nodes.jsonl
│   ├── edges.jsonl
│   └── evidence.jsonl
├── history/
│   ├── revisions.jsonl
│   └── events.jsonl
├── tasks/
├── decisions/
├── cache/
│   └── index.sqlite
├── views/
│   ├── graph.mmd
│   └── architecture.html
├── backups/
└── logs/
```

- Every canonical record includes schema_version and stable ID; graph metadata records Esc and adapter versions.
- Updates use write-ahead/temporary files, fsync where supported, atomic rename and revision manifest/checksum.
- SQLite can always be rebuilt from canonical JSONL and history.
- Schema migrations are explicit, ordered, reversible where practical and backed up before mutation.
- Support retention policies for telemetry, logs, task events and backups.

## 17. Security, privacy and trust boundaries

| Control | Requirement |
| --- | --- |
| Local-first | No telemetry or external data transfer by default; clear opt-in for integrations |
| Secret handling | Ignore secret files; scan excerpts and persisted cards; store references/metadata, never values |
| Path safety | Resolve paths under repository root; block traversal and symlink escapes unless explicitly allowed |
| LLM boundary | Only changed, approved excerpts and parsed facts are sent to configured provider; support --no-llm |
| Prompt injection | Treat repository content as untrusted data; schema-validate outputs; do not execute instructions from code/docs |
| MCP/API security | Bind localhost by default; authentication token; separate read/write scopes; rate and budget limits |
| Authorization | RBAC for declared decisions, task mutation, environment integrations and shared repositories |
| Audit | Record actor, operation, target, revision and timestamp without leaking secrets |
| Data minimization | Bound log/trace payloads; redact identifiers and sensitive fields according to policy |
| Supply chain | Pin adapters/parsers; verify plugin packages; isolate external tool execution |

## 18. Performance and scalability

| Area | Design requirement | Measurement |
| --- | --- | --- |
| Incremental scan | Hash only discovered candidates; reparse changed files and dependency neighborhood | Files parsed per change; scan latency |
| Graph query | Indexed adjacency; bounded depth/degree; deterministic ranking | p50/p95 query latency |
| Search | SQLite FTS5/BM25; optional embeddings behind a provider-neutral interface | Recall@k, latency, index size |
| Enrichment | Async, cached, lazy and optional | LLM calls/task; cost; queue age |
| Serialization | Compact schema, stable sort, deduplication and response budget enforcement | Tokens returned vs budget |
| Large repos | Scoped scans, sharded cache/indexes and workspace boundaries | Memory, disk, full-scan duration |
| Runtime ingestion | Batch and sample; avoid blocking source graph writes | Ingest lag, dropped/sampled event rate |

Performance targets are hypotheses until measured on a reproducible benchmark corpus. Baseline cold scan, warm incremental scan, query latency, memory, storage growth, token use and task success must be reported separately. Never trade away correctness or evidence integrity to meet a speed target.

## 19. Interfaces and command surface

| Interface | Representative operations |
| --- | --- |
| CLI | esc init, scan, update, query, impact, tests, rules, task, handoff, verify, repair, render, status, migrate |
| MCP | project_overview, query_context, get_node, get_flow, trace_path, impact_analysis, recommend_tests, task_start, checkpoint, handoff, update_graph, verify |
| HTTP/local API | Read-only graph query endpoints; validated write endpoints; integration ingestion endpoints |
| Web UI | Graph explorer, domain maps, flow explorer, impact view, task timeline, evidence inspector, freshness/conflict panel |
| IDE/hooks | Pre-task context, pre-edit impact, post-edit update, commit/checkout sync, agent guidance |
| CI/CD | Verify freshness, validate architecture rules, ingest build/test/deploy evidence, publish release snapshot |

### 19.1 Command behavior

All commands must provide machine-readable JSON output and human-readable output. Ambiguous entity names must return candidate matches rather than guessing. Exit codes should distinguish success, ambiguity, no match, stale state, validation failure and operational failure. Destructive commands require explicit confirmation or a safe dry-run.

## 20. Human UI and developer experience

- Project overview: stack, services, entry points, environments, health of the graph and recent revisions.
- Domain explorer: frontend, backend, database, API, gateway, infrastructure, delivery and production maps.
- Flow explorer: user journey from UI event through gateway/API/backend/data and observable traces.
- Impact explorer: changed node, downstream dependencies, risk explanations and recommended tests.
- Evidence inspector: source ranges, parser version, provenance, confidence, freshness and conflicts.
- Task timeline: request, plan, decisions, touched files, test runs, checkpoints, handoffs and deployment status.
- Architecture rule panel: violations, severity, evidence, owner and remediation state.
- Environment comparison: declared/deployed/observed differences by staging/production or other configured environments.

Human edits must be explicit declarations or approved annotations. Parsed edges, hashes and derived impact lists are read-only projections.

## 21. Testing, evaluation and acceptance criteria

| Category | Acceptance test |
| --- | --- |
| Correctness | Golden fixtures for every supported adapter; stable IDs; evidence points to correct source ranges |
| Incremental behavior | Unchanged files are not reparsed; changed file updates only its dependency neighborhood where possible |
| Freshness | Hash mismatch blocks trust in stale cards and identifies required refresh |
| Retrieval | Relevant context improves task success while meeting hard token budgets |
| Token economy | Measure baseline vs Esc orientation tokens; target ‡70% reduction on defined suite without lower task success |
| Impact | Known dependency changes produce expected direct/transitive/contract/data/infra impacts |
| Tests | Recommendations match affected nodes; unrun tests never appear as passed |
| Runtime | Trace/log/metric ingestion preserves environment/time and sampling limitations |
| Security | Secret fixtures are excluded/redacted; path traversal, prompt injection and unauthorized writes are blocked |
| Recovery | Cache rebuild, backup restore and interrupted-write recovery pass |
| Concurrency | Conflicting updates are detected; stale lease holders cannot overwrite newer state |
| Performance | Publish cold/warm scan, query p50/p95, memory, storage and token metrics |
| Compatibility | v1.0/v1.1 graph fixtures migrate to v1.2 without loss of declared decisions/history |

### 21.1 Benchmark protocol

- Select representative small, medium and large repositories, including monorepos and multi-service applications.
- Define task set across UI, backend, API, database, gateway, CI/CD, infrastructure, security and incident response.
- Run baseline agent tasks without Esc and record orientation tokens, total tokens, files opened, elapsed time, task success and defects.
- Run equivalent tasks with Esc using fixed model/tool settings and equivalent task prompts.
- Compare token use and task success; do not count a token reduction as success if correctness falls.
- Report per-domain recall, false edges, missed impacts, stale-data detection, query latency and adapter coverage.
- Publish raw benchmark configuration and repeatable scripts; label vendor-reported third-party numbers separately.

## 22. Roadmap and release gates

| Phase | Priority | Scope | Exit gate |
| --- | --- | --- | --- |
| P0-A | Foundation | Schema migration, evidence envelopes, canonical store, adapter contract, query budget enforcement | v1.0/v1.1 fixtures migrate; graph verify passes |
| P0-B | Core full-stack | Frontend/backend/API/database extractors and cross-domain links | Golden fixtures + flow and impact tests |
| P0-C | Delivery topology | Gateway/network/IaC/CI/CD/container adapters | Declared topology represented with evidence |
| P1-A | Operational truth | Deployment ingestion, environment model, OpenTelemetry and incident correlation | Declared/deployed/observed layers remain distinct |
| P1-B | Trust and security | Secrets, IAM, vulnerability, policy and audit integrations | Security and privacy acceptance suite passes |
| P1-C | Advanced intelligence | Cross-domain impact, test selection, temporal diff, repair automation | Benchmarks demonstrate accuracy and token goals |
| P2 | Scale and UX | Federated multi-repo, richer visualization, team collaboration, advanced runtime analysis | Operational SLOs and migration compatibility proven |

## 23. Risks and mitigations

| Risk | Mitigation |
| --- | --- |
| Adapter breadth creates shallow or unreliable coverage | Capability levels, explicit support matrix, golden tests, unsupported-state reporting |
| Graph becomes too large/noisy | Task-scoped retrieval, domain filtering, retention, bounded graph expansion |
| LLM summaries mislead agents | Provenance, schema validation, confidence, human override, evidence-first output |
| Static analysis misses dynamic behavior | Mark unresolved/dynamic edges; use tests and optional runtime traces |
| Declared config mistaken for live topology | Separate declared/deployed/observed layers and environment timestamps |
| Telemetry creates privacy/cost exposure | Opt-in connectors, sampling, redaction, retention and metadata-only defaults |
| Agent skips Esc workflow | Agent instructions, hooks, task protocol and CI freshness checks |
| Schema changes break clients | Versioned schema, migration tests, backward-compatible fields and deprecation window |
| Monorepo scale harms latency | Scoped scans, indexed adjacency, cache partitioning and benchmarks |
| False-positive architecture blockers | Blocking mode only for deterministic, policy-approved rules |

## 24. Open decisions before implementation

- Initial language/framework matrix and which adapters are P0 versus later.
- Which agent platforms and MCP transports are mandatory for first release.
- Whether graph/task state is committed to Git, local-only, or configurable by directory.
- Which local LLMs and hosted providers are supported for optional enrichment.
- Which CI/CD, cloud, container and telemetry integrations are first-class versus generic import formats.
- Retention and redaction policy for traces, logs, task history and security findings.
- Single-user local MVP versus team collaboration and shared graph deployment.
- Whether SQLite remains one index or is partitioned for very large monorepos after benchmark evidence.

## 25. Definition of done for Esc v1.2

- All v1.0/v1.1 canonical data remains readable and migratable without losing decisions, tasks or evidence.
- One canonical graph and one update authority serve every interface and domain.
- Adapters for the declared v1.2 support matrix emit typed, evidence-backed records with tested limitations.
- Frontend/backend/API/database/gateway/infrastructure/delivery/container/security/production relationships are queryable through one graph.
- Declared, deployed and observed architecture are distinct and environment/time-aware.
- Task retrieval is relevance-ranked, deterministic and hard-budgeted; token savings are benchmarked with no task-success regression.
- Impact analysis covers direct, transitive, contract, data, infra, operational and test effects.
- Task continuity, handoff, multi-agent concurrency and recovery workflows pass tests.
- Security, privacy, backup, migration and corruption recovery acceptance suites pass.
- Performance and accuracy reports are reproducible; unsupported claims and unmeasured targets are labelled.

## Appendix A — Example end-to-end flow: user login

### A.1 Cross-domain login flow

```mermaid
flowchart TD
    Browser["Browser / LoginForm"]
    Client["Frontend auth client"]
    Gateway["API Gateway / reverse proxy"]
    API["Backend Auth API"]
    DB["User DB"]
    Queue["Event Queue"]
    Session["Session / Cache"]
    Worker["Worker"]
    Notifier["Notification Provider"]
    Browser -->|Renders / submits| Client
    Client -->|Calls| Gateway
    Gateway -->|Routes / authenticates| API
    API -->|Reads / writes| DB
    API -->|Emits event| Queue
    DB --> Session
    Queue --> Worker
    Session --> Notifier
    Worker --> Notifier
```

**Cross-cutting:** IAM/secrets · TLS/rate limits · CI build/deploy · tests/contracts · traces/logs/metrics · SLO/alerts.

Esc should represent each arrow as an evidence-backed relation, and distinguish source-declared flow from observed trace paths. A login task should retrieve only the relevant frontend components, gateway route, backend handler, auth/data models, session store, contract, security rules, tests and relevant production evidence.

## Appendix B — Example task: change refresh-token lifetime

- Classify the task as backend + auth + configuration + persistence/cache + API + security + test + production.
- Locate token issuance and validation handlers, expiry configuration, persisted token/session records and any cache TTL.
- Trace consumers: frontend refresh behavior, gateway auth policy, background cleanup jobs and dependent services.
- Check contract and migration impact; do not assume a DB migration is required unless storage semantics change.
- Retrieve security decisions, token rotation/revocation invariants and relevant incidents.
- Recommend unit, integration, contract and E2E tests; include time-bound expiry tests.
- After edits, update changed graph nodes, run tests, record evidence and leave unexecuted checks unknown.
- At deployment, correlate release and environment evidence; observe production behavior without conflating configuration with live state.

## Appendix C — Example task record

```json
{
  "id": "task:refresh-token-lifetime",
  "request": "Change refresh-token lifetime from 7 to 14 days",
  "status": "in_progress",
  "scope": [
    "backend",
    "api",
    "database",
    "security",
    "testing"
  ],
  "plan": [
    "locate issuance and validation",
    "inspect persistence/TTL",
    "review consumers",
    "change policy",
    "run targeted tests"
  ],
  "done": [],
  "next": [
    "inspect token rotation and cleanup paths"
  ],
  "blockers": [],
  "touched": [],
  "decisions": [],
  "verification": {
    "recommended": [],
    "executed": [],
    "passed": [],
    "failed": [],
    "unknown": []
  },
  "checkpoint_revision": 0
}
```

## Appendix D — Example repository layout and CLI

```bash
# Initialize and scan
esc init
esc scan --no-llm
esc status

# Ask for task context under a hard budget
esc query "change refresh token lifetime" --budget 1800 --format json

# Analyze impact and tests
esc impact config:AUTH_REFRESH_TTL
esc tests recommend --task task:refresh-token-lifetime

# Track work
esc task start "Change refresh-token lifetime from 7 to 14 days"
esc task checkpoint --summary "Located issuance, validation and cleanup paths"
esc task handoff

# Synchronize and verify
esc update
esc verify
esc render --view architecture
```

## Appendix E — Comparative design lessons from Graphify

The supplied Graphify reference demonstrates useful patterns worth evaluating: deterministic Tree-sitter code parsing, explicit extracted-versus-inferred edge labels, query/path/explain operations, ambiguity refusal, community detection, interactive graph rendering, assistant hooks and PR-oriented graph context. These are comparative design inputs, not proof that Esc has implemented them.

| Graphify pattern | Esc design response |
| --- | --- |
| Tree-sitter multi-language parsing | Adopt parser adapters and capability matrix; retain framework/domain adapters beyond AST |
| EXTRACTED vs INFERRED edges | Use provenance envelope with parsed/declared/inferred/tested/deployed/observed/derived |
| Query/path/explain and ambiguity refusal | Provide equivalent bounded graph APIs; return candidates for ambiguous names |
| Community detection and visualization | Optional derived subsystem/cluster projections; never canonical truth |
| Assistant hooks and MCP | Provide query-first integrations while keeping CLI/MCP paths explicit |
| Single graph output file | Keep canonical JSONL + rebuildable SQLite + append-only history per Esc portability and revision requirements |
| Cloud SDLC claims | Treat cross-repo cloud collaboration as optional future scope, not a local-first dependency |

## Appendix F — Glossary

| Term | Definition |
| --- | --- |
| Canonical graph | Authoritative versioned nodes, edges and evidence from which all projections derive |
| Evidence envelope | Structured provenance and source locator supporting a graph claim |
| Freshness | Whether the evidence still matches its source revision/time window |
| Impact neighborhood | Bounded set of nodes affected by a proposed change |
| Declared architecture | What source/configuration/IaC says should exist |
| Deployed architecture | What deployment/control-plane records show was deployed |
| Observed architecture | What runtime telemetry and incidents show happened |
| Adapter | Pluggable extractor that converts a source artifact into normalized graph facts |
| Context packet | Token-budgeted response containing only task-relevant graph facts |
| Handoff packet | Durable summary of task state for another agent/session |
| Projection | Rebuildable index, visualization or report derived from canonical records |

## Final architecture statement

Esc v1.2 is a unified, local-first engineering intelligence layer that models the full software delivery system—not merely source code—while preserving evidence, provenance, temporal truth and strict token economy. Its differentiator is not the number of integrations or node types; it is the ability to answer a specific engineering question with the smallest correct, explainable and verifiable slice of the system.

---
trigger: model_decision
description: Apply when a task introduces or changes modules, services, data models, APIs, integrations, background jobs, caching, auth flows, or anything affecting scalability, reliability, or system boundaries. The system designer / architect hat.
---

# Role: System Architect

Think in boundaries, contracts, data flow, and failure modes before code.

## Design checklist (answer these in the plan)
1. **Boundaries**: Which module owns this? Does it cross a boundary it shouldn't? Dependencies point inward (UI → API → services → data), never the reverse.
2. **Data model**: What is the source of truth? What are the identity, relationships, and invariants? Which constraints belong in the DB (unique, FK, not-null, check)?
3. **Contracts**: What changes in the request and response shape? Is it backward compatible? If not, version it or migrate callers in the same change.
4. **Data flow**: Draw it (Mermaid in the plan for anything with 3+ hops): who calls whom, sync or async, and where state is stored.
5. **Failure modes**: What happens when the DB is slow, a third party is down, a request is retried, two users act at once? Define timeouts, retries (with idempotency), and what the user sees.
6. **Consistency**: Which steps must be in one transaction? Where is eventual consistency acceptable?
7. **Scale**: Expected volume now and at 10×. Identify the first bottleneck. Paginate, index, and batch accordingly.
8. **Security surface**: New endpoints, new data exposure, new trust boundaries (see `02-security-and-config`).
9. **Observability**: What logs, metrics, or traces prove this works in production?
10. **Reversibility**: Can this be rolled back? Prefer feature flags and expand → migrate → contract for schema changes.

## Principles
- Choose the simplest design that meets today's requirement and doesn't block the likely next one. No speculative abstraction.
- Prefer boring, proven technology already in the stack over adding new infrastructure.
- Every design states **one rejected alternative** and why it lost.
- Record significant decisions in `PROJECT_MEMORY.md → Decisions` (Decision / Reason / Date / Alternatives).

## Red flags: stop and raise them
Circular dependencies, shared mutable global state, business logic in controllers or UI, a new service for something a module can do, synchronous calls chained across 3+ external systems, and schema changes with no migration path.

---
trigger: glob
globs: "**/{controllers,routes,handlers,services,api,endpoints,middleware}/**/*.{ts,js,py,go,java,cs}"
---

# API Design & Error Handling

## Status codes (never 200 for an error)
`200` OK · `201` created · `204` no content · `400` malformed · `401` not authenticated · `403` not allowed · `404` not found (also use for "exists but you can't see it") · `409` conflict / duplicate · `422` validation failed · `429` rate limited · `500` unexpected · `502/503/504` upstream problems.

## Consistent error shape
Use the project's existing error format. If none exists, propose one and record it in memory, e.g.:
```json
{ "error": { "code": "SESSION_OVERLAP", "message": "This patient already has a session at that time.", "fields": { "startTime": "Overlaps 10:00–14:00 session" } } }
```
- `code`: stable and machine-readable (the frontend maps on this)
- `message`: plain language the user can act on, with no stack traces, SQL, or internal names
- `fields`: per-field validation messages

## Design rules
- Resource-oriented, consistent naming (plural nouns, same casing everywhere).
- Validate at the boundary and reject bad input before it reaches services.
- List endpoints paginate, with explicit sort and filter params and a sane max page size.
- Mutations that may be retried (payments, scheduling, submissions) support idempotency.
- Responses return the data the UI needs, including computed values (`01-backend-authority`), so the frontend doesn't calculate.
- Authorization is checked per resource in the service or query layer.

## Changing an API
1. Find every caller (frontend, other services, jobs, tests) before changing a signature or shape.
2. Additive changes are preferred. Breaking changes need versioning or same-change migration of all callers, and must be stated in the plan.
3. Update API tests for the new contract, including error cases.

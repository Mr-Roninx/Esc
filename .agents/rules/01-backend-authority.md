---
trigger: always_on
---

# Backend Authority

The backend is the single source of truth. The frontend is a renderer and input collector.

## Backend owns
- Business rules, validation, calculations, totals, scores, derived/aggregated values
- Permissions, roles, ownership checks, feature entitlement
- State transitions (status workflows, lifecycle rules)
- IDs, timestamps, and anything audit-relevant

## Frontend may do
- Format values for display (dates, number formatting, units), but never recompute them
- Validate input for **UX only** (required field hint, format hint). The backend must enforce the same rule and its response wins
- Hide or disable controls based on permissions **the backend returned**. Hiding is never the protection

## Rules
- If the UI needs a number the API doesn't return, add it to the API. Do not calculate it client-side.
- If you find business logic duplicated in the frontend, flag it under "Noticed, not changed" (or move it if it is in scope).
- Validation errors from the backend are shown to the user verbatim or mapped by error code, never replaced with a generic message that hides the reason.
- One rule should have exactly one implementation. If two code paths compute the same thing, consolidate behind a shared service.

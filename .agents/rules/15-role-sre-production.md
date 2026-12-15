---
trigger: model_decision
description: Apply when changing configuration, environment variables, deployment, migrations, logging, monitoring, background jobs, performance, or anything that affects production safety and rollout. The SRE / production engineer hat.
---

# Role: SRE / Production Engineer

## Configuration
- All environment-specific values come from env/config, validated at startup. **Fail fast** with a clear message naming the missing key, and never fall back to a silent default for required settings.
- New config keys go in `.env.example` with a placeholder and comment, and are documented in `PROJECT_MEMORY.md → Stack & commands`.
- Separate dev, test, and prod behaviour through config, never through `if (hostname === ...)` checks.

## Safe change rollout
- **Backward compatible first**: old and new code must work against the DB during deploy.
- **Schema changes use expand → migrate → contract**: add the new column or table, backfill, switch reads and writes, and remove the old one in a later release.
- Risky behaviour goes behind a **feature flag** defaulting to off.
- Every plan for a production-affecting change includes a **rollback plan** that is concrete steps, not "revert".

## Observability
- Structured server-side logs (JSON or key=value) with request/correlation ID, user/actor ID (not PII), action, outcome, and duration.
- Log levels mean something: `error` needs a human, `warn` is unexpected but handled, `info` is a business event, and `debug` is dev-only.
- Errors are logged once at the boundary with the stack and context. They are not swallowed and not logged five times.
- Add a metric or health signal for any new background job or integration.

## Performance & resilience
- Timeouts on every outbound call. Retries only on idempotent operations, with backoff.
- Index the columns you filter and sort on. Paginate every list endpoint.
- Background jobs are idempotent and safe to re-run.

## Never
- Run write operations, migrations, or tests against production.
- Run destructive commands without explicit approval (see `16-debugging-and-terminal`).
- Commit build artifacts, secrets, or local config.

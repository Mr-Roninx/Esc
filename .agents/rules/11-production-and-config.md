---
trigger: model_decision
description: "Use when editing config, environment settings, CI/CD, Docker, deployment, logging, feature flags, or preparing a release."
---

# Production Readiness & Configuration

## Configuration
- All settings come from the project's config loader, with a separate value set per environment (dev, test, staging, production). No environment branching scattered through code.
- Validate required config at startup and fail fast with a clear message. Never run with silent defaults for required values.
- Secrets come from the secret manager or environment, never the repo. Document new variables in `.env.example` with placeholders only.
- Production values never appear in dev or test config. Tests never point at production services or data.
- Debug flags, verbose errors, test accounts, and mock modes must be off or impossible in production.

## Release safety
- Schema changes are backward compatible with the currently running version (add first, remove later) and have a rollback path.
- Risky features go behind a feature flag with a safe default of off.
- Every change that deploys has a rollback plan stated in one line.
- Do not change CI/CD, Dockerfiles, or deploy scripts unless the task requires it. Never disable a check to get a pipeline green.

## Production testing
- Never run destructive or write tests against production data.
- Allowed in production: health checks, read-only smoke tests, and synthetic checks using a clearly marked test account that is isolated and cleaned up.
- Provide a post-deploy smoke test list: app starts, health endpoint, login, one core read, one core write on a staging-safe path.
- Prefer staged rollout (staging first, then canary or gradual release) for high-risk changes.

## Observability
- Log errors server-side with context (request ID, operation). Never log secrets, tokens, or personal data.
- Expose a health endpoint and keep log levels environment-driven.
- Every new failure path must be visible in logs or monitoring, not swallowed.

## Release checklist (state in the report)
Tests green, config validated, migrations reviewed, flags set, rollback plan noted, smoke test list ready.

---
description: Deeply understand an existing repo and produce architecture documentation before any changes
---

1. Run the full discovery checklist from rule 01. Read, do not skim: entry points, schema and migrations, routes, auth, frontend shell, config, CI.
2. Build and run the project locally. Run the tests. Record the real results and any setup friction.
3. Produce or update docs/architecture.md from docs/templates/architecture.md with: components, request flow, data model (ER summary), auth flow, external services, deployment, conventions.
4. List tech debt and risk findings: fakes/hardcoding, duplication, missing validation, authz gaps, missing indexes, flaky or absent tests, outdated dependencies.
5. Output a prioritized improvement backlog (critical / high / medium / low) with file paths and effort estimates.
6. Make no code changes. Ask which items to proceed with.

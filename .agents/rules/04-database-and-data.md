---
trigger: glob
globs: "**/*.{sql,prisma}, **/{migrations,schema,models,repositories}/**"
description: "Database schema, migration, and data integrity rules."
---

# Database & Data Integrity

- Never edit an applied migration. Add a new one, and only when a schema change is approved.
- Never drop, truncate, reset, or bulk-delete without explicit confirmation.
- Enforce uniqueness with real constraints (`UNIQUE`, composite keys, transactions, idempotency keys), not in-memory or UI patches.
- No fake seed or fallback rows in migrations, queries, or default fixtures.
- Reuse existing models, query builders, and repositories. Do not add parallel DB clients or duplicate raw SQL.

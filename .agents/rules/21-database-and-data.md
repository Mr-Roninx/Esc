---
trigger: glob
globs: "**/*.{sql,prisma}, **/{migrations,schema,schemas,models,entities,repositories,seeds,db}/**"
---

# Database & Data Integrity

## Never without explicit user confirmation
- Edit a migration that has already been applied. Write a new migration instead.
- `DROP`, `TRUNCATE`, bulk `DELETE`/`UPDATE` without a narrow `WHERE`, or column drops or renames on populated tables.
- Run migrations against any non-local database.

## Integrity lives in the database
- Uniqueness → unique constraint/index (not just an app-level check)
- Relationships → foreign keys with a deliberate `ON DELETE` behaviour
- Required → `NOT NULL`, and valid ranges or enums → `CHECK` / enum types
- Money and clinical measurements use exact types (decimal or integer units), never floats, with the unit documented

## Migrations
- One logical change per migration, with a descriptive name.
- Must be reversible (a down migration or a documented manual rollback).
- Large tables: add columns as nullable, backfill in batches, then add the constraint (expand → migrate → contract, see `15-role-sre-production`).
- Add indexes for new filter, sort, and join columns, and consider concurrent index creation on large tables.

## Queries
- Parameterized only. Select the columns you need. Paginate.
- Multi-step writes that must succeed together go in a transaction.
- Watch for N+1: batch or join instead.
- Soft-delete vs hard-delete follows the project convention, and auditable or clinical records are never hard-deleted silently.

## Seed & test data
No fake rows in production seeds. Development seeds are clearly synthetic (obvious fake names), never copied from real records, and kept separate from required reference data.

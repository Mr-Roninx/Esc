---
description: Pre-deploy readiness gate covering quality, security, data, ops, and rollback
---

1. Quality: all gates from rule 07 are green on a clean checkout.
2. Security: security checklist complete, dependency audit clean of high/critical, secrets scan clean.
3. Config: .env.example matches code; every required variable documented; startup config validation works.
4. Data: migrations tested on realistic data; rollback or forward-fix plan written; backups verified.
5. Ops: health endpoints, structured logs, metrics, alerts, error tracking configured.
6. Performance: key pages meet Core Web Vitals budgets; key queries use indexes.
7. Docs: README, runbook, changelog updated.
8. Output a go/no-go with blockers listed.

---
description: Deep security review mapped to OWASP Top 10 with evidence and prioritized fixes
---

1. Map attack surface: endpoints, auth flows, file uploads, webhooks, admin areas, third-party integrations, secrets locations.
2. Walk the OWASP Top 10: broken access control, cryptographic failures, injection, insecure design, misconfiguration, vulnerable components, auth failures, integrity failures, logging failures, SSRF. Record evidence (file and line) for each pass/fail.
3. Run dependency audit and secret scan; review git history for leaked secrets.
4. Verify headers, cookie flags, CORS, CSRF, rate limits against the running app using real requests.
5. Test authorization negatives for every resource type (cross-user, cross-tenant, role escalation).
6. Produce a threat model using docs/templates/threat-model.md for the highest-risk flow.
7. Output prioritized findings with severity, exploit scenario, fix, and test to prove the fix. Fix only after approval.

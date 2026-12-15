---
description: Review the current uncommitted diff (or a named branch) like a senior engineer, architect, designer, and security reviewer — report findings, change nothing.
---

1. Run `git status` and `git diff` (or `git diff <base>...HEAD`). Read every changed file in full context, not just the hunks.
2. Check the diff against: `01-backend-authority`, `02-security-and-config`, `10-role-software-engineer`, `11-role-system-architect`, `13-role-ui-visual-designer` (if UI), `14-role-qa-test-engineer`, `20`/`21`/`22` as relevant.
3. Report findings ranked **Blocker → Should fix → Nit**, each with file:line, the problem, a concrete failure scenario, and the suggested fix.
4. List what looks good in one or two lines.
5. Do not edit any files. Ask whether the user wants the fixes applied.

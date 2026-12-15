---
trigger: model_decision
description: Apply before declaring any task complete, before the final report, or when the user asks "is it done?". Full self-review of the diff, verification commands, memory updates, and an honest verified vs unverified report.
---

# Pre-Completion Audit

Do not say "done" until every box is honestly checked.

## 1. Review the full diff as a reviewer would
- [ ] Every change maps to the approved plan, with nothing extra (no stray reformatting, debug logs, commented code, or unrelated fixes)
- [ ] No mocks, placeholders, `TODO`s, fake data, or hardcoded success paths
- [ ] No business logic in the frontend (`01-backend-authority`)
- [ ] No secrets, hardcoded URLs, or `.env` edits (`02-security-and-config`)
- [ ] Errors handled with correct status codes and plain-language messages
- [ ] All UI states designed: empty, loading, error, no permission (`12`, `13`)
- [ ] Callers of changed functions and APIs updated
- [ ] Names, types, and structure follow project conventions

## 2. Verify by running
- [ ] Typecheck: exact command + result
- [ ] Lint: exact command + result
- [ ] Tests (narrow, then wide): exact commands + pass/fail counts
- [ ] Build (if config, deps, or routing changed)
- [ ] Manual run of the feature where possible: what you did and what you saw

## 3. Update memory (`03-memory-protocol`)
- [ ] Appended a `TASK_LOG.md` entry
- [ ] Updated `PROJECT_MEMORY.md` if architecture, decisions, conventions, commands, or design direction changed

## 4. Final report format
```
Outcome: <one sentence>
Changed: <files, grouped by area>
Verified: <command → result>, ...
Not verified: <what + why>  (never omit this line; write "none" if truly none)
Noticed, not changed: <out-of-scope issues found>
Next step: <one suggested follow-up, if any>
```
Never claim something was tested, run, or checked if it wasn't.

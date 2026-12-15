---
trigger: always_on
---

# Memory Protocol

Memory lives in `.agent/memory/`. These are the only active memory files. Ignore any older copies elsewhere.

## At task start (always)
1. Read `.agent/memory/PROJECT_MEMORY.md` in full.
2. Read the **last 5 entries** of `.agent/memory/TASK_LOG.md`.
3. If either conflicts with what you see in the code, trust the code, and flag the stale memory in your report.

## At task end (only after the user-approved work is done)
**Append** one entry to `TASK_LOG.md` (newest at the bottom):
```
## YYYY-MM-DD — <short title>
- Hats: <roles>
- Changed: <files / areas>
- Why: <one line>
- Verified: <commands run + result>
- Not verified / follow-ups: <list or "none">
```

**Update** `PROJECT_MEMORY.md` only when something durable changed. Edit the matching section in place and do not append duplicates:
- **Stack & commands**: how to run, test, lint, typecheck, build
- **Architecture**: modules, boundaries, data flow, key services
- **Decisions (ADR-lite)**: `Decision / Reason / Date`. Never delete one. Mark it superseded instead
- **Design direction**: visual language, type scale, palette, component conventions
- **Conventions**: naming, folder layout, error format, API shape
- **Known issues / tech debt**: with file paths

## Rules
- Facts only, and no speculation. If you are unsure, write "unverified".
- Keep `PROJECT_MEMORY.md` under ~300 lines and summarize old detail rather than piling it up.
- Never record secrets, credentials, or real personal data in memory.

---
trigger: always_on
---

# Memory Protocol

Memory lives in `.agent/memory/`. Two files:
- `PROJECT_MEMORY.md`: durable facts (architecture, conventions, decisions, gotchas). Edit in place; keep it short and current.
- `TASK_LOG.md`: append-only history, one entry per completed task. Newest at the bottom.

## At the start of every task
1. Read `PROJECT_MEMORY.md`, and the last 5 entries of `TASK_LOG.md`.
2. Treat them as context, not truth. If memory conflicts with the code, trust the code and fix the memory.

## At the end of every task (before saying "done")
1. Append one entry to `TASK_LOG.md` using the template below.
2. Update `PROJECT_MEMORY.md` only if you learned something durable: a new convention, a decision and its reason, a pitfall, a changed contract.
3. Record only what actually happened. Never log work that was not done or checks that did not run.

## Entry template
```
## YYYY-MM-DD HH:MM | <short task title>
- Request: <what the user asked, one line>
- Changed: <files and what changed in each>
- Why: <reason or decision made>
- Verified: <exact commands run and result, or "not verified">
- Not done / risks: <skipped items, open issues, follow-ups>
```

## Rules
- Keep each entry under 10 lines. No code dumps, no secrets, no pasted logs.
- Never delete or rewrite old `TASK_LOG.md` entries. If one was wrong, add a correction entry.
- Do not store secrets, tokens, or personal data in memory files.
- If the task changed no files (a question or analysis only), skip the log entry.

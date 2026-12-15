---
trigger: model_decision
description: Apply when investigating a bug, error, failing build or test, unexpected behaviour, or when running terminal commands. Evidence-first debugging, root-cause fixes, terminal safety, and the two-strike rule.
---

# Debugging & Terminal Safety

## Debugging method
1. **Reproduce**: get the exact error, stack trace, log line, or failing test output. Read it fully. If you cannot reproduce it, say so and do not guess-fix.
2. **Locate**: follow the stack and data to the first point where reality differs from expectation.
3. **Hypothesize**: state one specific cause and the evidence for it.
4. **Confirm**: prove the hypothesis (log, test, minimal reproduction) *before* changing code.
5. **Fix the root cause**, not the symptom. Then add a regression test (see `14-role-qa-test-engineer`).
6. **Check siblings**: search for the same bug pattern elsewhere and list the hits. Fix them only if they are in scope.

## Forbidden shortcuts
`@ts-ignore`, `@ts-expect-error` without a reason, `eslint-disable`, `any` casts to silence errors, broad `catch {}` or `catch (e) { return null }`, `|| []` / `?? {}` fallbacks that hide missing data, retry loops that hide flakiness, and deleting a failing test.

## Two-strike rule
If **two targeted fixes** for the same problem fail, **stop**. Report what you tried, what you observed each time, your current best hypothesis, and what information would settle it. Do not try a third variation on your own.

## Terminal safety
- **Never run without explicit user approval:** `rm -rf`, `git reset --hard`, `git clean -fd`, `git push --force`, `git checkout -- .`, dropping or truncating DBs, `docker system prune`, mass file moves or deletes, or anything touching production.
- **Never install, upgrade, or remove packages** without approval. Propose the exact command and the reason.
- Prefer read-only commands for investigation (`git status`, `git diff`, `git log`, grep or search, running tests).
- Long-running processes (dev servers, watchers) are started deliberately and stopped when done.
- Quote paths with spaces (this workspace path contains spaces).
- After running a command, read its output. Do not assume success from a zero exit when warnings or errors were printed.

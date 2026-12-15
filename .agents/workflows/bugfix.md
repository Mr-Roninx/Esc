---
description: Diagnose and fix a bug with evidence, a regression test, and the two-strike rule.
---

1. Read memory files (`03-memory-protocol`).
2. Reproduce the bug and capture the exact error or output (`16-debugging-and-terminal`).
3. State a root-cause hypothesis with evidence, and confirm it without changing code.
4. Write a short plan covering cause, fix, regression test, and sibling occurrences. **Stop and wait for approval.**
5. Write the failing regression test first, then apply the fix, then confirm the test passes.
6. If two targeted fixes fail, stop and report (two-strike rule).
7. Run the pre-completion audit (`18-pre-completion-audit`).

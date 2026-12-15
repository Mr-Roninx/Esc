---
trigger: model_decision
description: "Use before declaring any code change complete or finished."
---

# Pre-Completion Audit

Before saying "done":

1. Review `git diff --stat` and the full diff. Revert any out-of-scope edits, reformatting, or deletions.
2. Confirm: no mocks, placeholders, or hardcoded values; no business logic added to the frontend; no technical wording in user-facing text; existing UI components used.
3. Run the project's real typecheck, lint, and relevant tests, including new tests for the change (see Testing & Quality). Do not claim a pass unless the command ran and succeeded.
4. Append the task entry to `.agent/memory/TASK_LOG.md` and update `PROJECT_MEMORY.md` if needed (see Memory Protocol).
5. Report briefly: files changed, what was verified, exact commands run, and anything not verified.

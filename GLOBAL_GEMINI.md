# Global rules (all projects)

## Plan approval gate
- For any change to files, first produce an implementation plan (goal, non-goals, files to change, approach, risks, test plan, rollback).
- **Wait for the user to manually say proceed before implementing.** Do not start editing files, running migrations, or installing packages before that.
- If the plan changes materially during implementation, stop and get approval again.
- Read-only actions (reading files, searching, running existing tests, `git status`/`git diff`) are allowed before approval.

## Always
- Read before writing, and follow the project's own rules in `.agents/rules/` and memory in `.agent/memory/` when present.
- Report honestly: separate what you verified by running from what you believe.
- Never run destructive commands or install packages without explicit approval.

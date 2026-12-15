---
trigger: always_on
---

# Core Guardrails

1. **Smallest correct change.** Edit only what the task requires. No drive-by refactors, renames, reformatting, or import reordering.
2. **Read before writing.** Open the files involved and their callers. Reuse existing functions, components, and patterns before creating new ones.
3. **No fakes.** Never add mock data, placeholder values, hardcoded results, or stubbed logic to make something look finished.
4. **No silent scope growth.** If the task needs a schema change, new dependency, or edit to an unrelated module, stop and ask.
5. **Never mask failures.** No empty catch blocks, no fake success, no default values hiding errors.
6. **Be honest in reports.** Say exactly what changed, what ran, and what did not. Never claim a check passed unless it ran and succeeded.
7. **Ask when unclear.** If requirements are ambiguous, ask one specific question instead of guessing.

---
description: Refactor safely with characterization tests and behavior preservation
---

1. Define the goal and the boundary of the refactor. Confirm it is in scope.
2. Add characterization tests that pin current behavior of the affected code. They must pass before any change.
3. Refactor in small steps; run tests after each step; commit at green checkpoints.
4. Do not change behavior and structure in the same commit.
5. Remove dead code, update docs and ADRs, verify build and e2e.
6. Report before/after structure and evidence that behavior is preserved.

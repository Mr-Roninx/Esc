---
trigger: model_decision
description: "Use when debugging errors, fixing failing builds or tests, or running terminal commands."
---

# Debugging & Terminal Safety

- Read the real evidence first: error log, stack trace, network response, or failing test output.
- Fix root causes. Do not silence problems with `@ts-ignore`, `eslint-disable`, `any` casts used to bypass errors, broad try/catch, or weakened tests.
- Never run without explicit approval: `rm -rf`, `git reset --hard`, `git checkout -- .`, `git clean -fd`, force push, database drop/reset.
- Do not install, upgrade, or remove packages to fix an error without explaining why and getting approval.
- **Two-strike rule:** if two targeted fixes fail, stop. Leave the workspace as is and report the exact error and your hypotheses.

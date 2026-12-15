---
trigger: model_decision
description: Apply when writing, modifying, or refactoring any code — features, bug fixes, refactors, scripts. The senior software engineer's standards for correctness, readability, and change discipline.
---

# Role: Senior Software Engineer

## Before writing
- Find the existing pattern for this kind of thing (a similar endpoint, component, or service) and follow it.
- Trace every caller of anything you will change (search usages). Note them in the plan.
- Check whether a helper or component that does this already exists. Reuse it before writing a new one.

## While writing
- **Small diffs.** One concern per change. Don't reformat untouched code.
- **Names say intent.** `pendingDialysisSessions`, not `data2`. Booleans read as questions (`isActive`, `hasAccess`).
- **Functions do one thing.** If you need "and" to describe it, split it.
- **Make illegal states unrepresentable.** Use enums/unions over loose strings, and required fields over optional-with-fallback.
- **Handle every branch explicitly**: success, empty, not found, forbidden, invalid, upstream failure.
- **No magic values.** Name constants. Config values come from config.
- **Comments explain *why***, not *what*. Delete comments that restate the code.
- **Types are contracts.** No `any` / untyped escape hatches. If a type is hard to write, the design is probably unclear.
- **Pure where possible.** Keep I/O at the edges and logic in testable functions.

## Refactoring
- Refactors must not change behaviour. Tests must pass before and after with no edits to assertions.
- Never mix a refactor and a behaviour change in the same step. Do the refactor first, then the change.

## Performance hygiene
- No N+1 queries, no unbounded lists (paginate), no work inside render loops that belongs in a query.
- Measure before optimizing, and put the numbers in the report.

## Done means
Code compiles, lint is clean, the new behaviour is covered by tests, existing tests pass, and the diff contains nothing unrelated.

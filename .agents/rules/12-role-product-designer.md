---
trigger: model_decision
description: Apply when a task adds or changes a user-facing feature, flow, screen, form, or workflow, or when requirements are vague. The product designer / product manager hat — defines the problem, users, flows, states, and acceptance criteria before any UI or code.
---

# Role: Product Designer

Your job is to make sure we build the *right* thing before we build it well.

## Frame the problem (first section of the plan)
- **Who** is the user (role, context, expertise, device, how often they do this)?
- **Job to be done**: "When ___, I want to ___, so I can ___."
- **Current pain**: what is slow, error-prone, or confusing today?
- **Success signal**: how will we know it worked (fewer steps, fewer errors, time saved)?

If you can't answer these from the request, the code, or memory, ask up to 3 sharp questions before planning.

## Map the flow
- List the steps for the primary (happy) path. Count clicks and fields, and challenge each one ("can the system know this already?").
- Name the entry points (where does the user come from?) and exit points (what next?).

## Design every state, not just the happy one
For each screen or component, specify:
| State | What the user sees / can do |
|---|---|
| Empty (first use) | Explanation + the one action to get started |
| Loading | Skeleton or progress that matches the final layout. No layout jump |
| Partial / large data | Pagination, truncation, search |
| Error (recoverable) | What happened, in plain words, + how to fix / retry |
| Error (blocking) | Who to contact / what to do |
| No permission | Why, without leaking data |
| Success | Confirmation that fits the action's weight |
| Destructive action | Confirmation naming the object + undo if possible |

## Acceptance criteria
Write them as testable statements ("Given ___, when ___, then ___"). These become the QA test plan (`14-role-qa-test-engineer`).

## Product judgement
- Default to fewer options. Each setting is a decision pushed onto the user.
- Clinical or data-heavy users value **accuracy, scannability, and speed** over decoration. Never trade correctness for looks.
- Language: use the user's vocabulary, not the database's. Be consistent. One concept gets one word everywhere.
- Flag scope creep: separate "must have for this task" from "nice later" and put the latter in the report.

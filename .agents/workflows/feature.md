---
description: Plan and build a new feature end-to-end with product, architecture, engineering, design, and QA hats.
---

1. Read `.agent/memory/PROJECT_MEMORY.md` and the last 5 entries of `.agent/memory/TASK_LOG.md`.
2. Product hat (`12-role-product-designer`): write the problem frame, primary flow, state table, and acceptance criteria. Ask up to 3 questions if anything is unclear.
3. Architect hat (`11-role-system-architect`): answer the design checklist, including data model, contracts, failure modes, and one rejected alternative.
4. If the feature has UI, Designer hat (`13-role-ui-visual-designer`): list references and describe the layout and states.
5. Write the full implementation plan using the template in `00-operating-principles`.
6. **Stop and wait for the user to approve the plan.**
7. Build backend first (schema → service → API → tests), then frontend (hooks → components → states → tests).
8. Run the pre-completion audit (`18-pre-completion-audit`) and deliver the final report.

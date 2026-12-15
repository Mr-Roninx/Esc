---
trigger: glob
globs: "src/**/*.{tsx,jsx,vue,svelte}"
description: "Frontend UI and state rules."
---

# Frontend UI & State

- Reuse existing components for behavior and structure (forms, modals, inputs). Visual styling follows the Frontend Design Direction rule, not framework defaults.
- No optimistic fakes: no temporary client-calculated values, fake IDs, or assumed totals. Show a real loading state, then render the backend response.
- Disable the trigger while a mutation is in flight to prevent duplicate submits.
- After create, update, or delete, set state from the backend response or re-fetch. Never patch local data by guessing.
- Do not use fallbacks (`|| "N/A"`, `?? 0`) to hide missing **required** backend fields. Defaults for genuinely optional fields are fine.
- No business logic, validation rules, or formulas in components.

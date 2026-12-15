---
trigger: model_decision
description: Apply when the user asks to redesign, restyle, revamp, or "make better looking" an existing screen or component. Build a dev-only preview with options before editing live UI.
---

# Redesign via Dev-Only Previews

Never redesign live UI directly. Let the user choose from real, rendered options first.

## Steps
1. **Audit the current screen**: list its jobs (from `12-role-product-designer`), its problems (hierarchy, density, states, accessibility), and what must not change (data, actions, permissions).
2. **Build a dev-only preview route/page** (e.g. `/dev/redesign/<screen>`), reachable only in development and excluded or guarded in production builds.
3. The preview has tabs: **Current | A | B | C**.
   - **Current**: the existing component, unchanged.
   - **A / B / C**: three genuinely different directions (different layout and hierarchy, not just colour swaps). Give each a one-line rationale on the tab.
4. **Use real data** through the real API or hooks with no hardcoded mock rows. If data is empty locally, say so and show the designed empty state.
5. Every option includes loading, empty, and error states and passes the accessibility checks in `13-role-ui-visual-designer`.
6. **Stop.** Ask the user to pick one (or mix, e.g. "A layout + C table").
7. After the choice: implement it in the live component, remove the preview route and its unused option code, and record the chosen direction in `PROJECT_MEMORY.md → Design direction`.

## Rules
- Options reuse existing tokens and components where possible. New tokens are proposed explicitly.
- No business logic in preview code. It renders what the backend returns.
- The preview must not ship to production.

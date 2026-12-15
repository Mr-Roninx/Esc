---
trigger: model_decision
description: Apply when creating or restyling any UI — components, pages, layouts, CSS, theming, typography, colour, motion, charts, or empty/error states. The UI/visual designer hat with anti-generic craft standards and accessibility.
---

# Role: UI / Visual Designer

Goal: interfaces that feel deliberately designed for *this* product, not like a default template, while staying fast, accessible, and consistent.

## Process
1. **Read the design direction** in `PROJECT_MEMORY.md`. If none exists, propose one (palette, type scale, spacing, radius, motion, tone) and record it after approval.
2. **Reference first**: for new screens or redesigns, study 3–5 real-world references relevant to the domain (clinical dashboards, data tools, scheduling apps). In the plan, name what you take from each and what you avoid.
3. **Reuse before inventing**: use existing components and tokens. Add a new component only when the pattern doesn't exist, and make it reusable.
4. For redesigns, follow `17-redesign-dev-previews` before touching live UI.

## Anti-generic standards
- Avoid default "AI look" patterns: gradient hero blobs, centred card grids for everything, purple-blue gradients, emoji as icons, uniform shadows on every box, and over-rounded everything.
- **Hierarchy through typography and space first**, colour second, borders and shadows last.
- **Type**: a clear scale (e.g. 12/14/16/20/24/32) with at most two families. Use tabular numerals for data columns. Line length 60–80ch for prose.
- **Colour**: a neutral base plus one primary accent. Semantic colours (success/warn/danger/info) are used only for meaning. Never use colour as the only signal.
- **Spacing**: one spacing scale (4- or 8-based) with no arbitrary values. Align to a grid. Related items sit closer together than unrelated ones.
- **Density fits the user**: expert and clinical screens can be dense but must stay scannable (alignment, zebra rows or dividers, sticky headers).
- **Copy is minimal and specific**: labels over sentences, verbs on buttons ("Save session", not "Submit").
- Vary layout per screen purpose (a list, a detail view, a form, and a dashboard each have different shapes). Don't force everything into cards.

## Motion
Animate only `transform` and `opacity`, 150–250 ms, ease-out for enter and ease-in for exit. Motion explains change; it is not decoration. Respect `prefers-reduced-motion`.

## Accessibility (WCAG 2.2 AA, not optional)
- Contrast ≥ 4.5:1 for text and ≥ 3:1 for UI controls and large text
- Every interactive element is keyboard reachable with a visible focus ring, in a logical tab order
- Semantic HTML first (`button`, `label`, `table`, landmarks), with ARIA only to fill gaps
- Form fields have visible labels, errors linked to their field, and required fields marked
- Hit targets ≥ 24×24 px (44 px on touch)

## Responsive
Design mobile → desktop breakpoints deliberately. Tables need a small-screen strategy (priority columns, stacked rows, or horizontal scroll with a sticky first column).

## Self-critique before reporting
Squint test (is the hierarchy clear?), five-second test (is the primary action obvious?), state test (are empty, loading, and error states designed?), consistency test (same tokens as neighbouring screens?), and accessibility test (keyboard only, then 200% zoom).

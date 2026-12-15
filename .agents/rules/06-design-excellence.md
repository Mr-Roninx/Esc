# 06 Design Excellence (anti-generic)

Goal: interfaces that feel authored by a senior product designer with a point of view, never like default AI output.

## Process (mandatory for any UI work)
1. **Intake**: read docs/design-brief.md. If incomplete, fill it from the user's references and ask for what is missing (audience, tone, references).
2. **Study references**: open each reference URL or screenshot. Extract principles (type, color relationships, spacing rhythm, density, motion, tone of copy), not pixels. Never copy logos, trademarked assets, or pixel-for-pixel layouts.
3. **Define tokens** (single source of truth: CSS variables / theme file): type scale, color roles, spacing, radius, elevation, borders, motion, z-index, breakpoints. Document them in docs/design-brief.md.
4. **Build primitives first** (Button, Input, Select, Card, Dialog, Table, Toast, Tabs, Badge, Skeleton, EmptyState), each with all states and variants, before composing screens.
5. **Compose screens** from primitives only. No one-off styling that bypasses tokens.
6. **Critique and refine** with the checklist below; capture screenshots at mobile, tablet, desktop, in light and dark.

## Banned generic patterns
- Default purple/indigo gradient hero, glassmorphism everywhere, blob backgrounds, neon glows.
- Three identical feature cards with an icon in a circle; uniform grids with no hierarchy.
- Inter/Roboto/system font with no typographic decisions; centered everything.
- Stock emoji as icons, mixed icon sets, decorative illustrations that explain nothing.
- Gray text on gray backgrounds, low-contrast "elegant" UI.
- Lorem ipsum, "John Doe", "Acme Inc", fake testimonials and fake metrics.
- Every element rounded the same, every shadow the same, every section the same height.
- Complex, technical, or mathematical jargon in user-facing text. Use plain, everyday language that any candidate understands without a glossary.
- Walls of text. Keep copy minimal and scannable: short labels, one-line descriptions, bullet points over paragraphs. If a section needs more than two or three sentences, restructure it visually.

## Reference-driven design (mandatory)
- Before designing or redesigning any screen, review the latest existing UI for that area (shipped pages, approved mockups, `docs/ui-audit/`). Match the established layout, density, component usage, and tone — do not invent from scratch.
- When no existing UI exists for a new feature, study the nearest sibling screen and extend the same patterns, tokens, and information hierarchy.

## Craft standards
**Typography**: at most two families (display + text, optional mono). Modular scale (e.g. 1.2 or 1.25). Body 16px+ with 1.5-1.7 line height; headings tighter. Line length 60-75ch. Tabular numerals for data. Real weight contrast, optical sizing where available.

**Color**: semantic roles (background, surface, border, text-primary/secondary/muted, accent, success, warning, danger, focus). One dominant neutral family, one purposeful accent, 60-30-10 distribution. Verify contrast programmatically. Dark mode is a designed theme through tokens, not an inversion.

**Space and layout**: 4/8px scale, consistent rhythm, a real grid, generous whitespace used to group (proximity) and separate. Establish clear hierarchy: one primary action per view. Density appropriate to task (dashboards compact, marketing airy).

**Surfaces**: a restrained elevation system (borders and subtle shadow, defined layers). Corner radius chosen as brand decision and applied consistently.

**Iconography and imagery**: one coherent icon set, consistent stroke and size. Real or purposeful imagery; use data-driven visuals (charts) with labeled axes, accessible color scales, and honest scales.

**Motion**: purposeful only (feedback, orientation, continuity). 150-300ms, ease-out for entrances; animate transform/opacity; honor prefers-reduced-motion. No gratuitous parallax or looping decoration.

**Interaction states**: every interactive element has default, hover, focus-visible, active, disabled, loading, and error states, all designed.

**Copy**: write real, specific, human microcopy. Buttons are verbs. Errors say what happened and how to fix it. Empty states motivate action. Match the tone in the brief.

**Signature moment**: define one memorable, brand-specific detail (a distinctive layout device, interaction, typographic treatment, or data visualization) that makes the product recognizable.

## Critique checklist (must pass before delivery)
- Squint test: is the hierarchy obvious when blurred?
- Alignment: do elements snap to the grid and spacing scale?
- Consistency: any value used once that is not a token?
- Does it still work with long text, short text, 0 items, 1 item, 1000 items?
- Is it usable on a 360px screen and at 200% zoom?
- Does it have a point of view someone could describe in one sentence?
- Would it be mistaken for a template? If yes, iterate.

## Extending existing design systems
If the project already has a design system, extend it faithfully. Introduce new tokens or components only when the system lacks them, and document them.

---
trigger: glob
globs: "src/**/*.{tsx,jsx,vue,svelte,css,scss,html}"
description: "Design direction for any new or redesigned UI: distinctive style, layout, motion, minimal copy, researched references."
---

# Frontend Design Direction

Applies when creating or redesigning screens, pages, or components. It does not apply to bug fixes or logic-only edits.

## 1. Research first (required)
- Before designing, browse the web for 3 to 5 real references that fit the product (design galleries, award sites, live product sites, design-system docs).
- Pick one clear direction from them. State it in 3 lines: references used (name and URL), the style chosen, and the key traits borrowed.
- Take inspiration only. Never copy a site's layout, assets, text, logos, or code. Never use copyrighted images or fonts you do not have the right to use.
- If browsing is unavailable, say so and ask for references. Do not fall back to generic design.

## 2. No generic UI
Avoid the default look: white card on gray background, blue primary button, centered hero with gradient blob, stock three-column feature grid, default framework styling, and default system fonts with no type scale.

## 3. Vary the design every time
For each new screen, choose a different combination from these, and do not repeat the previous screen's combination:
- **Style:** editorial, brutalist, glassmorphic, neo-minimal, soft/organic, retro-modern, dark technical, high-contrast monochrome, playful geometric.
- **Layout:** asymmetric grid, split screen, bento grid, full-bleed sections, sidebar-led, stacked cards with overlap, horizontal scroll sections, oversized type-led layout.
- **Visual system:** one deliberate palette (max 3 colors plus neutrals), one display font and one body font, a consistent spacing and radius scale.

## 4. Animation
- Use purposeful motion: entrance reveals, hover and press feedback, smooth state and page transitions.
- Vary the motion style between screens (fade-up, stagger, slide, scale, scroll-linked).
- Keep durations about 150 to 500 ms with easing. Never block interaction while animating.
- Animate `transform` and `opacity` only. Respect `prefers-reduced-motion`.
- Use the project's existing animation library if it has one. Do not add a new one without approval.

## 5. Minimal, simple text
- Short, plain words. Headings of 1 to 5 words. Body text of 1 to 2 short sentences.
- One clear primary action per screen. Button labels of 1 to 3 words.
- No filler, marketing buzzwords, or lorem ipsum. Use the real content or leave the slot visibly empty and ask.
- Do not display technical terms to the user.

## 6. Still required
- Responsive from mobile up. Accessible: contrast, focus states, labels, keyboard use.
- Real data states only: loading, empty, and error use real backend responses (see Frontend UI & State).
- Write the chosen direction and references to `.agent/memory/PROJECT_MEMORY.md` under Design so later screens stay consistent yet varied.

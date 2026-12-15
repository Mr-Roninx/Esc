---
name: frontend-design
description: Anthropic official frontend design skill. Directs coding agents to build distinctive, production-grade frontend interfaces with high aesthetic craft, avoiding generic AI-generated templates ("AI slop"). Use when building or styling web pages, components, dashboards, and landing pages.
---

# Frontend Design — Boutique Craft & Anti-Slop Guidelines

This skill guides AI coding assistants to design and build web interfaces with the sensibility of a design lead at a boutique digital studio. It directly counters common "AI slop" defaults (predictable purple-blue linear gradients, identical 3-column feature cards with icons inside colored circles, and placeholder filler) by enforcing intentional design choices, disciplined typography, and high production craft.

---

## 1. The Core Mindset: Defeating "AI Slop"

When generating frontend code, actively reject these predictable AI tropes:

| AI Slop Anti-Pattern | Studio Craft Replacement |
|:---|:---|
| Generic purple-to-indigo gradient on every hero header | A deliberate, content-driven color palette (e.g., deep slate, warm cream, crisp cobalt, or muted terracotta). |
| Predictable 3-column cards with icons in colored circles | Content-driven asymmetric layouts, structured tables, or intentional bento compositions. |
| Vague marketing filler text ("Empower your synergy with next-gen AI") | Clear, specific, task-oriented microcopy with concrete verbs and transparent value propositions. |
| Excessive decorative glows, nested borders, and bouncy hover physics | Quiet, disciplined surfaces where one focal element stands out and hover feedback is subtle (150ms transitions). |
| Cookie-cutter metric counters with arbitrary badges | Contextual metrics paired with comparison baselines, sparklines, or semantic verification tags. |

---

## 2. The 3-Phase Design Process

### Phase 1: Grounding & Planning (Before Writing Code)

1. **Understand the Brief & Subject**:
   - What is the user trying to accomplish?
   - What emotional tone is appropriate? (e.g., Enterprise credibility, developer precision, creative editorial).
2. **Define a Compact Token Palette (4 to 6 Tokens)**:
   - Base Surface (e.g., neutral slate, warm ivory)
   - Elevated Surface (cards, popovers)
   - Border (subtle separator, never harsh unless brutalist)
   - Text Primary & Text Secondary
   - One Intentional Accent Color (e.g., crisp blue `#2563EB`, amber `#D97706`, or emerald `#059669`)
3. **Establish the Visual Anchor**:
   - Identify the single most important element on the page (the data table, the candidate twin comparison, the voice wave indicator, or the primary CTA).
   - Everything else on the screen must remain disciplined and quiet to support this anchor.

### Phase 2: Restraint & The "Chanel Rule"

> *"Before leaving the house, take a look in the mirror and remove one accessory." — Coco Chanel*

- **Visual Restraint**: If you have added a drop shadow, a colored border, and a gradient background to a single card, remove at least two of them.
- **Color Discipline**: Avoid using more than 2 distinct accent hues in one view. Reserve vibrant colors strictly for interactive CTAs or semantic statuses (success/error).
- **Whitespace as a Feature**: Give elements room to breathe. Use generous internal card padding (`p-6`) and consistent component gaps (`gap-4` or `gap-6`).

### Phase 3: Production-Grade Execution & Polish

1. **Typographic Hierarchy**:
   - Use high-quality typefaces (Inter, SF Pro, Geist, Plus Jakarta Sans).
   - Use tight letter tracking (`tracking-tight`) on large headings (24px+).
   - Maintain generous line-height (`leading-relaxed`) on body text to prevent dense text blocks.
2. **Microcopy as System Design**:
   - Write buttons with clear verbs: "Export candidate profile", "Schedule interview", "Update scoring weights".
   - State errors neutrally without blaming the user: "Email format not recognized" instead of "You entered an invalid email address".
3. **Accessibility as the Quality Floor**:
   - Contrast ratio must meet or exceed WCAG AA (4.5:1 for normal text).
   - Visible keyboard focus rings (`focus-visible:ring-2 focus-visible:ring-offset-2`).
   - Honor reduced motion:
     ```css
     @media (prefers-reduced-motion: reduce) {
       * {
         animation-duration: 0.01ms !important;
         transition-duration: 0.01ms !important;
       }
     }
     ```
4. **Mobile Responsiveness (Down to 375px)**:
   - Never allow horizontal layout blowout.
   - Collapse sidebars into bottom navigation or sliding drawers on small screens.
   - Transform wide desktop tables into stacked responsive cards.

---

## 3. Self-Critique Checklist

Before presenting frontend work or concluding an implementation turn, ask yourself:

- [ ] Does this look like an off-the-shelf AI template, or does it feel custom-designed for this specific product?
- [ ] Is there one clear focal point, or are five different elements competing for visual attention?
- [ ] Is the color palette restrained to a cohesive token set without random one-off hex values?
- [ ] Are hover, active, focus, and disabled states implemented cleanly?
- [ ] Does the layout work seamlessly on both a 375px mobile screen and a 1440px desktop display?


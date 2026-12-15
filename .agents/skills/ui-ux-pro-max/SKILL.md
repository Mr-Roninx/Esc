---
name: ui-ux-pro-max
description: UI/UX Pro Max design intelligence skill. Provides searchable UI styles, color palettes with reasoning, font pairings, 119+ UX guidelines, accessibility rules (WCAG AA), responsive layout best practices, and framework-specific implementation patterns for React, Next.js, and Tailwind CSS.
---

# UI/UX Pro Max — Design Intelligence Skill

The `ui-ux-pro-max` skill equips AI coding agents with a structured design intelligence engine. Instead of generating generic, templated defaults, this skill enforces industry-proven design systems, accessible UI structures, and curated aesthetic choices tailored to the specific domain.

---

## 1. The 4-Step Execution Workflow

Before generating any frontend code or component markup, follow this mandatory 4-step execution pipeline:

```
[1. Analyze Requirements] -> [2. Build Design System] -> [3. Query Specialists] -> [4. Stack Implementation]
```

### Step 1: Analyze Requirements
- **Product Type**: Identify the application category (e.g., B2B SaaS, Talent/HR Platform, FinTech Dashboard, Developer Tool, Mobile App).
- **Target Audience**: Who uses this? (e.g., Recruiters needing fast bulk scanning, candidates needing clear feedback, executives reviewing KPIs).
- **Tech Stack**: Detect framework, styling, and icon systems (TalentTwin uses: Next.js 14 App Router, React 18, Tailwind CSS, Lucide React, Zustand, GSAP).

### Step 2: Establish Design System
- Establish a deliberate visual direction:
  - **Style Token**: Choose a primary aesthetic (e.g., *Light Enterprise Neutral*, *Bento Grid*, *Modern Minimalist*).
  - **Color Strategy**: Define 4 to 6 named semantic tokens (Surface, Border, Text Primary/Secondary, Accent, Semantic States).
  - **Typography**: Select clear typographic scales, weights, and line-heights.
  - **Spacing Scale**: Enforce a strict 4px/8px rhythmic scale (`p-2`, `p-4`, `p-6`, `gap-3`, `gap-4`).

### Step 3: Check Design Dials
Calibrate the interface along three primary dials:
- **Variance (Style Uniqueness)**:
  - `Low`: Clean enterprise utility (tables, data grids, high data density).
  - `Medium`: Modern SaaS with subtle depth, rounded cards, and badge accents.
  - `High`: Marketing hero sections, brand splash, or editorial showcases.
- **Motion (Animation Density)**:
  - `Subtle`: 150ms–200ms transitions on hover/focus only (`transition-colors duration-150`).
  - `Expressive`: Coordinated GSAP stagger on entry, drawer slides, accordion expansions.
- **Density (Information Spacing)**:
  - `Compact`: Enterprise dashboards, candidate tables, log viewers (small paddings, 12–13px text).
  - `Standard`: Candidate cards, modal dialogs, configuration forms (14–16px text).
  - `Spacious`: Onboarding wizards, empty states, hero sections.

### Step 4: Stack-Specific Implementation
- Write semantic, modular React components.
- Rely on reusable primitives (`@/components/ui/Button`, `Card`, `Badge`, `Input`, `Dialog`).
- Adhere to design tokens without hardcoded arbitrary hex values.

---

## 2. The 10-Tier Rule & Priority Framework

When conflicting priorities arise, resolve them using this strict hierarchy:

| Priority | Category | Core Mandate |
|:---:|:---|:---|
| **P1** | **Accessibility (WCAG AA)** | Text contrast ≥ 4.5:1, UI components ≥ 3:1. Visible keyboard focus rings (`focus-visible:ring-2`). Aria labels on icon-only buttons. Non-color reliant indicators. |
| **P2** | **Touch & Interaction** | Minimum interactive target 44×44px (or 36px on compact desktop with ample padding). Explicit loading feedback for async actions. Never use 0ms jarring transitions. |
| **P3** | **Performance & Layout Shift** | Zero Cumulative Layout Shift (CLS < 0.1). Pre-allocate space for skeleton loaders. Use WebP/SVG. Avoid layout-thrashing animations. |
| **P4** | **Style Consistency** | Never mix clashing styles (e.g. brutalist harsh borders with soft claymorphism). Keep border radiuses, shadows, and borders unified across all cards. |
| **P5** | **Responsive Layout** | Mobile-first breakpoints (`sm:`, `md:`, `lg:`, `xl:`). Prevent horizontal overflow (`overflow-x-hidden`). Responsive tables (stack or scroll with shadows). |
| **P6** | **Typography Hierarchy** | Maximum 2 font families. Headings `font-semibold` / `font-bold`, body `font-normal`. Line heights: `leading-tight` for titles, `leading-relaxed` for prose. |
| **P7** | **Semantic Color Usage** | Colors convey meaning: Green = Success/Verified, Yellow/Amber = Warning/Pending, Red = Error/Destructive, Blue/Indigo = Primary Action/Info. |
| **P8** | **Component States** | Every interactive element must define 6 states: Default, Hover, Active, Focus, Disabled, Loading. |
| **P9** | **UX Copywriting** | Specific, action-oriented button text ("Save changes", "Send invite", not generic "Submit"). Error messages explain what happened and how to fix it. |
| **P10** | **Anti-Pattern Elimination** | Ban raw emojis as icons. Ban decorative clutter that has no utility. Ban custom unstyled select boxes that break on mobile. |

---

## 3. Curated Color Palettes by Vertical

### 1. Enterprise SaaS & HR / Talent Platforms (TalentTwin)
* **Design Tone**: Credible, structured, light neutral surfaces with sharp semantic badges.
* **Tokens**:
  - `Surface App`: `#F8FAFC` (`slate-50`)
  - `Surface Card`: `#FFFFFF` (`white`)
  - `Surface Elevated`: `#F1F5F9` (`slate-100`)
  - `Border`: `#E2E8F0` (`slate-200`)
  - `Text Primary`: `#0F172A` (`slate-900`)
  - `Text Secondary`: `#64748B` (`slate-500`)
  - `Primary Accent`: `#2563EB` (`blue-600`) / Hover: `#1D4ED8` (`blue-700`)
  - `Success Badge`: Background `#ECFDF5` (`emerald-50`), Text `#065F46` (`emerald-800`), Border `#A7F3D0` (`emerald-200`)
  - `Warning Badge`: Background `#FFFBEB` (`amber-50`), Text `#92400E` (`amber-800`), Border `#FDE68A` (`amber-200`)

### 2. High-Tech & Developer Tools
* **Design Tone**: High contrast, crisp borders, dark or tinted surfaces, monospaced accents.
* **Tokens**:
  - `Surface App`: `#090D16` / `Surface Card`: `#111827`
  - `Border`: `#1F2937`
  - `Accent`: `#38BDF8` (`sky-400`) or `#818CF8` (`indigo-400`)

### 3. FinTech & Analytics
* **Design Tone**: Numbers-first clarity, tabular figures (`font-mono font-medium`), high density.
* **Tokens**:
  - `Positive Metric`: `#10B981` (`emerald-500`)
  - `Negative Metric`: `#EF4444` (`red-500`)
  - `Neutral Track`: `#E2E8F0` / `#334155`

---

## 4. Typography Standards

| Role | Size | Weight | Line Height | Tracking | Usage |
|:---|:---|:---|:---|:---|:---|
| **Display / Page Title** | `text-2xl` (24px) / `text-3xl` (30px) | `font-semibold` | `leading-tight` | `tracking-tight` | Dashboard page header |
| **Section Header** | `text-lg` (18px) | `font-semibold` | `leading-snug` | `tracking-tight` | Card & Tab headers |
| **Card / Subtitle** | `text-sm` (14px) | `font-medium` | `leading-normal` | `tracking-normal` | Table column headers, field labels |
| **Body Primary** | `text-sm` (14px) | `font-normal` | `leading-relaxed` | `tracking-normal` | Descriptions, list items, inputs |
| **Body Secondary / Caption** | `text-xs` (12px) | `font-normal` | `leading-normal` | `tracking-normal` | Timestamps, metadata badges |
| **Micro / Status** | `text-2xs` (11px) | `font-medium` | `leading-none` | `tracking-wide` | Status chips, uppercase pill labels |

---

## 5. Next.js & Tailwind Implementation Best Practices

### 1. Component Shell & Card Structure
```tsx
// Clean, token-based card implementation
import React from 'react';
import { Card } from '@/components/ui';

export function MetricCard({ title, value, change, isPositive }: MetricCardProps) {
  return (
    <div className="rounded-xl border border-token-border bg-surface p-5 shadow-card transition-shadow hover:shadow-card-hover">
      <p className="text-xs font-medium text-token-text-secondary uppercase tracking-wider">{title}</p>
      <div className="mt-2 flex items-baseline justify-between">
        <span className="text-2xl font-semibold tracking-tight text-token-text-primary">{value}</span>
        {change && (
          <span className={`inline-flex items-center text-xs font-medium ${
            isPositive ? 'text-token-success' : 'text-token-danger'
          }`}>
            {isPositive ? '↑' : '↓'} {change}
          </span>
        )}
      </div>
    </div>
  );
}
```

### 2. Form Inputs with Full State Coverage
```tsx
// Complete interactive input states
<div className="space-y-1.5">
  <label htmlFor="email" className="block text-xs font-medium text-token-text-secondary">
    Email Address
  </label>
  <input
    id="email"
    type="email"
    disabled={isLoading}
    className="w-full rounded-lg border border-token-border bg-surface px-3 py-2 text-sm text-token-text-primary placeholder:text-token-text-muted focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600 disabled:cursor-not-allowed disabled:bg-surface-elevated disabled:opacity-60 transition-colors"
    placeholder="you@company.com"
  />
</div>
```

### 3. Anti-Patterns to Strictly Avoid
1. **Never use inline styles for colors** (e.g., `style={{ color: '#3b82f6' }}`). Use Tailwind tokens.
2. **Never hide focus rings** (`outline-none` without a matching `focus-visible:ring-2` is an accessibility violation).
3. **Never place bare numbers or badges without labels** (e.g. a green dot with no text or tooltip is unreadable to screen readers).
4. **Never create hover jump effects** with negative margins or arbitrary scale transformations that cause layout jank. Use subtle border color and shadow changes.


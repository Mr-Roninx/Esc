---
name: web-artifacts-builder
description: Production-grade web component and artifact builder skill. Guides the creation of robust, interactive, multi-component React, Next.js, and Tailwind CSS interfaces with accessible primitives, state management, and polished micro-interactions.
---

# Web Artifacts Builder — Component Architecture & Interactive Systems

The `web-artifacts-builder` skill standardizes how multi-component, interactive React/Next.js interfaces, tabs, and dashboards are structured, styled, and wired to state. It ensures component modularity, strict TypeScript typing, accessibility compliance, and resilient asynchronous states.

---

## 1. Component Hierarchy Architecture

Follow the 3-tier modular component hierarchy for clean maintainability:

```
[Level 1: UI Primitives] -> [Level 2: Domain Molecules/Cards] -> [Level 3: Feature Views/Shells]
(@/components/ui)           (@/components/candidate, recruiter)    (@/components/dashboard/tabs)
```

1. **Level 1: Primitives (`@/components/ui/`)**
   - Headless or lightly-styled atoms: `Button`, `Input`, `Badge`, `Card`, `Dialog`, `Drawer`, `Tabs`, `Skeleton`.
   - Never import business logic or domain models into Level 1 primitives.
   - Rely on forwardRef and pass-through props (`...props`).

2. **Level 2: Domain Molecules & Cards (`@/components/candidate/`, `@/components/recruiter/`)**
   - Composed components that represent a discrete domain concept (e.g., `CandidateSkillCard`, `TwinComparisonView`, `JobMatchScoreBadge`).
   - Accept typed props and event callbacks (`onVerify`, `onSelectCandidate`, `onUpdateScore`).

3. **Level 3: Feature Shells & Tabs (`@/components/dashboard/tabs/`)**
   - Aggregate multiple Level 2 components into a complete user journey.
   - Connect directly to state stores (`useDashboardStore()`, `useAuth()`) and handle top-level loading/error boundaries.

---

## 2. Component Anatomy Standard

Every production React component in the project should follow this structure:

```tsx
import React, { forwardRef } from 'react';
import { LucideIcon } from 'lucide-react';

export interface ActionCardProps extends React.HTMLAttributes<HTMLDivElement> {
  title: string;
  description: string;
  icon: LucideIcon;
  badge?: {
    label: string;
    variant: 'success' | 'warning' | 'info' | 'neutral';
  };
  actionLabel?: string;
  onAction?: () => void;
  isLoading?: boolean;
}

export const ActionCard = forwardRef<HTMLDivElement, ActionCardProps>(
  (
    {
      title,
      description,
      icon: Icon,
      badge,
      actionLabel,
      onAction,
      isLoading = false,
      className = '',
      ...props
    },
    ref
  ) => {
    return (
      <div
        ref={ref}
        className={`rounded-xl border border-token-border bg-surface p-5 shadow-card transition-all duration-150 hover:border-slate-300 ${className}`}
        {...props}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-surface-elevated text-token-text-primary">
              <Icon className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-token-text-primary">{title}</h3>
              <p className="text-xs text-token-text-secondary mt-0.5">{description}</p>
            </div>
          </div>
          {badge && (
            <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-2xs font-medium ${
              badge.variant === 'success' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' :
              badge.variant === 'warning' ? 'bg-amber-50 text-amber-700 border border-amber-200' :
              'bg-slate-100 text-slate-700 border border-slate-200'
            }`}>
              {badge.label}
            </span>
          )}
        </div>

        {actionLabel && (
          <div className="mt-4 pt-3 border-t border-token-border flex justify-end">
            <button
              type="button"
              onClick={onAction}
              disabled={isLoading}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isLoading ? (
                <>
                  <span className="h-3 w-3 animate-spin rounded-full border-2 border-white border-t-transparent" />
                  <span>Processing...</span>
                </>
              ) : (
                <span>{actionLabel}</span>
              )}
            </button>
          </div>
        )}
      </div>
    );
  }
);

ActionCard.displayName = 'ActionCard';
```

---

## 3. Asynchronous State Coverage Checklist

Every view that fetches or mutates data must explicitly handle four UI states:

1. **Initial / Skeleton Loading State**:
   - Never show a blank screen. Use `<Skeleton className="h-24 w-full rounded-xl" />` matching the shape of the incoming content.
2. **Success / Populated State**:
   - The primary data layout with responsive grid or table layout.
3. **Empty State**:
   - If data array is empty (`items.length === 0`), render an `<EmptyState title="..." description="..." actionLabel="..." onAction={...} />`.
4. **Error / Retry Boundary**:
   - If API call fails, display an inline error alert with clear language and a visible "Retry" button.

---

## 4. Dialog & Modal Implementation Standard

When implementing modal dialogs or sliding drawers:
- **Backdrop**: Smooth dark overlay `bg-slate-900/40 backdrop-blur-sm`.
- **Keyboard Traps**: Pressing `Escape` must close the modal. Focus must be trapped within the modal container while open.
- **Scroll Lock**: The background `<body>` scroll must be locked when modal is open.
- **Focus Restoration**: When the dialog closes, return focus to the element that triggered it.

---

## 5. Animation Integration with GSAP

For interactive list items and cards, leverage the project's existing GSAP skills (`gsap-react`):

```tsx
import { useRef } from 'react';
import { useGSAP } from '@gsap/react';
import gsap from 'gsap';

export function AnimatedList({ items }: { items: ListItem[] }) {
  const containerRef = useRef<HTMLDivElement>(null);

  useGSAP(() => {
    gsap.from('.list-card', {
      y: 12,
      opacity: 0,
      duration: 0.35,
      stagger: 0.05,
      ease: 'power2.out',
    });
  }, { scope: containerRef });

  return (
    <div ref={containerRef} className="space-y-3">
      {items.map((item) => (
        <div key={item.id} className="list-card">
          {/* Card content */}
        </div>
      ))}
    </div>
  );
}
```


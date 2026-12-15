---
trigger: glob
globs: "**/*.{tsx,jsx,vue,svelte}"
---

# Frontend State & Components

(Visual and design standards live in `13-role-ui-visual-designer`. This file covers behaviour.)

## Components
- Reuse existing components and hooks first. Search before creating.
- Keep components presentational where possible: data fetching in hooks or containers, rendering in components.
- Props are typed and minimal. Don't pass whole objects when the component needs two fields.

## State
- **Server state comes from the backend.** Set UI state from the actual response, not from what you sent.
- **No optimistic fakes**: don't show success before the server confirms. If optimistic UI is explicitly approved, it must roll back visibly on failure.
- One source of truth per piece of state. Derive the rest and don't sync copies with effects.
- Keep URL-worthy state (filters, tabs, pagination) in the URL so it is shareable and survives refresh.

## Requests
- Disable the trigger (button or submit) while a request is in flight to prevent double submits.
- Every request has visible loading, success, and error handling. Errors show the backend message or code mapping (`20-api-and-errors`).
- Cancel or ignore stale responses (unmounts, rapid filter changes).
- Don't fetch in loops. Batch or use an endpoint that returns what the view needs.

## Data honesty
- Never hide a missing required field with a fallback (`?? "N/A"`, `|| 0`) unless the product spec says that's the correct display. Missing required data is a bug to surface, not paper over.
- Never compute business values client-side (`01-backend-authority`).

## Forms
- Labels, inline field errors from the server, required markers, a preserved input on error, and focus moved to the first error.
- Unsaved-changes guard on long forms.

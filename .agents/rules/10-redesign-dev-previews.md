# 10 Redesigns start as a dev page with three designs

When the user asks to **redesign** something (a page, card, section, component, flow), do not change the real UI first.

## Process
1. **Look first.** Read the current component and open it in the browser (rule 01). Note what is wrong with it.
2. **Build a dev-only comparison page** at `web/src/app/dev/<subject>/page.tsx`:
   - `if (process.env.NODE_ENV === "production") notFound();` and `robots: { index: false, follow: false }`.
   - Render it with the shared frame `web/src/components/dev/DevDesignPreview.tsx`. It gives every design tabs plus
     **Choose this design** and **Chat about this** buttons, which copy a ready-made message for the user to paste
     into the chat (a page cannot message Claude itself).
3. **Design three clearly different options** (A, B, C), different in layout, UI, colour and pattern, not three
   variations of one idea. Add a **Current** tab for comparison when the thing already exists.
4. **Use real data** from the existing API (rule 08): no fake records. Actions with side effects (apply, pay,
   send, delete) are no-ops on the dev page and say "Preview only".
5. **Share logic, not copies** (rule 08): derive the data once (e.g. a `build…Model()` function) and reuse the
   existing formatters and primitives in every option; each option differs only in presentation.
6. **Follow the design rules** (rule 06) and the project's palette decisions (e.g. blue family only, no solid
   green/violet/rose cards). Tokens only, no raw hex.
7. **Check it in the browser** (desktop and narrow width), fix what you see, run type check, lint and tests.
8. **Stop and let the user choose.** Report the dev page URL and one line per option. Only after the user picks
   one (or a mix) apply it to the real page, then remove the options that were not chosen.

## When it does not apply
- The user names the exact change ("make the button blue", "move X above Y"): just make it.
- A bug fix that changes appearance only incidentally.
- The user says to skip the comparison.

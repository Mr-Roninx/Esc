# Esc Landing Page Rule Book

*The laws for building a landing page that hooks in 3 seconds and builds hype by the scroll.*

---

## 00. The One Rule

**Every pixel either hooks, proves, or converts. If it does none, delete it.**

This is Esc's brand principle applied to the page itself: *Esc is not more. Esc is what matters.* The page must feel like the product: quiet, sharp, fast, and in control.

---

## 01. Goal and Audience

**Primary goal:** get a developer to run `esc init` (install) within one visit.

**Secondary goal:** get them to subscribe to Launch Special (₹49/month).

**Audience:**

- Developers using AI assistants (Cursor, Claude, Copilot) who have been burned by silent breakages
- Tech leads coordinating humans plus AI agents on one repo

**The emotional arc of the page:**

1. **Jolt** — "That's exactly what happened to me."
2. **Relief** — "There's a way to see it coming."
3. **Proof** — "It's fast, local, and real."
4. **Want** — "I need this in my terminal today."
5. **Action** — one click.

---

## 02. Color Rules

### The Palette

| Role | Name | Hex | Usage |
| :-- | :-- | :-- | :-- |
| Background | Cream Linen | `#F5EFE0` | Page background, 70% of all surface area |
| Primary | Black | `#0A0A0A` | Headlines, body text, borders, primary buttons, dark sections |
| Secondary A | Cobalt Blue | `#0047AB` | Links, "safe/connected" states, trace lines, data highlights |
| Secondary B | Tangerine | `#FF7A1A` | Warnings, hype moments, CTA hover, "break" alerts, key highlights |
| Surface | Deep Cream | `#EAE2CE` | Cards, code blocks on light sections |
| Inverse text | Linen | `#F5EFE0` | Text on black sections |

### The Laws of Color

1. **Cream and black do 90% of the work.** Cobalt and tangerine are seasoning, not the meal.
2. **Never use pure white (`#FFFFFF`) or any gradient.** No purple. No neon. No glassmorphism.
3. **Tangerine means "attention."** It marks the break, the warning, the hero highlight, the main CTA accent. Using it for decoration weakens it.
4. **Cobalt means "connected and safe."** It marks traces, dependency lines, confirmed states, and links.
5. **Story logic:** tangerine is the problem, cobalt is the answer. Show a tangerine break, then a cobalt trace resolving it.
6. **Never put tangerine text on cream for body copy.** Contrast is too low. Use tangerine as a fill with black text on top, or as a large display accent only.
7. **Cobalt text on cream is fine.** Black text on tangerine is fine. Linen text on cobalt or black is fine.
8. **Dark sections are allowed:** use black (`#0A0A0A`) with linen text. Use at most 2 dark sections on the whole page for rhythm.
9. **One accent per viewport.** On any single screen, pick one dominant accent (cobalt or tangerine) and let the other appear only in small amounts.

---

## 03. Typography Rules

1. **Two typefaces only.**
   - **Display and UI:** a bold grotesque (e.g., *Space Grotesk*, *Inter Tight*, or *Satoshi*). Heavy weights (700–800) for headlines.
   - **Code and technical:** a clean monospace (e.g., *JetBrains Mono* or *IBM Plex Mono*).
2. **Headlines are huge.** Hero headline: `clamp(3rem, 9vw, 8rem)`. Tight leading (0.95–1.0) and tight tracking (-0.03em).
3. **Body text:** 18–20px, line height 1.5, max width 60 characters.
4. **Sentence case for body, lowercase for brand moments.** The product name is written **Esc** in prose and `esc` in terminal contexts.
5. **Monospace is a character, not a decoration.** Use it for commands, numbers, labels, and timestamps. Never for paragraphs.
6. **Highlight with weight and underline, not italics.** One hand-drawn style underline in tangerine under the single most important word per section is allowed.
7. **Give fallback stacks** for every font.

---

## 04. The Hero: The Hook Law

The hero has **3 seconds** to land. Treat it like a trailer, not a brochure.

### Hero Structure (top to bottom)

1. **Tiny pill label (mono):** `LIVING MEMORY FOR SOFTWARE`
2. **Headline (massive)**
3. **One-line subhead (max 20 words)**
4. **Primary CTA + install command** side by side
5. **Hero visual:** the giant **Esc keycap**
6. **Proof strip:** four numbers

### Headline Options (pick one, test the others)

- **"Press Esc. See what breaks. Before it breaks."** *(recommended: ties the product name to the action)*
- "Your AI just broke checkout. Esc saw it coming."
- "Stop shipping surprises."
- "Esc is not more. Esc is what matters." *(save for the closing section)*

### Subhead Options

- "Esc connects the dots across your whole codebase and warns you before a change breaks anything."
- "Your UI, API and database finally speak to each other. Esc tells you what a change will touch before you save."

### Hero Visual: The Esc Keycap

- A giant, physical, black keycap reading **esc** in cream, centered or right-aligned.
- Subtle shadow and a real pressed state.
- **On load:** the keycap is slightly raised.
- **On click or scroll trigger:** it presses down, and a cobalt trace line shoots outward connecting a UI button to an API route to a database table. A tangerine flag marks the node that would break.
- This one interaction **is** the product pitch. Make it satisfying (a soft click sound is allowed only if muted by default).

### Hero Proof Strip (four numbers, mono font)

| `<50ms` | `<10ms` | `100%` | `₹49` |
| :-- | :-- | :-- | :-- |
| sync on every save | blast radius query | runs locally | to start |

### Hero Rules

- **No carousel. No stock photos. No hamburger-menu clutter.** Nav has: logo, three links, one button.
- **One primary CTA.** Never two competing buttons of equal weight.
- The CTA button is **black with linen text**; on hover it flips to **tangerine with black text**.
- Install command sits next to the CTA in a code pill with a one-click copy button: `esc init`.

---

## 05. Page Structure (Section by Section)

Follow this order. Do not reorder without a reason you can defend with data.

### Section 1: Hero

See above.

### Section 2: The Pain (Jolt)

**Purpose:** make the visitor wince.

- **Headline:** "A database column changes on Monday. Checkout crashes on Thursday."
- Show a simple animated timeline: a tiny edit, a silent tangerine ripple spreading across UI, API and database, then a crash in production.
- Follow with three short pain cards, each with a mono label:
  - `HIDDEN BREAKAGES` — Nobody holds every cross-connection in their head.
  - `AI COLLISIONS` — Agents overwrite each other without knowing.
  - `CONTEXT AMNESIA` — Every AI task starts from zero.
- **Rule:** the pain section must be **short**. One screen and a half at most.

### Section 3: The Turn (Relief)

**Purpose:** introduce Esc as the answer in one sentence.

- **Headline:** "Esc remembers everything, so you don't have to."
- One sentence: "Esc is the living memory of your software project. It watches your files, connects the dots, and warns you before you save."
- Transition the background moment: the page goes from cream to black (first dark section) as the "lights come on."

### Section 4: The Four Superpowers (Proof)

Use **four large, interactive blocks**, not a boring icon grid. Each one has a micro-demo.

1. **The Complete Code Map**
   - Demo: the path `Pay Now → POST /api/checkout → requireSession() → Order` drawn as cobalt connected nodes. Hovering a node shows file and line number.
2. **The Break Warning (Impact Shield)**
   - Demo: edit a symbol in a mock editor; tangerine highlights appear on every dependent screen, route and model. Label: "Blast radius: 7 dependents." *(clearly illustrative)*
3. **Traffic Control for AI and Teams**
   - Demo: two agent avatars reach for the same file; one gets a lock badge, the other waits. Copy: "Temporary editing locks. No overwritten work."
4. **Universal AI Plug**
   - Demo: logos or names of Claude Desktop, Cursor, VS Code, Terminal connect with a single click animation. Copy: "One click. Your assistants get the memory."

A fifth, smaller strip follows: **"Always in sync, under 50ms."** Show a live-feeling counter ticking `23ms`, `31ms`, `18ms`.

### Section 5: See It in Action (Hype Demo)

**Purpose:** let them feel the product.

- A faux terminal on a black card with a typed-out sequence:

  ```
  $ esc init
  $ esc watch
  $ esc blast "PaymentCard"
  ```
- Output reveals the cross-plane impact in cobalt lines, with one tangerine warning line.
- Add a replay button.
- **Rule:** all demo output must be plausible and clearly sample data.

### Section 6: Under the Hood (Credibility for Engineers)

**Purpose:** convince the skeptical staff engineer.

- Display the three-plane diagram (Presentation, Interface, Data) as stacked horizontal layers with cobalt links between them.
- Four invariant cards:
  - **Offline and private:** 100% local. Your source never leaves your machine.
  - **Deterministic:** incremental scan equals full scan.
  - **Sub-10ms queries:** on 50,000+ symbols and 10,000+ files.
  - **Memory bounded:** under 15MB steady-state heap.
- Link to docs and CLI reference.

### Section 7: The Command Line (Tactile Section)

- Present the CLI table as a cheat sheet card, styled like a printed index card on Deep Cream.
- Include: `esc init`, `esc sync`, `esc watch`, `esc blast`, `esc trace`, `esc serve`, `esc mcp`, `esc context`.
- Each command has a copy button.

### Section 8: Pricing (Make It Feel Like a Steal)

- Headline: "Start free. Upgrade for the price of a chai." *(or similar light, local tone)*
- Highlight **Launch Special** as the featured plan: black card with tangerine badge **"LAUNCH SPECIAL"**.
- Show **₹49 / month ($0.59)** big, with "25,000 ops / month" and "Instant Razorpay / UPI."
- Other tiers (Community, Pro Developer, Team) sit on cream cards.
- **Rule:** the featured plan is visually louder than the rest by a clear margin. One featured plan only.
- See Section 11 for a pricing consistency note.

### Section 9: The Closer (Brand Moment)

- Full-viewport. Cream background. Massive black type:

  **Esc is not more.** **Esc is what matters.**
- Underneath: primary CTA again plus the install command.
- Tiny tangerine dot after "matters." as a signature.

### Section 10: Footer

- Minimal. Logo, docs, GitHub, pricing, contact. Nothing else.
- Mono-font line: `Runs 100% locally. Built for people who ship.`

---

## 06. Copywriting Rules

1. **Short sentences. Active voice. No filler.** If a sentence works without an adjective, remove the adjective.
2. **Lead with the pain, then the relief.** Never lead with the technology.
3. **Talk to one developer.** Use "you." Never "users" or "teams" in headlines.
4. **Specific beats vague.** "Under 50ms" beats "blazing fast." "Checkout crashes on Thursday" beats "production issues."
5. **Banned words:** *revolutionary, seamless, cutting-edge, game-changing, leverage, synergy, unlock, supercharge, next-generation, empower.*
6. **Headlines max 10 words.** Subheads max 20. Paragraphs max 3 lines on mobile.
7. **Every section opens with a mono-font label** (e.g., `01 / THE PROBLEM`) to create a sense of progression.
8. **Repeat the brand line sparingly.** It appears in the closer, and once as a quiet echo earlier. Never in every section.
9. **Only claim what the product documentation supports.** Do not invent customer counts, testimonials, logos, or benchmarks. If you want social proof, wait for real proof (see Section 11).

---

## 07. Hype Mechanics (How to Create Energy)

Hype comes from **momentum, specificity, and scarcity**, not from exclamation marks.

1. **Momentum through scroll.** Each section should reveal something new and slightly bigger than the last. Use sticky scroll-driven storytelling for the superpowers section.
2. **The Esc keycap as a recurring motif.** It appears in the hero, in the nav (as a tiny logo), as a keyboard-shortcut easter egg, and in the closer.
3. **Easter egg:** pressing the real **Esc key** on the page triggers the "break warning" overlay animation, with a tangerine flash and a small message: *"Nothing broke. That's the point."* Mention it once in the hero: `Try pressing Esc.`
4. **Live numbers.** Show animated counters for latency and ops. Numbers in monospace create a feeling of precision.
5. **Scarcity with honesty.** The ₹49 plan is called **Launch Special**. Use a quiet badge: *"Launch pricing."* Do not add fake countdown timers or fake "only 12 spots left." Only add urgency if it is real.
6. **Social proof slot (reserved).** Leave a clearly designed module for real quotes, GitHub stars, or logos. Fill it only with real, verifiable data. If none exists yet, omit the module entirely.
7. **Hype through confidence, not volume.** Big type, lots of cream space, and a calm tone say "we know what we're doing."

---

## 08. Layout and Spacing Rules

1. **Grid:** 12-column desktop, 4-column mobile. Max content width 1200px, with hero allowed to bleed.
2. **Spacing scale (8px base):** 8, 16, 24, 32, 48, 64, 96, 128, 192.
3. **Section padding:** 128px vertical on desktop, 72px on mobile.
4. **Whitespace is a feature.** Cream space is the brand. Do not fill it.
5. **Borders over shadows.** Use 2px solid black borders on cards and buttons. Only the keycap gets a real shadow.
6. **Corners:** 12px radius on cards, 999px on pills, 4px on code blocks. Pick these and keep them.
7. **Alignment:** left-aligned text by default. Centered text only in the hero and the closer.
8. **Cards feel like objects.** Offset hard shadow (`6px 6px 0 #0A0A0A`) on hover is allowed for the pricing and command cards.

---

## 09. Motion Rules

1. **Motion has a job.** It shows cause and effect: edit, then ripple, then trace. If it doesn't explain, remove it.
2. **Timing:** 150–250ms for UI feedback, 400–700ms for section reveals, easing `cubic-bezier(0.2, 0.8, 0.2, 1)`.
3. **Only animate `transform` and `opacity`** for performance.
4. **Respect `prefers-reduced-motion`.** Replace animations with instant states and static diagrams.
5. **No parallax gimmicks, no auto-playing background video, no floating blobs.**
6. **The keycap press is the signature animation.** It should be the best-feeling interaction on the page. Spend the polish budget here.

---

## 10. Components

### Buttons

- **Primary:** black fill, linen text, 2px black border, pill or 12px radius. Hover: tangerine fill, black text, slight lift.
- **Secondary:** transparent, black text, 2px black border. Hover: cobalt fill, linen text.
- **Rule:** one primary button per viewport.

### Code Pill

- Deep Cream background, mono font, black text, copy icon on the right. On copy, icon changes to a cobalt check for 1.5 seconds.

### Labels

- Uppercase mono, 12–13px, letter spacing 0.08em, cobalt on cream or tangerine fill with black text for badges.

### Cards

- Cream or Deep Cream background, 2px black border, 12px radius, generous padding (32px).

### Diagrams

- Nodes: black outline, cream fill.
- Safe connections: cobalt, 2px.
- Broken or at-risk connections: tangerine, 2px, dashed.

---

## 11. Truth and Accuracy Rules

Esc's credibility is its brand. The page must never overpromise.

1. **Use only facts from the product document:** sub-50ms hot sync, sub-10ms queries, 50,000+ symbols and 10,000+ files, under 15MB memory, 100% local, MCP bridge, and the tier prices.
2. **Label demos as illustrative.** A small caption such as *"Sample output"* under any mock terminal or diagram.
3. **No invented testimonials, user counts, or company logos.**
4. **Pricing consistency check (resolve before launch):** the source lists **Launch Special (₹49/month)** and **Pro Developer ($29/month)** with the **same 25,000 ops quota**. Clarify the difference on the page (e.g., Pro includes extended API token integrations) so visitors don't feel confused.
5. **Currency clarity:** show ₹ and $ clearly. Consider auto-detecting region to show the relevant currency first.
6. **Say "warns you before you save" carefully.** Keep the claim aligned with how the product actually behaves in editors and agents.

---

## 12. Responsive and Performance Rules

1. **Mobile first.** Most first visits come from social links on phones.
2. **Hero on mobile:** headline, subhead, CTA, then keycap. Keycap scales to 60% width.
3. **Tap targets:** at least 48px.
4. **Performance budget:** Largest Contentful Paint under 2 seconds on mid-range mobile. Total JS under 150KB if possible.
5. **No heavy libraries for simple effects.** Use CSS and small vanilla JS before adding animation frameworks.
6. **Fonts:** self-host or use `font-display: swap`. Preload the display font.
7. **Images:** prefer inline SVG for diagrams and the keycap. Avoid raster images where vector works.

---

## 13. Accessibility Rules

1. **Contrast:** body text must meet WCAG AA. Black on cream passes comfortably. Never set tangerine text on cream for small text.
2. **Keyboard navigation:** every interactive element reachable and visible-focus styled (3px cobalt outline with 2px offset).
3. **Esc key easter egg must not trap focus** or interfere with modal-closing behavior. Only trigger when no modal is open.
4. **Alt text and ARIA labels** for diagrams. Provide a text alternative for the code map.
5. **Reduced motion** and **reduced transparency** preferences respected.
6. **Sound is off by default.**

---

## 14. Conversion Rules

1. **Primary CTA copy:** "Get Esc free" or "Run esc init." Avoid "Learn more" and "Submit."
2. **CTA appears at least four times:** hero, after superpowers, in pricing, in the closer.
3. **Reduce friction:** no email wall before showing the install command.
4. **Free tier is the front door.** The page should make "Community: Free Forever" easy to find and feel generous.
5. **Pricing CTA for Launch Special:** "Start for ₹49." Pair with reassurance text: "Pay with UPI in seconds."
6. **Sticky nav CTA** appears after the hero scrolls out of view.
7. **Analytics events to track:** hero CTA click, install-command copy, keycap interaction, Esc easter-egg trigger, pricing card view, Launch Special click, scroll depth at 25/50/75/100%.

---

## 15. The Do and Don't List

### Do

- Do let the cream space breathe.
- Do make the keycap interaction unforgettable.
- Do show real command names and realistic sample output.
- Do use tangerine for danger and cobalt for safety, consistently.
- Do write headlines a developer would screenshot and share.
- Do keep the page under 10 sections.

### Don't

- Don't use gradients, glow effects, or dark-mode neon.
- Don't use stock imagery or generic "team at laptop" photos.
- Don't add chatbots, popups, or cookie-style interruptions beyond what's legally required.
- Don't use more than two typefaces.
- Don't write "AI-powered" as a headline. Esc is memory for AI, not hype about AI.
- Don't fake urgency or fake social proof.
- Don't explain every feature. Show the four that matter.

---

## 16. Pre-Launch Checklist

**Hook**

- [ ] A stranger understands what Esc does within 3 seconds of landing.
- [ ] The keycap press interaction works on desktop and mobile.
- [ ] Hero headline is under 10 words.

**Brand**

- [ ] Only cream, black, cobalt, tangerine (plus Deep Cream surface) appear.
- [ ] Tangerine means warning/attention. Cobalt means connected/safe. Everywhere.
- [ ] "Esc is not more. Esc is what matters." appears in the closer.

**Truth**

- [ ] Every number traces back to the product document.
- [ ] Demos are labeled as sample output.
- [ ] Pricing differences between Launch Special and Pro Developer are clear.

**Craft**

- [ ] Mobile layout reviewed on a real phone.
- [ ] LCP under 2 seconds.
- [ ] Reduced-motion mode tested.
- [ ] Keyboard-only navigation tested.

**Conversion**

- [ ] Install command copy works in one click.
- [ ] CTA present in hero, mid-page, pricing, and closer.
- [ ] Analytics events firing.

---

## 17. Quick Reference Card

| Item | Rule |
| :-- | :-- |
| Background | Cream Linen `#F5EFE0` |
| Primary | Black `#0A0A0A` |
| Secondary | Cobalt `#0047AB` (safe, connected) and Tangerine `#FF7A1A` (warning, hype) |
| Fonts | Bold grotesque plus monospace |
| Hero hook | "Press Esc. See what breaks. Before it breaks." |
| Signature object | The giant Esc keycap |
| Signature moment | Keycap press, cobalt trace, tangerine break flag |
| Easter egg | Pressing real Esc key triggers the break warning animation |
| Featured plan | Launch Special, ₹49 / month |
| Closer | "Esc is not more. Esc is what matters." |

> **Final test:** if you can remove a section, a color, or a word and the page still hooks, converts and feels like Esc, remove it.

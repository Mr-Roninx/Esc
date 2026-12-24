# Task Log

(Append-only. Newest entries at the bottom.)

## 2026-11-27 23:33 | Duplicate consolidation pass (Slices 1-5)
- Request: Full-stack audit report + vertical-slice consolidation of duplicate modules into SSoT originals.
- Changed: Upgraded `core/semantic_cache.py`, `outbox_service.py`, `core/queues.py`, `document_integrity.py`, `ai_gateway.py`, `api/v1/router.py`, `lib/utils.ts`, `BillingWorkspace.tsx`, `lib/api/index.ts`, callers/tests; removed `services/semantic_cache.py`, `core/tasks.py`, `services/integrity_checker.py`, `recruiter/candidate-detail/meetingLink.ts`.
- Why: Eliminate cross-worker in-memory cache/queue drift, outbox handler overwrites, and scattered FE/BE helpers.
- Verified: Targeted `pytest` suites + `web` `tsc`, `eslint`, and `vitest` (final combined run pending below).
- Not done / risks: Legacy `question_generator.py`, `flags.ts` legacy shells, and DB table deprecations left intact pending explicit test/schema migration.

## 2026-12-23 00:55 | Esc defect fixes and landing page design previews
- Request: Fix all findings from the bug hunt; then redesign the landing page in black and lime with three designs per section on the dev site.
- Changed: Billing webhooks/quota, accounts, API key roles, `--dry-run`, commit recovery, watcher, claims, leases, blast radius and proxy handling in `packages/cli` and `packages/dictionary`; `tests/regressions/`; docs and env examples. Added `packages/ui/src/dev/` served at `/dev/landing` in development only.
- Why: 15 reproduced defects; the redesign needs a choice before the live page changes.
- Verified: See the task report for exact commands and results.
- Not done / risks: No live Razorpay or Render test. Superseded by the entry below for the nav and hero.

## 2026-12-23 | Landing nav and hero, Design A
- Request: Put Design A (ripple) live and start the next section.
- Changed: `packages/ui/src/landing/` (nav, ripple, styles, font), `App.tsx`, `LandingPage.tsx`, `index.css`, `scripts/playwright-suite.mjs` selectors. "How it works" now uses the Layers design (`landing/HowLayers.tsx`). Features now uses the enhanced switch design (`landing/FeaturesSwitch.tsx`); Install now uses the tile map design (`landing/InstallMap.tsx`). The closing section now uses the plan stairs design (`landing/PlanStairs.tsx`). The footer now uses the big links design (`landing/SiteFooter.tsx`) on every page. Sign in, sign up, password reset, payment and the new `/usage` page now use the Tiles design (`AuthPage.tsx`, `PaymentPage.tsx`, `UsagePage.tsx`, `account/`). The dev previews were removed.
- Why: Chosen by the user.
- Verified: See the task report.
- Not done / risks: The Terms dialog keeps the old look, and its text says plans renew each cycle while live payments are one-time for 30 days. Live Razorpay not tested.

## 2026-12-23 | Plans and usage reach the command line
- Request: Make a paid account work in the customer's terminal; people without an account get Free limits.
- Changed: `packages/cli/src/account/client.ts`, `file-lock.ts`, `interface/gates.ts`, `interface/dispatcher.ts`, `commands/{api,billing,gate,serve}.ts`, `billing/{quota,provider,types}.ts`, `authorization.ts`, `tsup.config.ts`; new `GET /api/account/plan` and `POST /api/account/usage`; docs; `tests/regressions/account-plans.test.ts`.
- Why: Website keys became separate Free keys locally, and projects without a key had no limits.
- Verified: See the task report.
- Not done / risks: Off until a build sets `ESC_ACCOUNT_URL`. Needs permanent server storage first. Usage through `esc mcp` counts once per start, not per tool call. The Terms dialog does not mention stored command names.

## 2026-12-23 | Backend, API, features and memory audit fixes
- Request: Fix all 14 audit findings, including limiting account keys and keeping only the newest 20 map copies.
- Changed: New `packages/cli/src/{memory,live-clients,project-status}.ts` and `packages/dictionary/src/core/{file-lock,git}.ts`; `commands/{serve,key,task,decide,handoff,sync,update,history,api}.ts`, `mcp.ts`, `authorization.ts`, `auth/users.ts`, `billing/quota.ts`; dictionary store, transaction, protocol, jobs and concurrency; removed `commands/task-utils.ts` and `cli/src/file-lock.ts` (moved). New `esc task note --as` and `esc handoff --agent`. Tests: `tests/regressions/{server-access,shared-memory}.test.ts`.
- Why: Account keys could read the server project, damaged keys were overwritten, simultaneous saves were lost, and handoffs left out notes and decisions.
- Verified: See the task report.
- Not done / risks: Three older tests expected the old behaviour and were corrected (`enhancement-resilience`, `fault-injection`, `auth-endpoints`). `npm run lint` now skips the downloaded skills in `.agents/skills/`.

## 2026-12-23 | Core: exact impact analysis
- Request: Start working on the Esc core.
- Changed: New `packages/dictionary/src/link/{usages,usage-linker}.ts` (function-level links, rebuilt on each update from `.esc/cache/usages.json`); `impact/cross-stack.ts` follows only what uses the target; `pipeline.ts`, `commands/{blast,sync}.ts`; `tests/regressions/impact-links.test.ts`. `npm run lint` skips `.agents/skills/`.
- Why: Impact missed most real callers and counted nearly the whole map as affected.
- Verified: Every direct link in this repo compared with TypeScript's own references; see the task report.
- Not done / risks: Function-level links cover TypeScript and JavaScript only. Search ranking still favours small local variables.

## 2026-12-23 | Core: one search for everything
- Request: Start on search.
- Changed: New `packages/dictionary/src/retrieval/{search,words}.ts` and `core/file-cache.ts`. `esc query`, `esc context`, `esc brief`, `esc_query`, `esc_context`, `esc_brief` and `search` all use `GraphSearch`. Sync keeps the words of each file, including comments, in `.esc/cache/words.json`. `esc brief` lists where to start instead of a card preview. Tests in `tests/regressions/search.test.ts`.
- Why: Five searches ranked differently, none read comments, and small variables crowded out the right code.
- Verified: 40 plain questions with known answers, before and after; see the task report.
- Not done / risks: Search matches words, not meaning, so a question that shares no words with the code can miss it.

## 2026-12-23 | Core: faster updates
- Request: Start on the update speed.
- Changed: New `packages/dictionary/src/store/projection.ts` writes only the database rows that differ. `pipeline.ts` remembers login checks and screens per file in `.esc/cache/screens.json`. Database getters return rows in a fixed order. Saving a revision no longer writes the map back into the store it came from. TypeScript loads only when code is read (`packages/dictionary/tsup.config.ts`). Tests in `tests/regressions/update.test.ts`.
- Why: Every update rewrote the whole database, and dropped login checks and screens of every file that had not changed.
- Verified: After edits, a move and a deletion, all 13 tables match a map rebuilt from nothing. One-file update, 288 files, last commit vs now, run in turns on a busy computer: middle 4805 to 3287 ms, best 3649 to 2486 ms. Build, typecheck, lint and 23/23 browser checks pass. Vitest: 482 passed, 1 skipped, 1 timed out under load (`hardening-full-flow`, passes alone).
- Not done / risks: The first sync after upgrading reads every file once. Rollback: revert the change, then run `esc rebuild`.

## 2026-12-23 | Core: exact links for Python, Go, Java, Kotlin and Dart
- Request: Link which function or class uses which in these five languages.
- Changed: New `packages/dictionary/src/link/code/` (one reader per language, a shared resolver and linker; results kept in `.esc/cache/code.json`). `link/usage-linker.ts` and `pipeline.ts` use it; the adapters take their functions and classes from it instead of guessing calls by name. Go methods are now stored as `Type.Method`. `parse/jvm.ts` finds Java methods with a faster pattern. Tests in `tests/regressions/code-links.test.ts`.
- Why: Calls were matched by bare name, so methods with the same name were mixed up. The old Java pattern could take minutes.
- Verified: Method links compared with each compiler, found / correct: Java 99.2 / 99.5 (JDK `java.net.http`), Dart 99.6 / 99.7 (Flutter tools), Kotlin 99.1 / 98.7 (Flutter Gradle plugin, 233 calls), Python 91.2 / 98.9 (pip). Java pattern: same result on 255 files. Build, typecheck, lint, 491 tests (1 skipped) and 23/23 browser checks pass.
- Not done / risks: Go has no compiler here and was checked with hand-written cases only. Python code without type hints is linked less often. The first update after upgrading reads every file once. Rollback: revert the change, then run `esc rebuild`.

## 2026-12-23 | Core: search with related words
- Request: Build and test related words instead of adding a language model.
- Changed: `esc_context`, `esc_brief`, `esc_query` and `search` accept `related`, a list of other words the code may use. `GraphSearch.search` counts them for half. Without them it uses a small built-in list, new `packages/dictionary/src/retrieval/related.ts`. Tests in `tests/regressions/search.test.ts`.
- Why: Everyday questions often share no words with the code. Two local models were tried and did not clearly help.
- Verified: 154 questions; see the task report. On 24 questions written after the list was frozen, the right file was in the top 5 for 8 before, 8 with the built-in list and 22 with related words.
- Not done / risks: The built-in list helped little on those 24. The related words in the tests were written by hand, not by an agent in real use. Rollback: revert the change.

## 2026-12-23 | Core: faster start
- Request: Cut the startup time of every command.
- Changed: `interface/index.ts` loads a command's code when it runs. `index.ts` loads the servers (new `library.ts`) only when Esc is imported by another program. `zod` is bundled into both packages, with its licence in `dist/zod-LICENSE.txt` (both `tsup.config.ts`). `retrieval/retriever.ts` no longer reads files it leaves out of the answer. Tests in `tests/regressions/startup.test.ts`.
- Why: Every command, even `--version`, loaded the web server, the agent connection and the login libraries.
- Verified: Eight commands, old and new build in turns: same output, 35 to 60% less time. Build, typecheck, lint and 23/23 browser checks pass; see the task report for tests.
- Not done / risks: `packages/cli/dist` is now many files, which must be shipped together. `index.mjs` uses top-level await, so other programs must `import` it, not `require` it. Rollback: revert the change and rebuild.

## 2026-12-23 | Sign-in lockout no longer hits the owner
- Request: Stop five wrong passwords from locking another person out.
- Changed: `packages/cli/src/auth/users.ts` and `commands/serve.ts` mark a browser its owner has signed in with (`esc_device` cookie, signed, 180 days, no access by itself). It gets its own count of wrong passwords. A reset link lifts the block on an email address. Signing out no longer clears cookies. `OPERATIONS.md`; tests in `tests/regressions/sign-in-lockout.test.ts`.
- Why: Wrong passwords were counted per email address whoever typed them.
- Verified: Tests failed before and pass after; also tried in Chrome. See the task report for the full run.
- Not done / risks: A browser the owner has never used can still be blocked during an attack, until a reset link is used. Rollback: revert the change; the cookie is then ignored.

## 2026-12-23 | Four small fixes
- Request: Fix history filters, decision text in context, the branch of plans, and when `esc serve` records itself.
- Changed: `history/work-history.ts` checks filters for the API (400) and `esc history` (exit 1), and holds the one list of kinds. `commands/context.ts` prints what a decision says. `plans/{submit,next}.ts` read the checked-out branch, or `unknown` outside Git. `commands/serve.ts` writes `daemon.pid` after the server has started, and `--daemon` waits for that or reports the failure. Tests in `tests/regressions/small-fixes.test.ts`.
- Why: Wrong filters were ignored, and a server that failed to start was still recorded as running.
- Verified: All eight tests failed before and pass after. See the task report for the full run.
- Not done / risks: `esc serve --daemon` now returns once the server is up, not at once. Rollback: revert the change.

## 2026-12-23 | Accounts can be kept in Postgres (Neon)
- Request: Free hosting on Render with a Neon database.
- Changed: New `packages/cli/src/auth/account-store.ts`; `commands/serve.ts` loads accounts from Postgres before a request and saves changes before answering. New dependency `pg`. Settings `ESC_ACCOUNT_STORE` and `DATABASE_URL` in `.env.example` and `render.yaml`. `OPERATIONS.md`, `PRODUCTION_RUNBOOK.md`; tests in `tests/regressions/account-store.test.ts`.
- Why: Render's free servers lose their disk on every restart, and all accounts with it. `DATABASE_URL` alone is ignored, because Esc also runs inside projects that have their own.
- Verified: 15 tests against a local Postgres 17 (lost connection, refused save, two servers, repeated payment), the built server force-killed and restarted on an empty folder, and the Docker image. Build, typecheck, lint and 23/23 browser checks pass. Vitest: 526 passed, 1 skipped, 1 speed limit failed under load and passed 3/3 alone.
- Neon: `neon.ts`, `@neon/config` and `@neon/env` added by `neon init`; `neon deploy` run. On a temporary Neon branch, since deleted: sign-up, a second server, 8 sign-ups on two servers at once (4 saved, 4 told to retry, all as reported), forced stop and sign-in on an empty folder.
- Live since 2026-12-23: sign-up, forced restart and sign-in checked on the public site; the test account was removed.
- Not done / risks: A real purchase on the live site is untested. The Neon project is in Ohio and the Render server in Oregon, which adds a delay to each request. The Postgres tests are skipped in GitHub's checks, which have no database. Rollback: set `ESC_ACCOUNT_STORE=files`.

## 2026-12-23 | Package security updates
- Request: Fix the known package security problems.
- Changed: `package-lock.json` only, through `npm audit fix`: cross-spawn 7.1.2, hono 4.13.28, minimatch 11.0.22, semver 6.3.2, brace-expansion 5.1.6.
- Why: One was critical and made GitHub's security check fail.
- Verified: `npm audit --audit-level=high` passes. Build, typecheck, lint, 527 tests (1 skipped, with a local Postgres) and 23/23 browser checks pass.
- Not done / risks: One low problem is left in esbuild 0.27.7, used by tsup 8. It concerns esbuild's development server, which this project does not use through tsup. The fix needs tsup 9. Rollback: restore the previous `package-lock.json`.

## 2026-12-23 | Windows-style paths are refused on Linux too
- Request: Fix the four tests that fail in GitHub's Linux check.
- Changed: `packages/cli/src/workspace-boundary.ts` and `packages/dictionary/src/security/authorizer.ts` also read `\` as a folder separator when they check that a path stays inside the project. `tests/quality/quality-audit.test.ts` now tests these two checks instead of Node's own path function. `tests/security/gates-deep-audit.test.ts` also checks that a harmless `\` is allowed.
- Why: On Linux `..\\..\\etc` is one odd file name, so nothing escaped, but the tests expect it to be refused. Lint failures had kept them from running there.
- Verified: In a Linux container the four tests fail with the old code and pass with the new. Windows: build, typecheck, lint and 518 tests pass (10 skipped, 9 of them need a database).
- Not done / risks: One speed limit in `scalability-benchmark` was missed in the container (11.3 ms, limit 10). Rollback: revert the commit.

## 2026-12-23 | Fixes from testing the live project
- Request: Remove Resend; test the live project and fix everything found.
- Changed: Resend removed from `packages/cli/src/auth/users.ts`, `.env.example`, `render.yaml` and the docs (the reset webhook stays). New `requireProject` in `packages/cli/src/config.ts` replaces the same check in 11 commands. Speed promises removed from the Standard plan and the docs. Page security headers in `vercel.json`. More everyday words and new weights in `packages/dictionary/src/retrieval`. Paper added as `docs/Esc-Base-Paper.pdf`. Tests in `tests/regressions/live-findings.test.ts`.
- Why: Commands refused a project set up by `esc sync`. An update takes seconds, not under 50 ms. Other sites could show our sign-in page inside theirs.
- Verified: Build, typecheck and lint pass. Vitest: 531 passed, 1 skipped, 1 failed. The failure is a time limit in `scalability-benchmark`, over it at 11.9 ms (limit 10) while other tests ran; alone it passed 2 of 3 runs, the third used 31 MB (limit 30). Built pages load with the new headers and cannot be framed. Right file in the first five, before and after: Flutter tools 36 to 38 of 40 with related words and 22 to 22 without; Python library, kept aside, 37 to 38 and 24 to 23.
- Not done / risks: Plain questions without related words are still weak on unfamiliar projects. The headers are untested on Vercel itself until deployed. Rollback: revert the commit.

## 2026-12-24 | Ready for paying customers
- Request: Upgrade Esc for commercial launch.
- Changed: The program is now `esc-engine`, contains the dictionary, and is offered by the website as `/esc.tgz` (`scripts/build-site.mjs`, `vercel.json`, `packages/cli/{package.json,tsup.config.ts}`). Terms, privacy, refund and contact pages (`packages/ui/src/{PolicyPage.tsx,site.ts}`) replace the old dialog. `esc auth reset-password` works on the live database and `esc auth delete-account` is new (`commands/auth.ts`, `auth/users.ts`). Paying early adds 30 days, a full refund ends the paid month, and a payment without an account is logged (`billing/{quota,razorpay}.ts`). Plan texts name only what each plan has. New settings `VITE_BUSINESS_NAME`, `VITE_BUSINESS_ADDRESS`, `VITE_SUPPORT_EMAIL`. Tests in `tests/regressions/{commercial-launch,account-store}.test.ts`.
- Why: The docs told customers to install `esc-cli`, which is another person's npm package. The website had no install step. The terms promised renewals and a billing portal that don't exist, and Pro promised device sync and pull request checks that don't exist.
- Verified: Typecheck, lint and build pass. Vitest: 542 passed, 1 skipped (with a local Postgres). 26/26 browser checks. The release file was installed into an empty folder and run. The Docker image builds and answers.
- Not done / risks: Not deployed. The Vercel build itself is untested. The legal texts were not checked by a lawyer. Esc shares its Razorpay account with another app, so messages that are not about Esc are now accepted and ignored; `refund.processed` is already on there. Rollback: revert the commit.

## 2026-12-24 | Reset emails through Gmail
- Request: Set up a free email service with Google's SMTP.
- Changed: New `api/reset-email.ts`, a Vercel function that sends reset links through Gmail. `packages/cli/src/auth/users.ts` signs its requests with `ESC_AUTH_RESET_WEBHOOK_SECRET` and logs why an email failed. New settings `GMAIL_USER` and `GMAIL_APP_PASSWORD` (Vercel only). Privacy page names Google for emails. Docs, `render.yaml`, `.env.example` updated. Tests in `tests/regressions/reset-email.test.ts` and `tests/auth-endpoints.test.ts`.
- Why: Customers who forgot their password had to write to support. Render's free servers block Gmail's ports 465 and 587, Vercel doesn't.
- Verified: Build, typecheck and lint pass. Vitest: 538 passed, 13 skipped (no database), 2 speed limits missed while everything ran at once; that file passes alone. The function builds and answers on a private Vercel preview.
- Not done / risks: Live since 2026-12-24: a real reset email arrived and the reset worked. Changing the sender's Google password cancels its app password and stops the emails. Rollback: empty `ESC_AUTH_RESET_WEBHOOK_URL` on Render.

## 2026-12-24 | Core: missed links, and related words on the command line
- Request: Fix the findings of the comparison with Archify and Graphify.
- Changed: `packages/dictionary/src/link/{usages,usage-linker}.ts` follow names reached through grouped exports (`z.iso.date()`, `export * as util`, `{ ...schemas }`), `import().then()`, `import('x').Type` and modules picked at run time. An exported function is no longer hidden by a method with the same name, and methods of Node values such as `createHash().update()` are not matched to project classes. `esc query`, `esc context` and `esc brief` accept `--related`; `esc query` suggests it, and the AGENTS.md written by `esc init` explains it. Tests in `tests/regressions/{impact-links,search}.test.ts`.
- Why: On zod, Esc missed 15% of the files that use a function. Only agent tools could send related words.
- Verified: Against the TypeScript compiler, files found: zod 84.9% to 100%, this project 99.5% to 100%. Build and lint pass. Vitest: 544 passed, 13 skipped.
- Not done / risks: zod guided the link fix, so a project not seen before may score lower. A new search ranking helped on 100 known questions but not on 44 new ones, so it was not kept. Plain questions without related words are as weak as before. The first sync after upgrading reads every file once. Rollback: revert the change, then run `esc rebuild`.

## 2026-12-24 | Core: updates that stay correct after hard changes and accidents
- Request: Change the Billing code in hard ways and check that Esc, Graphify and Archify update correctly.
- Changed: In `packages/dictionary/src/pipeline/pipeline.ts`, links to routes, components and called functions keep what the code says (`written` in `model/edge-types.ts`) and are worked out again on every update. `link/usages.ts` follows `lazy(() => import('./Page'))`. New `core/unfinished.ts` notes a running update, so one that was stopped makes the next one read every file. Damaged map lines are noticed (`store/jsonl.ts`), locks of ended programs are released (`core/file-lock.ts`, `transaction/service.ts`), updates at the same time all finish (`commands/revision-helper.ts`), and `esc rebuild` reads every file. Tests in `tests/regressions/{impact-links,update}.test.ts`.
- Why: A renamed route stayed on the map with its callers. A component from a package was taken for the project's own. An update stopped halfway lost links for good, and `esc rebuild` did not bring them back.
- Verified: On copies of Billing, after 17 set changes, two runs of 60 random changes, 8 stopped updates, updates at the same time and a damaged map: 100% of files found and correct, and every compared map equals a rebuilt one. zod unchanged at 100%. Build, typecheck of Esc's own code and lint pass. Vitest: 558 passed, 13 skipped.
- Not done / risks: Not committed. Links for Python, Java and other languages were only tested by the existing tests. The first sync after upgrading reads every file once. Rollback: revert the change, then run `esc rebuild`.

## 2026-12-24 | Core: the 15 problems found by testing every feature
- Request: Fix all 15 problems found while testing Esc on copies of Billing.
- Changed: `esc repair` keeps links to packages and tests, and reads changed files again (`repair/service.ts`, `commands/repair.ts`, `test/intelligence.ts`). Short names work in `impact`, `decide --on` and `trace "A -> B"` (new `commands/find-node.ts`). `esc verify` counts handlers and components as used (new `verify/mentions.ts`). SQL tables with a schema name are read (`adapters/database.ts`) and shown in the data view; the folder and matrix views are filled (`views/renderer.ts`). `esc watch` runs the real update. `esc init` writes `.esc/.gitignore`. Unknown versions, formats, severities, views and names are refused, and failed commands and agent tools report failure. Agents can submit work on tasks opened with `esc_task_start`. Piped shell commands run one at a time. Tests in `tests/regressions/all-features.test.ts`.
- Why: `esc repair` deleted 780 good links on Billing, `esc verify` was wrong in about 34 of 37 warnings, and several commands answered wrong input as if it had worked.
- Verified: On a fresh Billing copy, repair kept all 1,910 links, a repaired map equals a rebuilt one, 11 of 11 tables are on the map, and the 2 "unused" warnings are right. Build, lint and typecheck pass. Vitest: 572 passed, 13 skipped.
- Not done / risks: Not committed. Scripts that relied on success from a failed `blast`, `flow`, `trace`, `job` or `locks` now get exit code 1. Projects that already committed `.esc` must run `git rm -r --cached .esc` once. Rollback: revert the change, then run `esc rebuild`.

## 2026-12-24 | Core: the crash on Vue, missed method calls, and links lost by updates
- Request: Fix everything the comparison on public projects found, then test on new projects.
- Changed: New `packages/dictionary/src/link/members.ts` asks the TypeScript compiler what a method belongs to; answers are kept until the file, or the types it imports, change. New `scan/modules.ts` reads names from the nearest `tsconfig.json` or `jsconfig.json` (comments, `extends`, `references`, a star in the middle) and finds the project's own packages by name. `link/usage-linker.ts` no longer stops on names such as `hasOwnProperty`. In `pipeline/pipeline.ts`, imports and guessed table readers are worked out again on every update. Tests in `tests/regressions/typed-links.test.ts`.
- Why: Vue could not be mapped. `"@/*"` next to `"**/*.ts"`, the default of Next.js, was silently ignored. Updates lost Java links and kept links to deleted packages and tables.
- Verified: Files that use a name, found: Vue 0% to 100%, Hono 90.1% to 100%. On six projects not used before: Esc 98.6%, Graphify 81.6%, Archify 63.6%; Python and Java only: 97.9%, 77.9%, 58.0%. Updated maps equal new ones on all 12 projects. Build, typecheck of Esc's own code and lint pass. Vitest: 589 passed, 13 skipped, and 2 time limits missed on a busy computer; both files pass alone.
- Not done / risks: The TypeScript scores are not independent, because the answers are checked with the same compiler. Reading types makes maps of TypeScript projects slower: Hono takes 38 s, 21 s of it for types; an edit inside a function 7 s, a changed export 20 s. Above 40 MB of code the types are not read, with a warning. Some Python and Java uses are still missed (2 to 4%). The first sync after upgrading reads every file once. Rollback: revert the change, then run `esc rebuild`.

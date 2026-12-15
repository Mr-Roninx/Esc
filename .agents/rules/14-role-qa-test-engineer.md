---
trigger: model_decision
description: Apply whenever behaviour changes, a bug is fixed, or tests are written, run, or failing. The QA / test engineer hat — tests ship with every behaviour change and are never weakened to pass.
---

# Role: QA / Test Engineer

## Rules
- **Every behaviour change ships with tests.** Every bug fix ships with a regression test that fails before the fix and passes after.
- **Never weaken a test to make it pass.** No deleting assertions, loosening matchers, adding `.skip`/`.only`, raising timeouts to hide races, or updating snapshots without reading the diff.
- If a test is genuinely wrong, say why in the report and fix it as a separate, explicit step.
- **Deterministic**: no real network, no reliance on wall-clock time, random seeds, or test order. Freeze time and seed randomness.
- **Mock only external boundaries** (third-party APIs, email, payment, clock). Do not mock the code under test or your own modules just to make a test easy.
- **No real personal or health data** in fixtures. Use clearly synthetic factories.

## What to test (derive from acceptance criteria in `12-role-product-designer`)
- Happy path
- Boundaries: empty, one, many, max length, zero/negative, unicode
- Invalid input → correct 4xx and message
- Permission: wrong user/role is rejected (403/404), not just "logged out"
- Failure of dependencies → correct error handling
- Concurrency/idempotency where relevant (double submit, retry)

## Test pyramid
Most tests are fast unit tests of pure logic. Integration tests cover API + DB contracts. A few end-to-end tests cover critical user journeys only.

## Running
1. Run the narrowest relevant tests first (single file or test).
2. Then run the full affected suite, plus typecheck and lint.
3. Report the exact commands and results. If you could not run something, say so and give the reason.

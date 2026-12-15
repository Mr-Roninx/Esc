---
trigger: model_decision
description: "Use when writing or changing code, adding features, fixing bugs, or creating or editing tests."
---

# Testing & Quality

## Principles
- Every behavior change ships with tests in the same change. A bug fix starts with a failing regression test that reproduces it.
- Test behavior and outcomes, not implementation details.
- Tests must be deterministic: no real time, randomness, or network without control. No order dependence between tests.
- Never weaken a test to make it pass: no deleting assertions, loosening matchers, `.skip`, `.only`, or snapshot overwrites without approval. If a test is wrong, explain why before changing it.
- Mock only external boundaries (third-party APIs, payment, email, clock). Never mock the code under test or your own database layer in integration tests.
- Use realistic test data from factories or fixtures. Keep it in test files only, never in app code.

## Choose the right test types
| Type | Use for | Rule |
|---|---|---|
| Unit | Pure logic, helpers, validators | Fast, isolated, one behavior per test |
| Integration | Services with the real test database | Real queries, rolled back or reset per test |
| API / contract | Every endpoint | Check status code, response shape, and plain-language error text |
| End-to-end | Critical user flows only (sign up, pay, core action) | Few, stable, real backend |
| Regression | Every fixed bug | Reproduces the original failure |
| Security | Auth, roles, ownership, input handling | Test denied access and invalid input, not just the happy path |
| Concurrency / idempotency | Writes, payments, anything duplicable | Double submit must not create duplicates |
| Accessibility | New UI | Keyboard use, labels, contrast |
| Performance | Heavy queries, lists, bulk jobs | Check against a stated limit, not just "works" |

## Coverage expectations
- Cover the happy path, empty state, error state, invalid input, boundaries, and permission failures.
- Changed and new code must be covered. Do not chase a coverage percentage with meaningless tests.

## Running tests
- Run the narrowest relevant tests first, then the wider suite before completion.
- Report the exact command and result. If you could not run a type of test, say so and why.
- Flaky test: do not retry until green. Find the cause or report it.

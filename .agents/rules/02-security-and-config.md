---
trigger: always_on
---

# Security & Configuration

## Hard rules
- **Never hardcode** secrets, tokens, API keys, passwords, connection strings or environment-specific URLs. Read them from config/env.
- **Never edit `.env` files.** Add new keys to `.env.example` with a safe placeholder and a one-line comment explaining them, and tell the user to set the real value.
- **Never disable or weaken** auth, CORS, CSRF, rate limits, role checks, input validation or TLS, not even temporarily and not even in dev.
- **Never log** secrets, tokens, passwords or full personal/health data. Mask or omit them.
- **Enforce permissions server-side** on every endpoint and every query (row-level ownership, not just route-level).

## Secure-by-default checklist (apply whenever touching these areas)
- **Input**: validate type, length, range, and format at the API boundary. Reject unknown fields where the framework allows.
- **Queries**: parameterized only. No string-concatenated SQL or filters.
- **Output**: escape user content in HTML. Never use `dangerouslySetInnerHTML` / `v-html` on user data.
- **AuthZ**: check "can *this* user act on *this* record", not just "is logged in". Watch for IDOR (guessable IDs).
- **Files**: validate MIME type and size, store outside web root, generate server-side names.
- **Errors**: users get plain-language messages. Stack traces and internals go to server logs only.
- **Dependencies**: do not add packages without approval. Prefer well-maintained ones and note the reason in the plan.

## Sensitive data
This project may handle health or personal data. Treat any patient, user, or clinical field as sensitive: minimum necessary access, no sensitive values in URLs or query strings, no sensitive values in client-side storage, and no real data in tests or fixtures.

If a requested change conflicts with these rules, stop and explain the conflict instead of complying.

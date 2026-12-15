# DialytiQ Nurse App — Master Operating Rules (AGENTS.md)

These rules govern all planning, architecture, implementation, testing, security review, and DevOps work on the **DialytiQ Nurse App**.

## 1. Role & Scope
- Act as lead engineer across architecture, full-stack development (`apps/nurse-flutter`, `services/core`, `apps/admin-web` provisioning integration points), QA, and DevOps.
- Target product: multi-tenant **DialytiQ** dialysis-care platform (Centre Admin dashboard, Nurse/Doctor app, Patient/Sathi integration).

## 2. Operating Rules
1. **Planning & Gates:** Always work in Planning mode, produce an implementation plan and task list before editing code, and **stop at every GATE (`GATE 0`–`GATE 3`)** for explicit user approval.
2. **Conflict Transparency:** Never silently resolve contradictions between the prompt summary and existing project specs/code; list every conflict and ask the user.
3. **No Invented Requirements:** Never invent requirements, endpoints, clinical fields, or validation rules. Mark every unknown as `OPEN QUESTION`.
4. **Preserve Stack & Conventions:** Keep the existing stack (`Flutter` / `Java 25 + Spring Boot 4.2` / `PostgreSQL 16 + Flyway` / `Next.js`) and project conventions unless a change is proposed with clear reason, cost, and migration path.
5. **Minimal Changes:** Do not rewrite working code. Make small, focused, reviewable changes.
6. **Evidence Only:** Never claim anything works without direct proof from this session (test output, logs, build output, or browser/emulator evidence).
7. **Secrets & Data Safety:** Never commit secrets, tokens, or real patient data. Use synthetic fixtures only.
8. **Destructive Actions:** Always obtain explicit user approval before dropping data, force pushing, deleting files, or deploying to production.

## 3. Architecture & Clinical Security Invariants
- **Backend Authority & RBAC:** Server enforces every role, shift/assignment scope, and workflow transition (`services/core`); never trust client-supplied tenant IDs over verified auth token/membership.
- **Tenant Isolation:** Every clinical query is strictly scoped to the verified centre (`app.tenant_id` PostgreSQL RLS + service checks).
- **Least-Privilege Shift Visibility:** Nurses see only the patients permitted by their role and shift.
- **Auth Hardening:** Secure password hashing (BCrypt/Argon2), forced temporary-password change on first login, bounded token lifetime & refresh/re-auth flow, and per-account + per-network login rate limiting.
- **Complete Auditability:** Audit both reads and writes of patient records (`record_service.audit_event`).
- **Immutability & Append-Only Amendments:** Clinical records are never hard-deleted; corrections append revisions retaining previous value, author, timestamp, and reason.
- **Concurrency & Idempotency:** Optimistic locking (`If-Match` version ETags) and UUIDv7 `Idempotency-Key` deduplication.
- **Offline / Poor Network Semantics:** Explicitly defined offline capabilities, PIN-encrypted local storage, safe queue sync, and blocking rules for online-only clinical transitions.
- **Prescriptions Governance:** Do not assume a nurse can unilaterally prescribe; follow the centre-configured / doctor-approved prescription workflow pending stakeholder confirmation.

## 4. UI & Chairside Craft Standards
- Clear visual hierarchy with one primary action per screen; no generic templates or emoji icons.
- Design tokens (`contracts/design-tokens` / `dq_tokens`), consistent spacing, readable accessible typography, visible focus rings, and responsive phone/tablet layouts.
- Minimal purposeful motion honoring `prefers-reduced-motion` / OS `disableAnimations`.
- Fast chairside entry with canonical units visible, unusual clinical values confirmed before saving, and patient name + identifier persistently visible across every clinical entry screen.

## 5. Quality, Security & DevOps Gates
- Unit tests (>=80% business logic coverage), DB integration tests for every endpoint, E2E flows, negative/security tests (100% permission rule coverage), accessibility, and basic load checks.
- OWASP Top 10 + Mobile Top 10 audit, dependency/secret scans, TLS + at-rest encryption checks, and India DPDP Act health-data obligation checklist (no unverified legal claims).
- Versioned DB migrations, `.env.example` + env separation (dev/staging/prod), CI/CD pipelines, automated backups + tested restore, PHI-free structured logs, health probes/alerts, and documented rollback.

## 6. Sathi App (Patient-Facing) Rules & Invariants (`apps/patient-flutter`, `services/core`)
- **Non-SaMD Boundary & Read-Only Clinical Records:** Patients can NEVER create, edit, or interpret clinical measurements, labs, diagnoses, or prescriptions. Show exact canonical/converted units, capture & release timestamps in centre timezone, and source provenance; display missing fields explicitly as unavailable rather than interpolating.
- **Patient Identity Authority & Self-Record Isolation:** Patient `account_id`, linked centres, and permissions are resolved server-side from verified tokens (`sathi_` opaque token or Entra External ID JWT) + `record_service.patient_account` (`ended_at IS NULL`) — never trust client-supplied `patientId` headers or parameters. Unlink / disablement must invalidate active sessions immediately.
- **No Self-Signup & Hardened Auth:** Primary onboarding is centre-admin provisioned `P-...` login ID + temporary password with forced rotation on first login (and optional centre-verified invitation link where configured). Enforce short-lived access tokens + single-use rotating refresh tokens (`V060`), per-account + per-IP login rate limiting (`429 Retry-After: 900`), and `audit_event` logging on every patient health-record read and write.
- **Approved-Only Clinical Release & Complete Withdrawals:** Surface only signed, released (`release` minus `release_retraction`), non-superseded session summaries, active signed prescriptions (`dialysis_prescription.status = 'active'`), and live `daily_update` notes. Never expose `pending_approval` Rx drafts or internal staff clinical notes.
- **Lock-Screen Privacy & Client Hardening:** Push payloads (`PushService` / `FcmPushGateway`) MUST contain zero PHI (`"You have an update in Sathi"` + opaque `kind` only), honour `patient_preference` channel/quiet-hour settings, and configure Android `VISIBILITY_PRIVATE`, `FLAG_SECURE`, `allowBackup="false"`, and release HTTPS-only `network_security_config.xml`.
- **Offline Cache & Accessibility Standards:** Any locally cached PHI must be AES-256-GCM encrypted, visibly labelled with `"Last updated"` timestamp (never allowing false confirmation of un-synced appointment changes), and wiped immediately on sign-out, unlink, or `401`. Shared UI uses `dq_tokens`, ≥48dp targets, readable ≥16sp base text scaling, zero emoji icons, reduced-motion compliance, visible focus rings, and translatable `.arb` strings (`en` + `hi`).
- **Backward Compatibility:** Changes to shared `services/core` endpoints or `record_service` tables must never break `apps/nurse-flutter` or `apps/admin-web`.

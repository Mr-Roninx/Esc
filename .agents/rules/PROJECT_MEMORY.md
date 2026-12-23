# Project Memory

## Architecture

- `services/core` runs Java 25, Spring Boot 4.2 and PostgreSQL 16 with Flyway. It owns the record API under `/api/v1/records`.
- `apps/nurse-web` is the Next.js staff app. `apps/patient-flutter` is the Sathi patient app. `apps/nurse-android` contains the Android OCR library.
- `services/edgevision-hub` handles OCR. `services/ai-risk` is a separate Python service. `services/platform-probe` is the Java 21 deployment probe.

## Conventions

- Use `contracts/openapi/record-service.v1.json` for the record API and the shared record contract for validation limits. The core service is authoritative in server mode.
- The nurse app keeps an encrypted offline read copy and a separate write outbox. See `docs/offline-start.md` for the access window, cache scope and sync behaviour.
- Use `docs/server-record-dev.md` for local setup. The dependencies and checks for each stack are in `README.md`, `services/core/README.md` and `.github/workflows/foundation.yml`.

## Design

- Esc landing page: black and lime, Instrument Sans, very short text. Live nav and hero use the ripple field. Tokens are in `packages/ui/src/landing/landing.css` under `.esc-ui`.
- References: Modal, Trigger.dev, Linear and Warp home pages. Redesigns get three options on a `/dev/` page before going live.

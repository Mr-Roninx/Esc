# Operating Esc

Esc currently supports a local-first, single-workspace deployment. This hardening
pass adds federated JWT authentication and workspace boundaries. It does not
establish shared-process multi-tenancy, high availability, or compliance certification.

## Release gate

Use Node.js 24 for the CI baseline. From a clean checkout, run:

```sh
npm ci
npm run typecheck
npm run lint
npm run build
npm test
npm audit --audit-level=high
npm pack --dry-run --workspace=@esc/dictionary --workspace=esc-cli
```

The GitHub workflow runs build, types, lint, tests, and package checks on Windows
and Linux, with a separate dependency audit. Configure repository branch
protection to require those checks after uploading this workspace to GitHub.
Workflow configuration alone does not enable branch protection or prove a
successful CI run. Dependency update PRs are scheduled weekly.

## Authentication and network boundary

Keep the default loopback binding. Provision an administrator through
`esc key generate --name "Workspace administrator" --role admin` before enabling
remote access. Keep this credential separate from agent credentials.
Remote HTTP clients must send `Authorization: Bearer <key>` and use a TLS reverse
proxy with network access restrictions. Do not expose the daemon directly to the
public Internet.

Strict mode, a static token, remote binding, or an existing credential store
requires authentication for all protected API routes, including key management
and billing status. Health, plan descriptions, and provider webhooks remain
public. Provider webhook signature verification remains a separate responsibility
of the billing implementation and needs an end-to-end review before live payment
deployment. API consumers that previously read graph data without credentials
after provisioning keys must now supply a bearer token.

A damaged or removed credential store does not disable authentication in a running
provisioned daemon. If `.esc/keys.json` is damaged, nothing is written to it, and requests
that need it return HTTP 503. Restore it from a trusted backup. To start again without the
old keys and plans, move it out of `.esc` and create a new key through the local CLI. Keep
backups of credentials access-restricted.

Browser origins are limited to HTTP(S) loopback origins. Non-local browser origins
are rejected, and loopback-bound instances reject non-loopback Host headers.
Remote browser dashboards with custom domains require an explicit origin policy
extension; they are not supported by this configuration.

Accounts created through web sign-up get a key that reaches only their own plan and usage
(`/api/account/*`). It cannot read the served workspace, use MCP or receive live updates;
create a key with `esc api generate` for that. Set `ESC_ALLOW_SIGNUP=false` to close sign-up.
If `.esc/users.json` is damaged, sign-in and sign-up return HTTP 503 until it is restored
from a backup; it is never replaced with an empty store.

## Accounts in Postgres

On a host whose disk does not last, set `ESC_ACCOUNT_STORE=postgres` and `DATABASE_URL`. Esc then
keeps accounts, sign-ins, reset links, keys, plans, processed payments and usage history in two
tables it creates itself, `esc_accounts` and `esc_billing_history`. The code map is not included.

- `DATABASE_URL` alone does nothing, because the project Esc runs in may have its own.
- The server does not start if the database can't be reached. If it goes away later, requests that
  need accounts return HTTP 503 and `/api/health` keeps working. The log says `[esc accounts]`.
- A change is confirmed only once it is saved. If two servers change accounts at the same moment,
  one caller gets HTTP 503 and can try again.
- An empty database takes over the accounts in `.esc`. Otherwise the database replaces them, so
  copy `.esc` first when moving a server that already has accounts.
- `esc auth` and `esc key` change the files in `.esc`. Run them where the server runs.
- Test it with `ESC_TEST_DATABASE_URL` set to a local Postgres; those tests are skipped without it.

## Workspace roles and upgrade

| Role | REST reads | Job writes | HTTP MCP | Keys and private billing routes |
| --- | --- | --- | --- | --- |
| reader | Yes | No | Reviewed read tools | No |
| operator | Yes | With `--allow-write` | Yes | No |
| admin | Yes | With `--allow-write` | Yes | Yes |

New credentials default to `operator`. Existing credentials with no role also
resolve to `operator`; they are never automatically elevated to admin. Provision
an admin locally before upgrading clients that manage keys or billing. Existing
agent keys continue to support normal agent operations. For read access, issue
`esc key generate --name "Audit reader" --role reader`. The HTTP key-generation
endpoint accepts `role` but requires an existing administrator. Static server
tokens act as administrators. Role and revocation changes are read on each request.

Administrative key creation/revocation still requires `--allow-write`. Billing
management retains its existing independent behavior and requires an administrator;
it is not controlled by the graph write switch. Administrative routes do not consume
operation quota and remain accessible when an administrator's quota is exhausted.
Public health, plan descriptions, and provider webhooks retain their existing
authentication policy. Audit records include the authenticated role for API calls.

Reader keys can use `esc_lookup`, `esc_flow`, `esc_trace`, and `esc_trace_3d` over
HTTP MCP. Every registered tool passes through a central guard. Other tools require
operator/admin authority and enabled writes; unclassified future tools are denied
in read-only mode. This deliberately restricts some previously available tools
until their side effects are reviewed. Operators remain trusted coding agents within one workspace.
These roles are an HTTP boundary, not filesystem isolation: the local CLI and
stdio MCP run with the local user's filesystem authority. Unprovisioned loopback
mode retains local agent operations but cannot create administrative keys over HTTP.

## Traffic and diagnostics

The default sliding-window rate limit is 120 requests per IP per minute, including
preflight requests. Client tracking is capped at 20,000 IPs; new clients are denied
at capacity until inactive entries expire. Forwarded IP headers are not trusted by
default, so clients behind one proxy share its quota. Set `ESC_TRUST_PROXY` to the
number of reverse proxies in front of Esc to limit each visitor separately (the bundled
Caddy setup uses 1). The address is counted from the right of `X-Forwarded-For`. Too high
a value lets callers fake their address, so also block direct access that skips a proxy.
HTTP 429 responses include a 60-second
Retry-After value. Header, request, and keep-alive timeouts are 15, 30, and 5 seconds.
These controls supplement deployment-level connection and traffic limits.

Five wrong passwords for an email address block sign-in for 15 minutes on browsers that have
not signed in to that account before. A browser that has signed in keeps its own count, so other
people cannot lock its owner out. It is recognised by the `esc_device` cookie, which gives no
access and ends when the password changes. On a new browser, a password reset link lifts the
block. The website must reach the API on its own address (as `vercel.json` does), or browsers
do not send the cookie.

Each response includes a generated X-Request-ID. Completed API requests produce
one JSON record in `.esc/audit.log`, including the same ID, status, path, caller IP,
and duration. Tokens and query strings are omitted. Unexpected errors return a
generic HTTP 500 message, and the server's error output records the request ID, route and
cause. Live connections (`/ws` and `/api/events`) are limited to 50 per address and 500 in
total; clients that stop answering are dropped. Audit writes are best-effort; this file is not a durable,
tamper-resistant compliance sink. Operators must configure retention, monitor disk
space, and restrict access. Health is a liveness endpoint, not a dependency-aware
readiness guarantee.

## Backup and restore

Stop the watcher and daemon before taking a consistent filesystem backup of
`.esc/` and its corresponding source revision. Preserve the ledger, configuration,
credentials, and database together. Store backups encrypted outside the workspace.
Test restores into a separate directory, run `esc doctor`, and reconcile source
fingerprints before resuming service. Derived graph data can be rebuilt, but this
does not replace ledger or credential backups.

Esc keeps the newest 20 full map copies in `.esc/revisions` and deletes older ones after
each update. History and `esc diff` do not depend on the deleted copies.

## Remaining enterprise work

Before shared enterprise hosting, define and implement OS/container tenant isolation,
billing ownership checks, verified webhook delivery, centralized audit retention,
readiness monitoring, recovery objectives, load targets, and restore drills.
Expand the audited MCP read-tool allowlist and validate
UI/API authentication integration and deployment-specific browser origins.
No availability, scale, security certification, or recovery guarantee is implied
by the local test suite.

## Generic OIDC / OAuth JWT authentication

Esc acts as an API resource server. Clients obtain an API access token from their
identity provider and send it as a bearer token. Esc does not implement a browser
login redirect, store refresh tokens, or configure the provider on your behalf.
The implementation uses [jose JWT verification](https://github.com/panva/jose/blob/main/docs/jwt/verify/functions/jwtVerify.md)
and a cached remote JWKS resolver.

Add an `oidc` object to `.esc/config.json` (replace the example values with your
provider's actual issuer, API audience, JWKS URL, tenant claim, and subject IDs):

```json
{
  "oidc": {
    "issuer": "https://identity.example.com",
    "audience": "esc-api",
    "jwksUri": "https://identity.example.com/.well-known/jwks.json",
    "tenantId": "talent-twin",
    "tenantClaim": "tenant_id",
    "subjects": {
      "provider-subject-id": "reader"
    }
  }
}
```

Issuer and JWKS URLs must use HTTPS. Only RS256/ES256 signatures are accepted.
Issuer, API audience, expiry, issued-at, subject, and the tenant claim are checked.
Tokens older than one hour are rejected with five seconds of clock tolerance.
Subjects must be explicitly assigned in server configuration; token role claims
cannot elevate privileges. Restart after configuration changes. Provider access-token
expiry controls SSO revocation latency; this is not token introspection or instant
IdP-session revocation. Local API keys remain available for automation and recovery.
OIDC identities currently bypass per-key billing quotas and need external usage
controls before a metered deployment. Invalid configuration JSON fails closed.

## Tenant deployment boundary

Run one daemon per workspace/tenant, with distinct credentials, configuration,
storage, process identity, and OS/container filesystem permissions. A request cannot
select another root. JWT tenant claims must match the configured tenant, and API
keys are loaded only from that workspace. Database, ledger, and rules paths are
checked against the real workspace root, including existing symlink ancestors.
Filesystem owners remain trusted; this is not a defense against a hostile process
that can rewrite the workspace while Esc is running. Shared-process tenant routing
and per-user document ownership are not implemented.

## Talent Twin integration validation

From Esc on Windows, after `npm run build`:

```powershell
$env:ESC_TALENTTWIN_ROOT = 'D:\Work Space\Project\TalentTwin'
npx.cmd vitest run tests/talenttwin-integration.test.ts
```

This opt-in test copies source files from web/src, backend/app, mobile/lib, and
mobile/src into an isolated snapshot under Esc's fixtures directory. It excludes
symlinks, dependencies, credentials directories, and non-source files. It indexes
the snapshot and exercises real HTTP/MCP requests against its database, including
role denials and cross-workspace credential rejection. It compares original source
hashes afterwards and writes `artifacts/talenttwin-integration.json`. It does not
run Talent Twin's application tests or modify Talent Twin's live `.esc` directory.
Live identity-provider validation still requires the real issuer/audience settings.

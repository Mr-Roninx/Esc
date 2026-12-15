# Threat Model (STRIDE)

## M0 - Foundation

### Spoofing
- **Multiple CLI profiles impersonation**: CLI flags `--token` could be used to impersonate another user. Mitigation: per-client tokens with expiry and revocation; hashed token storage; constant-time token comparison.
- **MCP config injection**: User-provided MCP config paths could contain malicious commands. Mitigation: `esc key generate` creates scoped least-privilege credentials (`reader`/`operator`/`admin`), and MCP configs in `.cursor/mcp.json` and `.vscode/mcp.json` use workspace-contained validation with zod on every boundary.

### Tampering
- **Ledger tampering**: The append-only `.esc/ledger/*.jsonl` could be modified. Mitigation: canonical SHA-256 revision manifests, `esc rebuild` recreates derived data cleanly from code and verified ledger entries, and every write is validated with zod.
- **Database tampering**: SQLite database could be modified outside of Esc. Mitigation: WAL mode; forward migrations with checksums; `esc doctor` verifies DB integrity; backup before migrate.
- **Ignore/config file tampering**: .escignore/.gitignore could redirect file scanning. Mitigation: resolved and confined to project root; refuse symlink escapes; input validation with zod.

### Repudiation
- **Claim repudiation**: Work records without evidence could be repudiated. Mitigation: every record carries source, confidence, evidence (file:line or commit) and source_hash; monthly JSONL files with id, ts, branch, commit.
- **Command repudiation**: CLI commands executed without audit trail. Mitigation: audit log of every remote call; startup privacy notice; non-interactive mode (--yes) requires explicit confirmation.

### Information Disclosure
- **Secret leakage in logs**: SQL values, env var values, tokens in process memory. Mitigation: redaction with test corpus (API keys, JWTs, private keys, connection strings, .env values); redaction applied before LLM calls and on every remote response; pino-style JSON logging with --log-level; human format by default; no secrets in logs.
- **Database exposure**: SQLite file could be read directly. Mitigation: database is gitignored; `esc doctor` exposes DB integrity status; no sensitive data stored in DB (only names/hashes).
- **MCP response exposure**: Remote MCP responses could contain repo-private data. Mitigation: privacy by default - env var NAMES only, never values; redaction on all remote responses; per-client tokens with expiry and revocation; rate limiting on HTTP.
- **Tunnel exposure**: SSH tunnels could expose local ports. Mitigation: bind to 127.0.0.1 unless --tunnel; --allow-write flag required for writes; per-path allowlist.

### Denial of Service
- **File scanning DoS**: Recursively scanning large repositories. Mitigation: bounded-concurrency queue; 300 ms debounce on watch; change set (added, modified, deleted, unchanged); incremental sync.
- **LLM provider DoS**: Excessive LLM calls. Mitigation: per-run token and cost cap; cheap default model; retries with timeouts; only changed files are sent to LLM.
- **HTTP provider DoS**: Unbounded HTTP requests. Mitigation: rate limiting on HTTP; bind to 127.0.0.1; per-client tokens with expiry.

### Elevation of Privilege
- **Admin API bypass**: Remote API calls without proper auth. Mitigation: mandatory bearer token (OAuth 2.1 as later enhancement); per-client tokens with expiry and revocation; path allowlist; read-only unless --allow-write.
- **Database schema escalation**: Migrations could add privileged columns. Mitigation: numbered forward migrations with checksums; backup before migrate; never destructive; `esc rebuild` recreates derived data.

## Ongoing Milestones

Each milestone updates the threat model with new threat vectors discovered during implementation.

### Mitigation Summary

| Threat | Mitigation |
|--------|-----------|
| Spoofing | Hashed token storage, constant-time comparison, per-client tokens with expiry |
| Tampering | Union merge driver, WAL mode, forward migrations with checksums, input validation |
| Repudiation | Source/confidence/evidence/hash on every record, audit log, JSONL append-only |
| Information Disclosure | Redaction test corpus, env var NAMES only, redaction before LLM calls, privacy by default |
| DoS | Bounded concurrency, token/cost caps, rate limiting, debounce/windowing |
| Elevation of Privilege | Mandatory bearer tokens, per-client tokens, path allowlists, --allow-write flag |
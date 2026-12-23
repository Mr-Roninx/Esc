import * as child_process from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as http from 'http';
import * as net from 'net';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { loadConfig } from '../config';
import { Agent, DB, JobManager, Ledger, readHistoryFilter, WorkHistoryService } from '@esc/dictionary';
import { computeBlastRadius } from './blast';
import {
  findKeyByToken,
  generateKey,
  loadKeys,
  revokeKey,
  keyRole,
  isKeyRole,
  isCustomerKey,
  KeyStoreError,
  type KeyRole,
} from './key';
import { authorizeRoute } from '../authorization';
import { LiveClients, createFrameReader, encodeFrame, pingFrame, type LiveClient } from '../live-clients';
import { readProjectStatus } from '../project-status';
import { createIdentityVerifier } from '../identity';
import { workspacePath } from '../workspace-boundary';
import { z } from 'zod';
import { handleHttpRequest } from '../mcp';
import { BILLING_PLANS, SubscriptionTier } from '../billing/types';
import { getBillingProvider, getConfiguredGateways } from '../billing/provider';
import { getOrInitBilling, checkQuota, consumeQuota, readBillingAudit, recordReportedUsage } from '../billing/quota';
import { accountServer } from '../account/client';
import { usageCost } from '../interface/gates';
import {
  AuthError,
  authenticateUserSession,
  changeUserPassword,
  DEVICE_TTL_SECONDS,
  getResetDeliveryMode,
  issueAccountCliToken,
  loginUser,
  requestPasswordReset,
  resetPasswordWithToken,
  revokeUserSession,
  signupUser,
} from '../auth/users';
import { openAccountStore } from '../auth/account-store';

export interface ServeOptions {
  port?: number;
  host?: string;
  tunnel?: boolean;
  allowWrite?: boolean;
  token?: string;
  projectRoot?: string;
  rateLimitPerMinute?: number;
  daemon?: boolean;
  stop?: boolean;
}

export interface ServeHandle {
  server: http.Server;
  port: number;
  host: string;
  allowWrite: boolean;
  close: () => Promise<void>;
}

interface AuditEntry {
  requestId: string;
  ts: string;
  ip: string;
  method: string;
  path: string;
  status: number;
  keyId?: string;
  role?: KeyRole;
  durationMs: number;
}

class HttpError extends Error {
  constructor(
    public statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

const WRITE_PATHS = new Set([
  '/api/jobs/claim',
  '/api/jobs/complete',
  '/api/keys/generate',
  '/api/keys/revoke',
]);

const BODY_LIMIT_BYTES = 1024 * 1024;
const rawBodies = new WeakMap<http.IncomingMessage, string>();

export class RateLimiter {
  private hits = new Map<string, number[]>();
  private nextSweep = 0;

  constructor(
    private limit: number = 120,
    private windowMs: number = 60_000,
    private maxClients: number = 20_000,
  ) {
    for (const value of [limit, windowMs, maxClients]) {
      if (!Number.isSafeInteger(value) || value <= 0) {
        throw new RangeError(
          'Rate limiter settings must be positive safe integers',
        );
      }
    }
  }

  allow(key: string): boolean {
    const now = Date.now();
    if (now >= this.nextSweep) {
      for (const [client, timestamps] of this.hits) {
        if (now - timestamps[timestamps.length - 1] >= this.windowMs)
          this.hits.delete(client);
      }
      this.nextSweep = now + this.windowMs;
    }
    // Fail closed at capacity: evicting active clients would reset their quotas.
    if (!this.hits.has(key) && this.hits.size >= this.maxClients) return false;
    const recent = (this.hits.get(key) ?? []).filter(
      (ts) => now - ts < this.windowMs,
    );
    if (recent.length >= this.limit) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    return true;
  }
}

/** Number of trusted reverse proxies in front of the server (ESC_TRUST_PROXY). Default 0: trust none. */
export function resolveTrustedProxyCount(
  raw: string | undefined = process.env.ESC_TRUST_PROXY,
): number {
  const value = raw?.trim();
  if (!value) return 0;
  if (!/^\d+$/.test(value) || Number(value) > 10) {
    throw new Error(
      'ESC_TRUST_PROXY must be the number of reverse proxies in front of Esc (0 to 10)',
    );
  }
  return Number(value);
}

/**
 * Caller address for rate limits and lockouts. Each trusted proxy appends the address it saw to
 * X-Forwarded-For, so entries are counted from the right; anything further left can be forged.
 */
export function resolveClientIp(
  remoteAddress: string | undefined,
  forwardedFor: string | string[] | undefined,
  trustedProxies: number,
): string {
  const direct = remoteAddress || 'unknown';
  if (trustedProxies === 0 || !forwardedFor) return direct;
  const hops = String(forwardedFor)
    .split(',')
    .map((part) => part.trim());
  const candidate = hops[hops.length - trustedProxies];
  return candidate && net.isIP(candidate) ? candidate : direct;
}

export function isLocalBinding(host: string): boolean {
  return (
    host === '127.0.0.1' ||
    host === 'localhost' ||
    host === '::1' ||
    host === '[::1]'
  );
}

export function isLocalOrigin(origin: string | undefined): boolean {
  if (!origin) return false;
  try {
    const parsed = new URL(origin);
    if (parsed.username || parsed.password) return false;
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      (parsed.hostname === 'localhost' ||
        parsed.hostname === '127.0.0.1' ||
        parsed.hostname === '::1' ||
        parsed.hostname === '[::1]')
    );
  } catch {
    return false;
  }
}

function normalizeAllowedOrigins(allowed?: string | readonly string[]): string[] {
  if (!allowed) return [];
  return typeof allowed === 'string' ? [allowed] : [...allowed];
}

function isOriginInAllowlist(
  origin: string,
  allowed?: string | readonly string[],
): boolean {
  const target = origin.toLowerCase();
  return normalizeAllowedOrigins(allowed).some(
    (candidate) => candidate.toLowerCase() === target,
  );
}

function parseOriginList(raw?: string): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const origins: string[] = [];
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.username || parsed.password) continue;
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
      const key = parsed.origin.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      origins.push(parsed.origin);
    } catch {
      // Ignore malformed origin entries rather than failing requests.
    }
  }
  return origins;
}

/**
 * Parse comma-separated origins from ESC_PUBLIC_ORIGIN and ESC_ALLOWED_ORIGINS.
 * The first valid origin becomes primaryOrigin for password-reset links.
 */
export function resolveConfiguredOrigins(
  rawPublicOrigin: string | undefined = process.env.ESC_PUBLIC_ORIGIN,
  rawAllowedOrigins: string | undefined = process.env.ESC_ALLOWED_ORIGINS,
): { primaryOrigin?: string; allowedOrigins: string[] } {
  const allowedOrigins: string[] = [];
  const seen = new Set<string>();
  for (const origin of [
    ...parseOriginList(rawPublicOrigin),
    ...parseOriginList(rawAllowedOrigins),
  ]) {
    const key = origin.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      allowedOrigins.push(origin);
    }
  }
  return {
    primaryOrigin: allowedOrigins[0],
    allowedOrigins,
  };
}

function validateRedirectUrl(
  rawUrl: unknown,
  allowedOrigins?: string | readonly string[],
): string | undefined {
  if (rawUrl === undefined || rawUrl === null || rawUrl === '') return undefined;
  if (typeof rawUrl !== 'string') {
    throw new HttpError(400, 'Redirect URL must be a string');
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new HttpError(400, 'Invalid redirect URL');
  }
  if (parsed.username || parsed.password) {
    throw new HttpError(400, 'Redirect URL must not contain credentials');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new HttpError(400, 'Redirect URL must use http or https');
  }
  if (!isLocalOrigin(parsed.origin) && !isOriginInAllowlist(parsed.origin, allowedOrigins)) {
    throw new HttpError(400, 'Redirect URL origin is not allowed');
  }
  return parsed.toString();
}

function isAllowedOrigin(
  origin: string | undefined,
  hostHeader: string | undefined,
  localBinding: boolean,
  allowedOrigins?: string | readonly string[],
): boolean {
  if (!origin) return true;
  if (isLocalOrigin(origin)) return true;
  if (isOriginInAllowlist(origin, allowedOrigins)) return true;
  if (localBinding || !hostHeader) return false;
  try {
    const parsed = new URL(origin);
    if (parsed.username || parsed.password) return false;
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      parsed.host.toLowerCase() === hostHeader.toLowerCase()
    );
  } catch {
    return false;
  }
}

function applyCors(
  res: http.ServerResponse,
  origin: string | undefined,
  hostHeader: string | undefined,
  localBinding: boolean,
  allowedOrigins?: string | readonly string[],
): void {
  if (!origin) return;
  res.setHeader('Vary', 'Origin');
  if (!isAllowedOrigin(origin, hostHeader, localBinding, allowedOrigins)) return;
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Max-Age', '600');
}

/** Set for a request that may have changed accounts: saves them before its answer is sent. */
const saveBeforeAnswer = new WeakMap<http.ServerResponse, () => Promise<void>>();

function sendJson(
  res: http.ServerResponse,
  statusCode: number,
  data: unknown,
): void {
  if (res.headersSent) return;
  const save = saveBeforeAnswer.get(res);
  if (save) {
    saveBeforeAnswer.delete(res);
    save().then(
      () => sendJson(res, statusCode, data),
      (error: unknown) => {
        res.removeHeader('Set-Cookie');
        if (!(error instanceof AuthError)) {
          logServerError('Saving accounts', String(res.getHeader('X-Request-ID') ?? 'unknown'), error);
          sendJson(res, 500, { error: 'Internal server error' });
          return;
        }
        if (error.retryAfterSeconds) res.setHeader('Retry-After', String(error.retryAfterSeconds));
        sendJson(res, error.statusCode, { error: error.message });
      },
    );
    return;
  }
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function readRawBody(
  req: http.IncomingMessage,
  limit: number = BODY_LIMIT_BYTES,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length'] ?? 0);
    if (declared > limit) {
      reject(new HttpError(413, 'Payload too large'));
      req.resume();
      return;
    }

    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;

    req.on('data', (chunk: Buffer) => {
      if (settled) return;
      size += chunk.length;
      if (size > limit) {
        settled = true;
        chunks.length = 0;
        reject(new HttpError(413, 'Payload too large'));
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString('utf-8');
      rawBodies.set(req, raw);
      resolve(raw);
    });

    req.on('error', (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
    req.on('aborted', () => {
      if (settled) return;
      settled = true;
      chunks.length = 0;
      reject(new HttpError(400, 'Request aborted'));
    });
  });
}

async function readJsonBody(
  req: http.IncomingMessage,
  limit: number = BODY_LIMIT_BYTES,
): Promise<any> {
  const raw = await readRawBody(req, limit);
  try {
    const body: unknown = raw ? JSON.parse(raw) : {};
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      throw new HttpError(400, 'JSON body must be an object');
    }
    return body;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, 'Invalid JSON body');
  }
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function extractBearer(req: http.IncomingMessage): string | undefined {
  const header = req.headers.authorization;
  if (!header) return undefined;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1]?.trim();
}

const DEVICE_COOKIE = 'esc_device';

/** The mark of a browser its owner has signed in with, see `issueDeviceToken`. */
function readDeviceCookie(req: http.IncomingMessage): string | undefined {
  const cookies = (req.headers.cookie ?? '').split(';').map((part) => part.trim());
  return cookies.find((part) => part.startsWith(`${DEVICE_COOKIE}=`))?.slice(DEVICE_COOKIE.length + 1);
}

function setDeviceCookie(res: http.ServerResponse, token: string, publicOrigin?: string): void {
  const secure = publicOrigin?.startsWith('https:') ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${DEVICE_COOKIE}=${token}; Path=/api/auth; Max-Age=${DEVICE_TTL_SECONDS}; HttpOnly; SameSite=Strict${secure}`,
  );
}

/** What a connected computer may report: how often each command ran, under a one-time id. */
const UsageReportSchema = z.strictObject({
  id: z.uuid(),
  commands: z
    .record(z.string().regex(/^[a-z][a-z-]{0,40}$/), z.number().int().min(1).max(1_000_000))
    .refine((commands) => Object.keys(commands).length <= 100),
});

export function authenticate(
  req: http.IncomingMessage,
  staticToken: string | undefined,
  projectRoot: string,
  fallbackToken?: string,
): { ok: boolean; keyId?: string; role?: KeyRole; customer?: boolean; message?: string } {
  const token = extractBearer(req) || fallbackToken;

  if (token && staticToken && timingSafeStringEqual(token, staticToken)) {
    return { ok: true, keyId: 'static', role: 'admin' };
  }

  if (!token) {
    return { ok: false, message: 'Missing bearer token' };
  }

  const key = findKeyByToken(token, projectRoot);
  if (!key) {
    return { ok: false, message: 'Invalid or expired Esc MCP key' };
  }

  return { ok: true, keyId: key.id, role: keyRole(key), customer: isCustomerKey(key) };
}

export function requiresAuth(
  pathname: string,
  _method: string,
  context: {
    token?: string;
    localBinding: boolean;
    keysCount: number;
    requireApiKey?: boolean;
  },
): boolean {
  // Static Web UI assets and SPA routes never require auth
  if (!pathname.startsWith('/api/') && !pathname.startsWith('/mcp') && pathname !== '/ws')
    return false;
  if (
    pathname === '/api/health' ||
    pathname === '/api/billing/plans' ||
    pathname === '/api/billing/webhook' ||
    pathname === '/api/auth/signup' ||
    pathname === '/api/auth/login' ||
    pathname === '/api/auth/logout' ||
    pathname === '/api/auth/forgot-password' ||
    pathname === '/api/auth/reset-password'
  )
    return false;
  if (
    pathname === '/api/auth/me' ||
    pathname === '/api/auth/cli-token' ||
    pathname === '/api/auth/change-password' ||
    pathname.startsWith('/api/account/')
  )
    return true;
  if (context.requireApiKey) return true;
  if (context.token) return true;
  if (!context.localBinding) return true;
  if (context.keysCount > 0) return true;
  return false;
}

/** Requests that read or change accounts, keys or plans. The health check must not wake the database. */
function usesAccounts(pathname: string): boolean {
  return (
    pathname.startsWith('/mcp') ||
    (pathname.startsWith('/api/') && pathname !== '/api/health' && pathname !== '/api/billing/plans')
  );
}

function readLatestRevision(projectRoot: string): string {
  try {
    const headFile = workspacePath(projectRoot, '.esc/HEAD');
    if (fs.existsSync(headFile)) {
      const headRaw = fs.readFileSync(headFile, 'utf-8').trim();
      if (headRaw) {
        try {
          const parsed = JSON.parse(headRaw);
          if (parsed && typeof parsed.revision === 'string') return parsed.revision;
          if (parsed && typeof parsed.revision === 'number') return `rev-${parsed.revision}`;
          if (parsed && typeof parsed.id === 'string') return parsed.id;
        } catch {
          // GraphTransactionService stores a relative manifest ref like revisions/000000000001/manifest.json
          const revPathMatch = headRaw.replace(/\\/g, '/').match(/^revisions\/0*(\d+)\/manifest\.json$/);
          if (revPathMatch) {
            const manifestPath = workspacePath(projectRoot, `.esc/${headRaw}`);
            if (fs.existsSync(manifestPath)) {
              try {
                const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
                if (manifest && typeof manifest.revision === 'number') {
                  return `rev-${manifest.revision}`;
                }
                if (manifest && typeof manifest.revision === 'string') {
                  return manifest.revision;
                }
              } catch {
                // fallback to revision number parsed from path
              }
            }
            return `rev-${parseInt(revPathMatch[1], 10)}`;
          }
          return headRaw;
        }
      }
    }
    const revFile = workspacePath(projectRoot, '.esc/history/revisions.jsonl');
    if (fs.existsSync(revFile)) {
      const lines = fs
        .readFileSync(revFile, 'utf-8')
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      const last = lines.at(-1);
      if (last) {
        const parsed = JSON.parse(last);
        if (parsed && typeof parsed.id === 'string') return parsed.id;
      }
    }
  } catch {
    // ignore missing or malformed revision metadata
  }
  return 'rev-0';
}

/** Records an unexpected failure for whoever runs the server. The caller only sees a plain message. */
function logServerError(operation: string, requestId: string, error: unknown): void {
  const detail = error instanceof Error ? (error.stack ?? error.message) : String(error);
  console.error(`[esc serve] ${new Date().toISOString()} ${operation} failed (request ${requestId}): ${detail}`);
}

/** Files in .esc that hold accounts, keys or usage. A change to one is not a map update. */
const PRIVATE_STATE_FILE =
  /^(?:keys|users|sessions|password-resets|billing|usage-batches|audit|daemon|cli-gate|razorpay)|\.(?:lock|tmp)$/;

export function appendAudit(projectRoot: string, entry: AuditEntry): void {
  try {
    const dir = workspacePath(projectRoot, '.esc');
    fs.mkdirSync(dir, { recursive: true });
    const file = workspacePath(projectRoot, '.esc/audit.log');
    const line = JSON.stringify(entry) + '\n';
    if (fs.existsSync(file) && fs.statSync(file).size + Buffer.byteLength(line) > 5 * 1024 * 1024) {
      for (let index = 3; index >= 1; index--) {
        const archived = workspacePath(projectRoot, `.esc/audit.log.${index}`);
        const previous = workspacePath(projectRoot, index === 1 ? '.esc/audit.log' : `.esc/audit.log.${index - 1}`);
        if (fs.existsSync(archived)) fs.unlinkSync(archived);
        if (fs.existsSync(previous)) fs.renameSync(previous, archived);
      }
    }
    fs.appendFileSync(file, line, { encoding: 'utf8', mode: 0o600 });
  } catch {
    // Audit logging must never take down the daemon.
  }
}

function resolveFromRoot(projectRoot: string, target: string): string {
  return workspacePath(projectRoot, target);
}

export async function createEscServer(
  options: ServeOptions = {},
): Promise<ServeHandle> {
  const limiter = new RateLimiter(options.rateLimitPerMinute ?? 120);
  const trustedProxies = resolveTrustedProxyCount();
  const projectRoot = path.resolve(options.projectRoot ?? process.cwd());
  workspacePath(projectRoot, '.esc');
  const config = loadConfig({}, projectRoot);
  for (const target of [
    config.databasePath,
    config.ledgerPath,
    config.rulesPath,
  ]) {
    workspacePath(projectRoot, target);
  }
  const verifyIdentity = config.oidc
    ? createIdentityVerifier(config.oidc)
    : undefined;
  const accountStore = await openAccountStore(projectRoot);
  const db = new DB(resolveFromRoot(projectRoot, config.databasePath));
  const ledger = new Ledger(resolveFromRoot(projectRoot, config.ledgerPath));
  const jobManager = new JobManager(db, ledger, projectRoot);

  const host = options.host ?? (options.tunnel ? '0.0.0.0' : '127.0.0.1');
  const localBinding = isLocalBinding(host);
  const allowWrite = options.allowWrite ?? false;
  const staticToken = options.token || process.env.ESC_API_KEY?.trim() || undefined;
  const keysFileExists = () =>
    fs.existsSync(path.join(projectRoot, '.esc', 'keys.json'));
  /** The saved keys, or null when they are damaged. Then a sign-in is still required. */
  const readKeys = () => {
    try {
      return loadKeys(projectRoot);
    } catch (error) {
      if (error instanceof KeyStoreError) return null;
      throw error;
    }
  };
  const keysAtStartup = readKeys();
  if (!keysAtStartup) console.error(`[esc serve] ${new KeyStoreError().message}`);
  const hadKeysAtStartup = keysAtStartup === null || keysAtStartup.length > 0;

  if (
    !localBinding &&
    !staticToken &&
    !hadKeysAtStartup &&
    !verifyIdentity
  ) {
    db.close();
    await accountStore?.close();
    throw new Error(
      'Refusing to bind to a non-local interface without authentication. Set --token or run `esc key generate` first.',
    );
  }

  const liveClients = new LiveClients();
  const connectedEvent = () => ({
    revision: readLatestRevision(projectRoot),
    nodesCount: db.getNodes3D().length,
  });

  let fsWatcher: fs.FSWatcher | undefined;
  let fsDebounce: ReturnType<typeof setTimeout> | undefined;
  try {
    const escMetaDir = workspacePath(projectRoot, '.esc');
    if (fs.existsSync(escMetaDir)) {
      fsWatcher = fs.watch(escMetaDir, (_evt, filename) => {
        if (!filename) return;
        const f = String(filename);
        if (PRIVATE_STATE_FILE.test(f)) return;
        if (fsDebounce) clearTimeout(fsDebounce);
        fsDebounce = setTimeout(() => {
          liveClients.broadcast('graph_updated', {
            revision: readLatestRevision(projectRoot),
            trigger: f,
          });
        }, 180);
      });
      fsWatcher.on('error', () => {
        // Ignore transient watch errors on Windows
      });
    }
  } catch {
    // Live file watching is optional when .esc is absent
  }

  const heartbeatTimer = setInterval(() => liveClients.heartbeat(), 15_000);
  if (typeof heartbeatTimer.unref === 'function') heartbeatTimer.unref();

  const handleRequest = async (
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ) => {
    const started = Date.now();
    const requestId = crypto.randomUUID();
    const { primaryOrigin: publicOrigin, allowedOrigins } = resolveConfiguredOrigins();
    res.setHeader('X-Request-ID', requestId);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), microphone=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    const ip = resolveClientIp(
      req.socket.remoteAddress,
      req.headers['x-forwarded-for'],
      trustedProxies,
    );
    const method = req.method || 'GET';
    let pathname = '/';
    let searchParams = new URLSearchParams();

    try {
      const parsed = new URL(req.url || '/', 'http://localhost');
      pathname = parsed.pathname;
      searchParams = parsed.searchParams;
    } catch {
      pathname = '/';
    }

    const origin = req.headers.origin;
    const hostHeader = req.headers.host;
    applyCors(res, origin, hostHeader, localBinding, allowedOrigins);

    const sseFallbackToken =
      (pathname === '/api/events' || pathname === '/ws')
        ? searchParams.get('token') || undefined
        : undefined;
    const bearerHeaderToken = extractBearer(req);
    const reqToken = bearerHeaderToken || sseFallbackToken || staticToken;
    let keyId: string | undefined;
    let role: KeyRole | undefined;

    res.on('finish', () => {
      if (!pathname.startsWith('/api/')) return;
      appendAudit(projectRoot, {
        requestId,
        ts: new Date().toISOString(),
        ip,
        method,
        path: pathname,
        status: res.statusCode,
        keyId,
        role,
        durationMs: Date.now() - started,
      });
    });

    if ((pathname.startsWith('/api/') || pathname.startsWith('/mcp')) && !limiter.allow(ip)) {
      res.setHeader('Retry-After', '60');
      sendJson(res, 429, {
        error: 'Too many requests. Slow down and retry shortly.',
      });
      return;
    }

    if (origin && !isAllowedOrigin(origin, hostHeader, localBinding, allowedOrigins)) {
      sendJson(res, 403, { error: 'Origin is not allowed' });
      return;
    }
    if (localBinding && !isLocalOrigin(`http://${req.headers.host || ''}`)) {
      sendJson(res, 403, { error: 'Host is not allowed' });
      return;
    }
    if (method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    let saveAccounts: (() => Promise<void>) | undefined;
    if (accountStore && usesAccounts(pathname)) {
      const since = await accountStore.refresh();
      saveAccounts = () => accountStore.save(since);
      saveBeforeAnswer.set(res, saveAccounts);
    }
    const accountSession = bearerHeaderToken
      ? authenticateUserSession(bearerHeaderToken, projectRoot)
      : null;
    const savedKeys = readKeys();
    const keys = savedKeys ?? [];
    const accountAllowedPaths = new Set([
      '/api/auth/me',
      '/api/auth/cli-token',
      '/api/auth/change-password',
      '/api/billing/status',
      '/api/billing/checkout',
      '/api/billing/portal',
    ]);

    if (
      requiresAuth(pathname, method, {
        token: staticToken,
        localBinding,
        keysCount: hadKeysAtStartup || keysFileExists() ? 1 : 0,
        requireApiKey: config.requireApiKey || Boolean(verifyIdentity),
      })
    ) {
      if (accountSession) {
        if (!accountAllowedPaths.has(pathname)) {
          sendJson(res, 403, { error: 'Insufficient permissions' });
          return;
        }
        keyId = accountSession.billingKeyId;
        role = 'reader';
      } else {
        let auth = authenticate(req, staticToken, projectRoot, sseFallbackToken);
        if (!auth.ok && verifyIdentity && (extractBearer(req) || sseFallbackToken)) {
          auth = await verifyIdentity((extractBearer(req) || sseFallbackToken)!);
        }
        if (!auth.ok) {
          sendJson(res, 401, {
            error: 'Unauthorized',
            message: auth.message ?? 'Only a valid API key is able to use Esc.',
          });
          return;
        }
        keyId = auth.keyId;
        role = auth.role;

        if (!authorizeRoute(role, pathname, method, auth.customer)) {
          sendJson(res, 403, { error: 'Insufficient permissions' });
          return;
        }

        if (
          keyId &&
          keyId !== 'static' &&
          !pathname.startsWith('/api/keys') &&
          !pathname.startsWith('/api/billing/') &&
          !pathname.startsWith('/api/account/')
        ) {
          const targetKey = keys.find((k) => k.id === keyId);
          if (targetKey) {
            const quota = checkQuota(targetKey, projectRoot);
            if (!quota.allowed) {
              sendJson(res, 402, {
                error: 'Payment Required',
                message: quota.reason,
              });
              return;
            }
            if (pathname === '/api/mcp' || pathname === '/mcp' || method !== 'GET') {
              consumeQuota(keyId, 1, projectRoot, `serve:${pathname}`);
              // The agent connection writes its own answer, so the use is saved before it starts
              await saveAccounts?.();
            }
          }
        }
      }
    }

    if (WRITE_PATHS.has(pathname) && !allowWrite) {
      sendJson(res, 403, {
        error:
          'Write operations are disabled. Restart with: esc serve --allow-write',
      });
      return;
    }

    if (!accountSession && !authorizeRoute(role, pathname, method)) {
      sendJson(res, 403, { error: 'Insufficient permissions' });
      return;
    }

    try {
      if (pathname === '/api/health' && method === 'GET') {
        sendJson(res, 200, {
          status: 'ok',
          service: 'esc-live-daemon',
          version: '1.3.0',
          revision: readLatestRevision(projectRoot),
          uptime: process.uptime(),
          nodesCount: db.getNodes3D().length,
          ...(localBinding
            ? { projectRoot: projectRoot.replace(/\\/g, '/') }
            : {}),
          security: {
            binding: host,
            localOnly: localBinding,
            allowWrite,
            authRequired:
              Boolean(staticToken) ||
              !localBinding ||
              savedKeys === null ||
              keys.length > 0 ||
              Boolean(verifyIdentity) ||
              config.requireApiKey,
          },
        });
        return;
      }

      if (pathname === '/api/events' && method === 'GET') {
        if (!liveClients.hasRoomFor(ip)) {
          res.setHeader('Retry-After', '60');
          throw new HttpError(503, 'Too many live connections. Close some and try again.');
        }
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
        const client: LiveClient = {
          ip,
          role,
          keyId,
          unsent: () => res.writableLength,
          send: (event, data, ts) => {
            res.write(`event: ${event}\ndata: ${JSON.stringify({ ...data, ts })}\n\n`);
          },
          heartbeat: () => {
            if (res.destroyed || res.writableEnded) return false;
            res.write(': heartbeat\n\n');
            return true;
          },
          close: () => res.destroy(),
        };
        res.on('close', () => liveClients.delete(client));
        res.on('error', () => liveClients.delete(client));
        liveClients.add(client);
        client.send('connected', connectedEvent(), new Date().toISOString());
        return;
      }

      if (pathname === '/api/projects' && method === 'GET') {
        const root = projectRoot.replace(/\\/g, '/');
        const projectName = root.split('/').pop() || 'Esc';
        const nodes = db.getNodes3D();
        const symbols = db.getSymbols();
        const routes = db.getRoutes();
        const models = db.getModels();
        const flows = db.getFlows();
        const dbFiles = db.getFiles();

        const toRel = (filePath: string): string =>
          path.isAbsolute(filePath)
            ? path.relative(projectRoot, filePath).replace(/\\/g, '/')
            : filePath.replace(/\\/g, '/');

        const symbolCountByFile = new Map<string, number>();
        for (const sym of symbols) {
          const raw = String(sym.file || '');
          const rel = toRel(raw);
          symbolCountByFile.set(rel, (symbolCountByFile.get(rel) ?? 0) + 1);
        }

        // Architectural precedence: api (routes/guards) > frontend (UI) > backend (services/models/utils)
        const layerPriority: Record<string, number> = { backend: 1, frontend: 2, api: 3 };
        const layerByFile = new Map<string, string>();
        for (const node of nodes) {
          if (!node.file) continue;
          const layer = String(node.layer || 'backend');
          const rel = toRel(String(node.file));
          const existing = layerByFile.get(rel);
          if (!existing || (layerPriority[layer] ?? 0) > (layerPriority[existing] ?? 0)) {
            layerByFile.set(rel, layer);
          }
        }
        const files = Array.from(dbFiles.entries()).map(([filePath, meta]) => {
          const normalized = toRel(filePath);
          const isApiPath = /(?:^|\/)(?:api|routes?)\//i.test(normalized) || /(?:^|\/)routes?\.[tj]sx?$/i.test(normalized);
          const isFrontendPath = /\.(tsx|jsx|css|html|vue|svelte)$/i.test(normalized);
          const nodeLayer = layerByFile.get(normalized);
          const inferredLayer =
            nodeLayer === 'api' || isApiPath
              ? 'api'
              : nodeLayer === 'frontend' || isFrontendPath
                ? 'frontend'
                : nodeLayer || 'backend';
          return {
            path: normalized,
            layer: inferredLayer as 'frontend' | 'api' | 'backend',
            symbolsCount: symbolCountByFile.get(normalized) ?? 0,
            status: meta.status || 'Synced',
          };
        });

        sendJson(res, 200, {
          activeProject: {
            id: config.projectId,
            name: projectName,
            path: root,
            ...readProjectStatus(projectRoot, config),
            revision: readLatestRevision(projectRoot),
            metrics: {
              filesCount: dbFiles.size,
              symbolsCount: symbols.length,
              nodes3DCount: nodes.length,
              routesCount: routes.length,
              modelsCount: models.length,
              flowsCount: flows.length,
            },
          },
          files,
        });
        return;
      }

      if (pathname === '/api/graph/3d' && method === 'GET') {
        sendJson(res, 200, { nodes: db.getNodes3D(), edges: db.getEdges3D() });
        return;
      }

      if (pathname === '/api/flows' && method === 'GET') {
        sendJson(res, 200, { flows: db.getFlows() });
        return;
      }

      if (pathname.startsWith('/api/flows/') && method === 'GET') {
        let flowId: string;
        try {
          flowId = decodeURIComponent(pathname.slice('/api/flows/'.length));
        } catch {
          throw new HttpError(400, 'Malformed flow identifier');
        }
        const flow = db.getFlow(flowId);
        if (!flow) {
          sendJson(res, 404, { error: `Flow '${flowId}' not found` });
          return;
        }
        sendJson(res, 200, { flow });
        return;
      }

      if (pathname === '/api/history' && method === 'GET') {
        let filter: ReturnType<typeof readHistoryFilter>;
        try {
          filter = readHistoryFilter(searchParams.get('kind'), searchParams.get('limit'));
        } catch (err) {
          throw new HttpError(400, (err as Error).message);
        }
        const historyReport = new WorkHistoryService(projectRoot).query({
          target: searchParams.get('target') || undefined,
          agentId: searchParams.get('agent') || undefined,
          taskId: searchParams.get('task') || undefined,
          ...filter,
        });
        sendJson(res, 200, historyReport);
        return;
      }

      if (pathname === '/api/jobs' && method === 'GET') {
        sendJson(res, 200, {
          jobs: db.getJobs(),
          activeClaims: db.getActiveClaims(),
        });
        return;
      }

      if (pathname === '/api/jobs/claim' && method === 'POST') {
        const body = await readJsonBody(req);
        const agentId =
          typeof body.agentId === 'string' && body.agentId.trim()
            ? body.agentId.trim()
            : 'agent-api';
        const allowedRoles: Agent['role'][] = ['planner', 'builder', 'reviewer', 'tester'];
        const preferredRole: Agent['role'] = allowedRoles.includes(body.preferredRole)
          ? body.preferredRole
          : 'builder';
        const agent: Agent = {
          id: agentId,
          name: agentId,
          role: preferredRole,
        };
        const rawTtl = body.ttlSeconds === undefined ? 300 : Number(body.ttlSeconds);
        if (!Number.isFinite(rawTtl) || rawTtl <= 0 || rawTtl > 86400) {
          throw new HttpError(400, 'ttlSeconds must be between 1 and 86400');
        }
        const claimResult = jobManager.claimNextTask(
          agent,
          preferredRole,
          rawTtl * 1000,
        );
        liveClients.broadcast('jobs_updated', { action: 'claim', agentId });
        sendJson(res, 200, claimResult);
        return;
      }

      if (pathname === '/api/jobs/complete' && method === 'POST') {
        const body = await readJsonBody(req);
        if (typeof body.claimId !== 'string' || !body.claimId) {
          sendJson(res, 400, { error: 'claimId is required' });
          return;
        }
        const completeResult = jobManager.completeTask(
          body.claimId,
          body.handoffData,
        );
        liveClients.broadcast('jobs_updated', { action: 'complete', claimId: body.claimId });
        sendJson(res, 200, completeResult);
        return;
      }

      if (pathname === '/api/blast' && method === 'GET') {
        const query = searchParams.get('query') || '';
        if (!query) {
          sendJson(res, 400, { error: 'Query parameter is required' });
          return;
        }
        const result = computeBlastRadius(query, db, projectRoot);
        if (!result) {
          sendJson(res, 404, { error: `No symbol matching '${query}' found` });
          return;
        }
        sendJson(res, 200, result);
        return;
      }

      if (pathname === '/api/keys' && method === 'GET') {
        const keys = loadKeys(projectRoot).map((key) => ({
          id: key.id,
          name: key.name,
          prefix: key.prefix,
          createdAt: key.createdAt,
          expiresAt: key.expiresAt,
          revoked: key.revoked,
          role: keyRole(key),
          billing: key.billing,
        }));
        sendJson(res, 200, { keys });
        return;
      }

      if (pathname === '/api/auth/signup' && method === 'POST') {
        const body = await readJsonBody(req);
        try {
          const result = signupUser(
            { name: body.name, email: body.email, password: body.password },
            projectRoot,
          );
          setDeviceCookie(res, result.deviceToken, publicOrigin);
          sendJson(res, 201, {
            user: result.user,
            token: result.sessionToken,
            expiresAt: result.expiresAt,
          });
        } catch (err) {
          if (err instanceof AuthError) {
            if (err.retryAfterSeconds) {
              res.setHeader('Retry-After', String(err.retryAfterSeconds));
            }
            throw new HttpError(err.statusCode, err.message);
          }
          throw err;
        }
        return;
      }

      if (pathname === '/api/auth/login' && method === 'POST') {
        const body = await readJsonBody(req);
        try {
          const result = loginUser(
            { email: body.email, password: body.password, ip, deviceToken: readDeviceCookie(req) },
            projectRoot,
          );
          setDeviceCookie(res, result.deviceToken, publicOrigin);
          sendJson(res, 200, {
            user: result.user,
            token: result.sessionToken,
            expiresAt: result.expiresAt,
          });
        } catch (err) {
          if (err instanceof AuthError) {
            if (err.retryAfterSeconds) {
              res.setHeader('Retry-After', String(err.retryAfterSeconds));
            }
            throw new HttpError(err.statusCode, err.message);
          }
          throw err;
        }
        return;
      }

      if (pathname === '/api/auth/logout' && method === 'POST') {
        revokeUserSession(bearerHeaderToken, projectRoot);
        // The only cookie marks a known browser and gives no access, so it stays
        res.setHeader('Clear-Site-Data', '"storage", "cache"');
        sendJson(res, 200, { success: true });
        return;
      }

      if (pathname === '/api/auth/me' && method === 'GET') {
        if (!accountSession) {
          sendJson(res, 401, {
            error: 'Unauthorized',
            message: 'Sign in with an account session to inspect account profile.',
          });
          return;
        }
        sendJson(res, 200, {
          user: accountSession.user,
          billingKeyId: accountSession.billingKeyId,
          expiresAt: accountSession.expiresAt,
        });
        return;
      }

      if (pathname === '/api/auth/cli-token' && method === 'POST') {
        if (!accountSession) {
          sendJson(res, 403, {
            error: 'Forbidden',
            message: 'Account session required to issue a personal CLI/MCP token.',
          });
          return;
        }
        const issued = issueAccountCliToken(accountSession, projectRoot);
        sendJson(res, 200, issued);
        return;
      }

      if (pathname === '/api/auth/forgot-password' && method === 'POST') {
        const body = await readJsonBody(req);
        const safeHostOrigin =
          publicOrigin ||
          (isLocalOrigin(`http://${hostHeader || `127.0.0.1:${port}`}`)
            ? `http://${hostHeader || `127.0.0.1:${port}`}`
            : `http://127.0.0.1:${port}`);
        try {
          const result = await requestPasswordReset(
            { email: body.email, ip, originBase: safeHostOrigin },
            projectRoot,
          );
          sendJson(res, 200, result);
        } catch (err) {
          if (err instanceof AuthError) {
            if (err.retryAfterSeconds) {
              res.setHeader('Retry-After', String(err.retryAfterSeconds));
            }
            throw new HttpError(err.statusCode, err.message);
          }
          throw err;
        }
        return;
      }

      if (pathname === '/api/auth/reset-password' && method === 'POST') {
        const body = await readJsonBody(req);
        try {
          const result = resetPasswordWithToken(
            { token: body.token, newPassword: body.newPassword },
            projectRoot,
          );
          setDeviceCookie(res, result.deviceToken, publicOrigin);
          sendJson(res, 200, {
            ok: result.ok,
            message: 'Password updated. Sign in with your new password.',
          });
        } catch (err) {
          if (err instanceof AuthError) {
            throw new HttpError(err.statusCode, err.message);
          }
          throw err;
        }
        return;
      }

      if (pathname === '/api/auth/change-password' && method === 'POST') {
        if (!accountSession) {
          sendJson(res, 403, {
            error: 'Forbidden',
            message: 'Account session required to change account password.',
          });
          return;
        }
        const body = await readJsonBody(req);
        try {
          const result = changeUserPassword(
            accountSession.user.id,
            {
              currentPassword: body.currentPassword,
              newPassword: body.newPassword,
              keepSessionId: accountSession.sessionId,
            },
            projectRoot,
          );
          setDeviceCookie(res, result.deviceToken, publicOrigin);
          sendJson(res, 200, { ok: result.ok, message: 'Password updated.' });
        } catch (err) {
          if (err instanceof AuthError) {
            throw new HttpError(err.statusCode, err.message);
          }
          throw err;
        }
        return;
      }

      if (pathname === '/api/billing/plans' && method === 'GET') {
        const provider = getBillingProvider(projectRoot);
        const availableProviders = getConfiguredGateways();
        sendJson(res, 200, {
          plans: Object.values(BILLING_PLANS),
          billingProvider: provider.name,
          liveBillingReady: provider.name === 'razorpay',
          availableProviders,
          resetEmailReady: getResetDeliveryMode() !== 'none',
        });
        return;
      }

      if (pathname === '/api/billing/status' && method === 'GET') {
        let targetKeyMeta = accountSession
          ? loadKeys(projectRoot).find((k) => k.id === accountSession.billingKeyId && !k.revoked) || null
          : reqToken
            ? findKeyByToken(reqToken, projectRoot)
            : null;
        if (!accountSession && !targetKeyMeta && config.apiKey) {
          targetKeyMeta = findKeyByToken(config.apiKey, projectRoot);
        }
        if (!accountSession && !targetKeyMeta) {
          const allKeys = loadKeys(projectRoot).filter((k) => !k.revoked);
          if (allKeys.length > 0) targetKeyMeta = allKeys[0];
        }

        if (!targetKeyMeta) {
          sendJson(res, 404, { error: 'No active API key found' });
          return;
        }

        const billing = getOrInitBilling(targetKeyMeta, projectRoot);
        const quota = checkQuota(targetKeyMeta, projectRoot);
        const recentActivity = readBillingAudit(8, projectRoot, targetKeyMeta.id).reverse();
        sendJson(res, 200, {
          keyId: targetKeyMeta.id,
          keyName: targetKeyMeta.name,
          prefix: targetKeyMeta.prefix,
          billing,
          quota,
          recentActivity,
        });
        return;
      }

      if (
        (pathname === '/api/account/plan' && method === 'GET') ||
        (pathname === '/api/account/usage' && method === 'POST')
      ) {
        const accountKey = bearerHeaderToken && findKeyByToken(bearerHeaderToken, projectRoot);
        if (!accountKey) throw new HttpError(403, 'Use a key created on the Usage page.');

        if (method === 'POST') {
          const report = UsageReportSchema.safeParse(await readJsonBody(req));
          if (!report.success) throw new HttpError(400, 'The usage report is not valid.');
          recordReportedUsage(
            accountKey.id,
            report.data.id,
            Object.entries(report.data.commands).map(([command, times]) => ({
              op: `cli:${command}`,
              amount: usageCost(command) * times,
            })),
            projectRoot,
          );
          liveClients.broadcast('billing_updated', { action: 'usage', keyId: accountKey.id }, accountKey.id);
        }

        const current = findKeyByToken(bearerHeaderToken!, projectRoot) ?? accountKey;
        const plan = getOrInitBilling(current, projectRoot);
        sendJson(res, 200, {
          tier: plan.tier,
          status: plan.status,
          remaining: plan.creditsRemaining,
          quota: plan.creditsMonthlyQuota,
          periodEnd: plan.currentPeriodEnd,
        });
        return;
      }

      if (pathname === '/api/billing/checkout' && method === 'POST') {
        const body = await readJsonBody(req);
        const rawTier = body.tier || 'standard';
        if (typeof rawTier !== 'string' || !(rawTier in BILLING_PLANS) || rawTier === 'free') {
          throw new HttpError(400, `Invalid subscription tier: ${String(rawTier)}`);
        }
        const tier = rawTier as SubscriptionTier;
        let targetKeyId: string | undefined;

        if (accountSession) {
          if (typeof body.keyId === 'string' && body.keyId && body.keyId !== accountSession.billingKeyId) {
            throw new HttpError(403, 'Cannot access billing for another account key');
          }
          targetKeyId = accountSession.billingKeyId;
        } else {
          targetKeyId = typeof body.keyId === 'string' && body.keyId ? body.keyId : undefined;
          if (!targetKeyId && reqToken) {
            const match = findKeyByToken(reqToken, projectRoot);
            if (match) targetKeyId = match.id;
          }
          if (!targetKeyId && keyId !== 'static' && !keyId?.startsWith('oidc:') && config.apiKey) {
            const match = findKeyByToken(config.apiKey, projectRoot);
            if (match) targetKeyId = match.id;
          }
        }

        if (!targetKeyId) {
          sendJson(res, 400, { error: 'Target keyId is required' });
          return;
        }

        const successUrl = validateRedirectUrl(body.successUrl, allowedOrigins);
        const cancelUrl = validateRedirectUrl(body.cancelUrl, allowedOrigins);

        const provider = getBillingProvider(projectRoot);
        if (process.env.ESC_REQUIRE_LIVE_BILLING === 'true' && provider.name === 'simulated') {
          throw new HttpError(
            503,
            'Live Razorpay gateway is not configured. Configure RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET before accepting commercial payments.',
          );
        }
        const session = await provider.createCheckoutSession(targetKeyId, tier, {
          successUrl,
          cancelUrl,
        });
        liveClients.broadcast('billing_updated', { action: 'checkout', tier, keyId: targetKeyId }, targetKeyId);
        sendJson(res, 200, session);
        return;
      }

      if (pathname === '/api/billing/portal' && method === 'POST') {
        const body = await readJsonBody(req);
        const keys = loadKeys(projectRoot);
        let requestedKeyId: string | undefined;

        if (accountSession) {
          if (typeof body.keyId === 'string' && body.keyId && body.keyId !== accountSession.billingKeyId) {
            throw new HttpError(403, 'Cannot access billing portal for another account key');
          }
          requestedKeyId = accountSession.billingKeyId;
        } else {
          const tokenKey = reqToken ? findKeyByToken(reqToken, projectRoot) : null;
          requestedKeyId =
            typeof body.keyId === 'string' && body.keyId ? body.keyId : tokenKey?.id;
        }

        const target = requestedKeyId ? keys.find((k) => k.id === requestedKeyId) : undefined;

        const customerId =
          target?.billing?.customerId ||
          (!accountSession && typeof body.customerId === 'string' && body.customerId ? body.customerId : undefined) ||
          (target ? `cus_${target.id}` : undefined);
        if (!customerId) {
          throw new HttpError(400, 'customerId or keyId is required');
        }
        const returnUrl = validateRedirectUrl(body.returnUrl, allowedOrigins);
        const provider = getBillingProvider(projectRoot);
        const portal = await provider.createPortalSession(
          customerId,
          returnUrl,
        );
        sendJson(res, 200, portal);
        return;
      }

      if (pathname === '/api/billing/topup' && method === 'POST') {
        const provider = getBillingProvider(projectRoot);
        if (provider.name !== 'simulated' || accountServer()) {
          throw new HttpError(
            409,
            'Live credit top-ups require a verified payment workflow',
          );
        }
        const body = await readJsonBody(req);
        const amountUsd =
          body.amountUsd === undefined ? 10 : Number(body.amountUsd);
        if (
          !Number.isFinite(amountUsd) ||
          amountUsd <= 0 ||
          amountUsd > 10000
        ) {
          throw new HttpError(
            400,
            'amountUsd must be positive and at most 10000',
          );
        }
        let keyId = body.keyId as string | undefined;
        if (!keyId && reqToken) {
          keyId = findKeyByToken(reqToken, projectRoot)?.id;
        }
        if (!keyId) {
          const allKeys = loadKeys(projectRoot).filter((k) => !k.revoked);
          if (allKeys.length > 0) keyId = allKeys[0].id;
        }

        if (!keyId) {
          sendJson(res, 400, { error: 'No target keyId found' });
          return;
        }

        const result = await provider.topUp(keyId, amountUsd);
        if (result.success) {
          liveClients.broadcast('billing_updated', { action: 'topup', keyId, creditsAdded: result.creditsAdded }, keyId);
        }
        sendJson(res, result.success ? 200 : 400, result);
        return;
      }

      if (pathname === '/api/billing/webhook' && method === 'POST') {
        const provider = getBillingProvider(projectRoot);
        if (provider.name === 'simulated') {
          throw new HttpError(
            403,
            'Simulated webhooks are available only through local development tools',
          );
        }
        const rawBody = await readRawBody(req);
        const signature = req.headers['x-razorpay-signature'];
        // Verify signature before parsing untrusted JSON when possible
        const result = await provider.handleWebhook(
          undefined,
          typeof signature === 'string' ? signature : undefined,
          rawBody,
        );
        sendJson(res, result.handled ? 200 : 400, result);
        return;
      }

      if (pathname === '/api/keys/generate' && method === 'POST') {
        const body = await readJsonBody(req);
        const requestedRole = body.role ?? 'operator';
        if (!isKeyRole(requestedRole)) {
          throw new HttpError(
            400,
            'Invalid key role: expected reader, operator, or admin',
          );
        }
        let expiresInDays: number | undefined;
        if (body.expiresInDays !== undefined && body.expiresInDays !== null) {
          const parsedDays = Number(body.expiresInDays);
          if (!Number.isSafeInteger(parsedDays) || parsedDays <= 0 || parsedDays > 3650) {
            throw new HttpError(400, 'expiresInDays must be an integer between 1 and 3650');
          }
          expiresInDays = parsedDays;
        }
        const result = generateKey(
          typeof body.name === 'string' ? body.name : 'Claude Connector',
          expiresInDays,
          projectRoot,
          requestedRole,
        );
        liveClients.broadcast('keys_updated', { action: 'generate', keyId: result.metadata.id }, result.metadata.id);
        sendJson(res, 200, result);
        return;
      }

      if (pathname === '/api/keys/revoke' && method === 'POST') {
        const body = await readJsonBody(req);
        if (typeof body.keyId !== 'string' || !body.keyId) {
          sendJson(res, 400, { error: 'keyId is required' });
          return;
        }
        const revoked = revokeKey(body.keyId, projectRoot);
        if (revoked) {
          liveClients.broadcast('keys_updated', { action: 'revoke', keyId: body.keyId }, body.keyId);
        }
        sendJson(res, 200, { success: revoked });
        return;
      }

      if (pathname === '/api/mcp' || pathname === '/mcp') {
        await handleHttpRequest(req, res, { projectRoot, allowWrite, role });
        return;
      }

      // Static asset serving for Web UI
      const here = path.dirname(fileURLToPath(import.meta.url));
      const uiDistCandidates = [
        path.resolve(here, '../ui-dist'),
        path.resolve(projectRoot, 'packages/ui/dist'),
        path.resolve(process.cwd(), 'packages/ui/dist'),
        path.resolve(projectRoot, '../../packages/ui/dist'),
        path.resolve(projectRoot, '../ui/dist'),
      ];
      const finalUiDist = uiDistCandidates.find(
        (d) => fs.existsSync(d) && fs.existsSync(path.join(d, 'index.html')),
      );

      if (
        finalUiDist &&
        method === 'GET' &&
        !pathname.startsWith('/api/') &&
        !pathname.startsWith('/mcp')
      ) {
        let decodedPath: string;
        try {
          decodedPath = decodeURIComponent(pathname);
        } catch {
          throw new HttpError(400, 'Malformed asset path');
        }
        const relPath =
          decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\//, '');
        let targetFile: string;
        try {
          targetFile = workspacePath(finalUiDist, relPath);
        } catch {
          throw new HttpError(403, 'Asset path is not allowed');
        }

        const realUiDist = fs.realpathSync(finalUiDist);
        const relCheck = path.relative(realUiDist, targetFile);
        const isContained =
          relCheck === '' ||
          (!relCheck.startsWith('..') && !path.isAbsolute(relCheck));

        // Serve static asset when contained and present
        if (
          isContained &&
          fs.existsSync(targetFile) &&
          fs.statSync(targetFile).isFile()
        ) {
          const ext = path.extname(targetFile).toLowerCase();
          const mimeTypes: Record<string, string> = {
            '.html': 'text/html; charset=utf-8',
            '.js': 'application/javascript; charset=utf-8',
            '.css': 'text/css; charset=utf-8',
            '.json': 'application/json; charset=utf-8',
            '.png': 'image/png',
            '.jpg': 'image/jpeg',
            '.svg': 'image/svg+xml',
            '.ico': 'image/x-icon',
            '.woff': 'font/woff',
            '.woff2': 'font/woff2',
          };
          const stat = fs.statSync(targetFile);
          res.setHeader(
            'Content-Type',
            mimeTypes[ext] || 'application/octet-stream',
          );
          if (ext === '.html') {
            res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
          }
          res.setHeader('Content-Length', String(stat.size));
          const stream = fs.createReadStream(targetFile);
          res.on('close', () => stream.destroy());
          stream.on('error', () => res.destroy()).pipe(res);
          return;
        }

        // SPA fallback to index.html
        const indexHtml = workspacePath(finalUiDist, 'index.html');
        if (fs.existsSync(indexHtml)) {
          const stat = fs.statSync(indexHtml);
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
          res.setHeader('Content-Length', String(stat.size));
          const stream = fs.createReadStream(indexHtml);
          res.on('close', () => stream.destroy());
          stream.on('error', () => res.destroy()).pipe(res);
          return;
        }
      }

      sendJson(res, 404, { error: 'Endpoint not found', pathname });
    } catch (error) {
      if (error instanceof HttpError) {
        sendJson(res, error.statusCode, { error: error.message });
        return;
      }
      sendFailure(res, `${method} ${pathname}`, requestId, error);
    }
  };

  const sendFailure = (
    res: http.ServerResponse,
    operation: string,
    requestId: string,
    error: unknown,
  ) => {
    // An account problem already carries its own plain message
    if (error instanceof AuthError) {
      if (error.retryAfterSeconds) res.setHeader('Retry-After', String(error.retryAfterSeconds));
      sendJson(res, error.statusCode, { error: error.message });
      return;
    }
    logServerError(operation, requestId, error);
    if (error instanceof KeyStoreError) {
      sendJson(res, 503, { error: 'Accounts are unavailable right now. Please contact support.' });
    } else if (res.headersSent) {
      res.destroy();
    } else {
      sendJson(res, 500, { error: 'Internal server error' });
    }
  };

  const server = http.createServer((req, res) => {
    void handleRequest(req, res).catch((error) => {
      const operation = `${req.method} ${(req.url ?? '/').split('?')[0]}`;
      sendFailure(res, operation, String(res.getHeader('X-Request-ID') ?? 'unknown'), error);
    });
  });

  server.on('upgrade', async (req, socket, head) => {
    const failUpgrade = (statusLine: string) => {
      try {
        socket.write(`HTTP/1.1 ${statusLine}\r\nConnection: close\r\n\r\n`);
      } catch {}
      socket.destroy();
    };
    try {
      const parsed = new URL(req.url || '/', 'http://localhost');
      if (parsed.pathname !== '/ws') {
        return failUpgrade('404 Not Found');
      }
      const ip = resolveClientIp(
        req.socket.remoteAddress,
        req.headers['x-forwarded-for'],
        trustedProxies,
      );
      if (!limiter.allow(ip)) return failUpgrade('429 Too Many Requests');
      const origin = req.headers.origin;
      const hostHeader = req.headers.host;
      const { allowedOrigins } = resolveConfiguredOrigins();
      if (origin && !isAllowedOrigin(origin, hostHeader, localBinding, allowedOrigins)) {
        return failUpgrade('403 Forbidden');
      }
      if (localBinding && !isLocalOrigin(`http://${hostHeader || ''}`)) {
        return failUpgrade('403 Forbidden');
      }
      const tokenParam = parsed.searchParams.get('token') || undefined;
      let role: KeyRole | undefined;
      let keyId: string | undefined;
      await accountStore?.refresh();
      if (
        requiresAuth('/ws', 'GET', {
          token: staticToken,
          localBinding,
          keysCount: hadKeysAtStartup || keysFileExists() ? 1 : 0,
          requireApiKey: config.requireApiKey || Boolean(verifyIdentity),
        })
      ) {
        let auth = authenticate(req, staticToken, projectRoot, tokenParam);
        if (!auth.ok && verifyIdentity && (extractBearer(req) || tokenParam)) {
          auth = await verifyIdentity((extractBearer(req) || tokenParam)!);
        }
        if (!auth.ok) {
          return failUpgrade('401 Unauthorized');
        }
        if (!authorizeRoute(auth.role, '/ws', 'GET', auth.customer)) {
          return failUpgrade('403 Forbidden');
        }
        role = auth.role;
        keyId = auth.keyId;
      }
      const wsKey = req.headers['sec-websocket-key'];
      if (typeof wsKey !== 'string' || !wsKey) {
        return failUpgrade('400 Bad Request');
      }
      if (!liveClients.hasRoomFor(ip)) return failUpgrade('503 Service Unavailable');
      const acceptKey = crypto
        .createHash('sha1')
        .update(`${wsKey}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
        .digest('base64');
      socket.write(
        [
          'HTTP/1.1 101 Switching Protocols',
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Accept: ${acceptKey}`,
          '',
          '',
        ].join('\r\n'),
      );
      let answered = true;
      const client: LiveClient = {
        ip,
        role,
        keyId,
        unsent: () => socket.writableLength,
        send: (event, data, ts) => {
          socket.write(encodeFrame(JSON.stringify({ event, data, ts })));
        },
        heartbeat: () => {
          // Nothing came back since the last ping, so the other side is gone
          if (!answered || socket.destroyed) return false;
          answered = false;
          socket.write(pingFrame());
          return true;
        },
        close: () => socket.destroy(),
      };
      const readFrames = createFrameReader(
        (frame) => socket.write(frame),
        () => { answered = true; },
      );
      const receive = (chunk: Buffer) => {
        if (readFrames(chunk)) return;
        socket.off('data', receive);
        liveClients.delete(client);
        socket.end();
      };
      socket.on('close', () => liveClients.delete(client));
      socket.on('error', () => liveClients.delete(client));
      // The other side left without a close frame; finish our half so its place is freed
      socket.on('end', () => socket.end());
      socket.on('data', receive);
      liveClients.add(client);
      client.send('connected', connectedEvent(), new Date().toISOString());
      if (head.length > 0) receive(head);
    } catch (error) {
      logServerError('GET /ws', 'live connection', error);
      failUpgrade(error instanceof KeyStoreError || error instanceof AuthError ? '503 Service Unavailable' : '500 Internal Server Error');
    }
  });

  server.headersTimeout = 15_000;
  server.requestTimeout = 30_000;
  server.keepAliveTimeout = 5_000;
  server.maxRequestsPerSocket = 1_000;

  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error) => {
      server.removeListener('listening', onListening);
      clearInterval(heartbeatTimer);
      if (fsDebounce) clearTimeout(fsDebounce);
      try { fsWatcher?.close(); } catch {}
      db.close();
      void accountStore?.close();
      reject(error);
    };
    const onListening = () => {
      server.removeListener('error', onError);
      resolve();
    };
    const resolvedPort =
      options.port ??
      (process.env.PORT && Number.isFinite(Number(process.env.PORT))
        ? Number(process.env.PORT)
        : 3100);
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(resolvedPort, host);
  });

  const address = server.address();
  const port =
    typeof address === 'object' && address !== null
      ? address.port
      : (options.port ??
        (process.env.PORT && Number.isFinite(Number(process.env.PORT))
          ? Number(process.env.PORT)
          : 3100));

  return {
    server,
    port,
    host,
    allowWrite,
    close: () =>
      new Promise<void>((resolve, reject) => {
        clearInterval(heartbeatTimer);
        if (fsDebounce) clearTimeout(fsDebounce);
        try { fsWatcher?.close(); } catch {}
        liveClients.closeAll();
        const finish = async (error?: Error) => {
          db.close();
          await accountStore?.close();
          if (error) reject(error);
          else resolve();
        };
        if (!server.listening) {
          finish().catch(reject);
          return;
        }
        server.close((error) => { finish(error).catch(reject); });
        server.closeAllConnections();
      }),
  };
}

export async function cmdServe(options: ServeOptions = {}): Promise<void> {
  const projectRoot = options.projectRoot
    ? path.resolve(options.projectRoot)
    : process.cwd();
  const escDir = path.join(projectRoot, '.esc');
  const pidFile = path.join(escDir, 'daemon.pid');
  const logFile = path.join(escDir, 'daemon.log');

  if (options.stop) {
    if (fs.existsSync(pidFile)) {
      try {
        const pidStr = fs.readFileSync(pidFile, 'utf-8').trim();
        const pid = parseInt(pidStr, 10);
        if (!isNaN(pid)) {
          process.kill(pid, 'SIGTERM');
          try {
            fs.unlinkSync(pidFile);
          } catch {}
          console.log(
            `[esc serve] Stopped background daemon process (PID: ${pid}).`,
          );
          return;
        }
      } catch (err: any) {
        console.log(
          `[esc serve] Process not running or already terminated: ${err.message}`,
        );
        try {
          fs.unlinkSync(pidFile);
        } catch {}
        return;
      }
    }
    console.log('[esc serve] No running Esc background daemon found.');
    return;
  }

  if (options.daemon) {
    fs.mkdirSync(escDir, { recursive: true });
    if (fs.existsSync(pidFile)) {
      const existingPid = parseInt(fs.readFileSync(pidFile, 'utf-8').trim(), 10);
      if (!isNaN(existingPid) && existingPid !== process.pid) {
        try {
          process.kill(existingPid, 0);
          console.log(
            `[esc serve] Daemon already running (PID: ${existingPid}). Stop it first with: esc serve --stop`,
          );
          return;
        } catch {
          try {
            fs.unlinkSync(pidFile);
          } catch {}
        }
      }
    }

    const outLog = fs.openSync(logFile, 'a');
    const errLog = fs.openSync(logFile, 'a');
    const filteredArgs = process.argv
      .slice(2)
      .filter((a) => a !== '--daemon' && a !== '-d');
    const child = child_process.spawn(
      process.execPath,
      [process.argv[1], ...filteredArgs],
      {
        detached: true,
        stdio: ['ignore', outLog, errLog],
        cwd: projectRoot,
      },
    );
    fs.closeSync(outLog);
    fs.closeSync(errLog);

    // The server writes its own number to this file once it answers requests
    let ended = !child.pid;
    child.once('error', () => (ended = true));
    child.once('exit', () => (ended = true));
    const isReady = () => fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf-8').trim() === String(child.pid);
    const deadline = Date.now() + 60_000;
    while (!ended && !isReady() && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (ended || !isReady()) {
      if (!ended) child.kill();
      throw new Error(`The background server could not start. See why in ${logFile}`);
    }
    console.log(`[esc serve] Esc is running in the background (PID: ${child.pid}).`);
    console.log(`[esc serve] Logs: ${logFile}`);
    console.log(`[esc serve] Stop with: esc serve --stop`);
    child.unref();
    process.exit(0);
  }

  const handle = await createEscServer(options);
  fs.mkdirSync(escDir, { recursive: true });
  fs.writeFileSync(pidFile, String(process.pid), 'utf-8');
  const displayHost = handle.host === '0.0.0.0' ? 'localhost' : handle.host;

  console.log(`\n=== Esc Live Daemon & API Server Active ===`);
  console.log(
    `📡 HTTP Server running on: http://${displayHost}:${handle.port}`,
  );
  console.log(
    `   - Connected Project:    http://${displayHost}:${handle.port}/api/projects`,
  );
  console.log(
    `   - 3D Knowledge Graph:   http://${displayHost}:${handle.port}/api/graph/3d`,
  );
  console.log(
    `   - Logic Flowcharts:     http://${displayHost}:${handle.port}/api/flows`,
  );
  console.log(
    `   - Multi-Agent Jobs:     http://${displayHost}:${handle.port}/api/jobs`,
  );
  console.log(
    `   - MCP Keys Manager:     http://${displayHost}:${handle.port}/api/keys`,
  );
  console.log(
    `   - Authenticated MCP:    http://${displayHost}:${handle.port}/api/mcp`,
  );
  console.log(
    `   - Security:             ${isLocalBinding(handle.host) ? 'local-only binding' : 'network binding'}, writes ${
      handle.allowWrite ? 'ENABLED' : 'disabled'
    }`,
  );
  if (!isLocalBinding(handle.host)) {
    console.log(
      '⚠️  Network binding is active. Keep your bearer token secret.',
    );
  }
  console.log('Press Ctrl+C to stop the daemon.\n');

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log('\n[esc serve] Stopping server...');
    try {
      if (
        fs.existsSync(pidFile) &&
        fs.readFileSync(pidFile, 'utf-8').trim() === String(process.pid)
      ) {
        fs.unlinkSync(pidFile);
      }
    } catch {}
    await handle.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
  if (process.platform === 'win32') {
    process.on('SIGBREAK', () => void shutdown());
  }
}

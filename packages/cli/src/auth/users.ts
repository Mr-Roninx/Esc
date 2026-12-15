import * as crypto from 'crypto';
import * as fs from 'fs';
import * as http from 'http';
import * as https from 'https';
import * as path from 'path';
import { atomicWritePrivateFile } from '../atomic-file';
import { generateKey, hashToken, loadKeys, saveKeys } from '../commands/key';
import { workspacePath } from '../workspace-boundary';

export interface UserRecord {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  billingKeyId: string;
  createdAt: string;
}

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  billingKeyId: string;
  createdAt: string;
}

export interface UserSessionRecord {
  id: string;
  userId: string;
  tokenHash: string;
  createdAt: string;
  expiresAt: string;
  revoked: boolean;
}

export interface PasswordResetRecord {
  id: string;
  userId: string;
  tokenHash: string;
  createdAt: string;
  expiresAt: string;
  used: boolean;
}

export type ResetDeliveryMode = 'resend' | 'webhook' | 'none';

export interface AuthenticatedAccountSession {
  user: PublicUser;
  billingKeyId: string;
  sessionId: string;
  expiresAt: string;
}

export class AuthError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
    public readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'AuthError';
  }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const RESET_TTL_MS = 15 * 60 * 1000;
const LOCKOUT_WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 5;
const MAX_RESET_REQUESTS = 5;

// Lazily computed dummy scrypt hash to prevent email-enumeration timing leaks without slowing CLI startup
let cachedDummyPasswordHash: string | null = null;
function getDummyPasswordHash(): string {
  cachedDummyPasswordHash ??= hashPassword('esc-timing-dummy-secret-99');
  return cachedDummyPasswordHash;
}

const failedAttempts = new Map<string, number[]>();
const resetRequestAttempts = new Map<string, number[]>();

function ensureEscDir(projectRoot: string): string {
  const dir = workspacePath(projectRoot, '.esc');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function getUsersFilePath(projectRoot: string): string {
  return workspacePath(
    projectRoot,
    path.join(ensureEscDir(projectRoot), 'users.json'),
  );
}

function getSessionsFilePath(projectRoot: string): string {
  return workspacePath(
    projectRoot,
    path.join(ensureEscDir(projectRoot), 'sessions.json'),
  );
}

function getPasswordResetsFilePath(projectRoot: string): string {
  return workspacePath(
    projectRoot,
    path.join(ensureEscDir(projectRoot), 'password-resets.json'),
  );
}

function readJsonArray<T>(filePath: string): T[] {
  if (!fs.existsSync(filePath)) return [];
  try {
    const raw = fs.readFileSync(filePath, 'utf-8').trim();
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function writePrivateArray<T>(filePath: string, items: T[]): void {
  atomicWritePrivateFile(filePath, JSON.stringify(items, null, 2));
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // Ignore on platforms without POSIX mode bits
  }
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function timingSafeHexEqual(a: string, b: string): boolean {
  if (!/^[a-f0-9]+$/i.test(a) || !/^[a-f0-9]+$/i.test(b)) return false;
  const left = Buffer.from(a, 'hex');
  const right = Buffer.from(b, 'hex');
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64).toString('hex');
    return timingSafeHexEqual(derived, expectedHex);
  } catch {
    return false;
  }
}

function toPublicUser(user: UserRecord): PublicUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    billingKeyId: user.billingKeyId,
    createdAt: user.createdAt,
  };
}

function normalizeEmail(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new AuthError(400, 'Email is required');
  }
  const normalized = raw.trim().toLowerCase();
  if (!normalized || normalized.length > 254 || !EMAIL_RE.test(normalized)) {
    throw new AuthError(400, 'Enter a valid email address');
  }
  return normalized;
}

function validatePassword(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new AuthError(400, 'Password is required');
  }
  if (raw.length < 8) {
    throw new AuthError(400, 'Password must be at least 8 characters');
  }
  if (raw.length > 128) {
    throw new AuthError(400, 'Password must be 128 characters or fewer');
  }
  return raw;
}

function validateName(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new AuthError(400, 'Full name is required');
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new AuthError(400, 'Full name is required');
  }
  if (trimmed.length > 80) {
    throw new AuthError(400, 'Full name must be 80 characters or fewer');
  }
  return trimmed;
}

function pruneFailures(key: string, now: number): number[] {
  const recent = (failedAttempts.get(key) ?? []).filter(
    (ts) => now - ts < LOCKOUT_WINDOW_MS,
  );
  if (recent.length > 0) failedAttempts.set(key, recent);
  else failedAttempts.delete(key);
  return recent;
}

function checkLoginLockout(ip: string, email: string): void {
  const now = Date.now();
  const byEmail = pruneFailures(`email:${email}`, now);
  const byIpEmail = pruneFailures(`ip:${ip}:${email}`, now);
  if (byEmail.length >= MAX_FAILED_ATTEMPTS || byIpEmail.length >= MAX_FAILED_ATTEMPTS) {
    throw new AuthError(
      429,
      'Too many failed sign-in attempts. Wait 15 minutes before trying again.',
      900,
    );
  }
}

function recordLoginFailure(ip: string, email: string): void {
  const now = Date.now();
  const byEmail = pruneFailures(`email:${email}`, now);
  byEmail.push(now);
  failedAttempts.set(`email:${email}`, byEmail);

  const byIpEmail = pruneFailures(`ip:${ip}:${email}`, now);
  byIpEmail.push(now);
  failedAttempts.set(`ip:${ip}:${email}`, byIpEmail);
}

function clearLoginFailures(ip: string, email: string): void {
  failedAttempts.delete(`email:${email}`);
  failedAttempts.delete(`ip:${ip}:${email}`);
}

export function clearAuthLockoutsForTest(): void {
  failedAttempts.clear();
  resetRequestAttempts.clear();
}

function pruneMapAttempts(
  store: Map<string, number[]>,
  key: string,
  now: number,
): number[] {
  const recent = (store.get(key) ?? []).filter(
    (ts) => now - ts < LOCKOUT_WINDOW_MS,
  );
  if (recent.length > 0) store.set(key, recent);
  else store.delete(key);
  return recent;
}

function checkResetRateLimit(ip: string, email: string): void {
  const now = Date.now();
  const byEmail = pruneMapAttempts(resetRequestAttempts, `email:${email}`, now);
  const byIp = pruneMapAttempts(resetRequestAttempts, `ip:${ip}`, now);
  if (byEmail.length >= MAX_RESET_REQUESTS || byIp.length >= MAX_RESET_REQUESTS * 2) {
    throw new AuthError(
      429,
      'Too many password reset requests. Wait 15 minutes before trying again.',
      900,
    );
  }
  byEmail.push(now);
  resetRequestAttempts.set(`email:${email}`, byEmail);
  byIp.push(now);
  resetRequestAttempts.set(`ip:${ip}`, byIp);
}

function revokeAllUserSessions(
  userId: string,
  projectRoot: string,
  keepSessionId?: string,
): void {
  const sessionsFile = getSessionsFilePath(projectRoot);
  const sessions = readJsonArray<UserSessionRecord>(sessionsFile);
  let changed = false;
  const updated = sessions.map((s) => {
    if (s.userId === userId && !s.revoked && s.id !== keepSessionId) {
      changed = true;
      return { ...s, revoked: true };
    }
    return s;
  });
  if (changed) {
    writePrivateArray(sessionsFile, updated);
  }
}

export function getResetDeliveryMode(): ResetDeliveryMode {
  if (process.env.RESEND_API_KEY?.trim()) return 'resend';
  if (process.env.ESC_AUTH_RESET_WEBHOOK_URL?.trim()) return 'webhook';
  return 'none';
}

function postJsonRequest(
  targetUrl: string,
  payload: unknown,
  headers: Record<string, string> = {},
): Promise<void> {
  return new Promise((resolve, reject) => {
    let parsed: URL;
    try {
      parsed = new URL(targetUrl);
    } catch {
      reject(new Error('Invalid delivery endpoint URL'));
      return;
    }
    const isLoopback =
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === 'localhost' ||
      parsed.hostname === '::1';
    if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLoopback)) {
      reject(new Error('Password reset delivery URL must use HTTPS'));
      return;
    }

    const body = JSON.stringify(payload);
    const transport = parsed.protocol === 'http:' ? http : https;
    const req = transport.request(
      {
        hostname: parsed.hostname,
        port: parsed.port ? Number(parsed.port) : parsed.protocol === 'http:' ? 80 : 443,
        path: `${parsed.pathname}${parsed.search}`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
          ...headers,
        },
      },
      (res) => {
        res.resume();
        res.on('end', () => {
          if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
            resolve();
          } else {
            reject(new Error(`Password reset delivery failed with status ${res.statusCode || 0}`));
          }
        });
      },
    );
    req.on('error', reject);
    req.setTimeout(10000, () => req.destroy(new Error('Password reset delivery timed out')));
    req.write(body);
    req.end();
  });
}

function createResetTokenRecord(
  userId: string,
  originBase: string,
  projectRoot: string,
): { rawToken: string; resetUrl: string; expiresAt: string } {
  const now = Date.now();
  const rawToken = `esc_rst_${crypto.randomBytes(24).toString('hex')}`;
  const expiresAt = new Date(now + RESET_TTL_MS).toISOString();
  const resetsFile = getPasswordResetsFilePath(projectRoot);
  const existing = readJsonArray<PasswordResetRecord>(resetsFile).filter(
    (r) => !r.used && Date.parse(r.expiresAt) > now,
  );
  // Invalidate any previously issued unused tokens for the same user
  const cleaned = existing.map((r) => (r.userId === userId ? { ...r, used: true } : r));
  cleaned.push({
    id: `rst_${crypto.randomBytes(8).toString('hex')}`,
    userId,
    tokenHash: sha256Hex(rawToken),
    createdAt: new Date(now).toISOString(),
    expiresAt,
    used: false,
  });
  writePrivateArray(resetsFile, cleaned);

  const normalizedOrigin = originBase.replace(/\/+$/, '');
  const resetUrl = `${normalizedOrigin}/reset-password?token=${encodeURIComponent(rawToken)}`;
  return { rawToken, resetUrl, expiresAt };
}

async function deliverResetNotification(
  user: UserRecord,
  resetUrl: string,
  expiresAt: string,
): Promise<boolean> {
  const resendKey = process.env.RESEND_API_KEY?.trim();
  if (resendKey) {
    const from = process.env.RESEND_FROM?.trim() || 'Esc <onboarding@resend.dev>';
    const endpoint = process.env.RESEND_API_URL?.trim() || 'https://api.resend.com/emails';
    await postJsonRequest(
      endpoint,
      {
        from,
        to: [user.email],
        subject: 'Reset your Esc account password',
        text: `Hi ${user.name},\n\nReset your Esc password using this one-time link (expires at ${expiresAt}):\n${resetUrl}\n\nIf you did not request this, you can safely ignore this email.`,
      },
      { Authorization: `Bearer ${resendKey}` },
    );
    return true;
  }

  const webhookUrl = process.env.ESC_AUTH_RESET_WEBHOOK_URL?.trim();
  if (webhookUrl) {
    await postJsonRequest(webhookUrl, {
      event: 'auth.password_reset_requested',
      email: user.email,
      name: user.name,
      resetUrl,
      expiresAt,
    });
    return true;
  }

  return false;
}

function issueUserSession(
  userId: string,
  projectRoot: string,
): { sessionToken: string; expiresAt: string } {
  const now = Date.now();
  const sessionToken = `esc_sess_${crypto.randomBytes(32).toString('hex')}`;
  const expiresAt = new Date(now + SESSION_TTL_MS).toISOString();
  const sessionsFile = getSessionsFilePath(projectRoot);
  const existing = readJsonArray<UserSessionRecord>(sessionsFile).filter(
    (s) => !s.revoked && Date.parse(s.expiresAt) > now,
  );
  existing.push({
    id: `sess_${crypto.randomBytes(8).toString('hex')}`,
    userId,
    tokenHash: sha256Hex(sessionToken),
    createdAt: new Date(now).toISOString(),
    expiresAt,
    revoked: false,
  });
  writePrivateArray(sessionsFile, existing);
  return { sessionToken, expiresAt };
}

export function signupUser(
  input: { name: unknown; email: unknown; password: unknown },
  projectRoot: string = process.cwd(),
): { user: PublicUser; sessionToken: string; expiresAt: string } {
  const name = validateName(input.name);
  const email = normalizeEmail(input.email);
  const password = validatePassword(input.password);

  const usersFile = getUsersFilePath(projectRoot);
  const users = readJsonArray<UserRecord>(usersFile);
  if (users.some((u) => u.email === email)) {
    throw new AuthError(409, 'An account with this email already exists');
  }

  // Provision an isolated billing record; session remains non-admin for workspace routes.
  const billingKey = generateKey(`account:${email}`, undefined, projectRoot, 'reader');

  const newUser: UserRecord = {
    id: `usr_${crypto.randomBytes(10).toString('hex')}`,
    name,
    email,
    passwordHash: hashPassword(password),
    billingKeyId: billingKey.metadata.id,
    createdAt: new Date().toISOString(),
  };

  users.push(newUser);
  writePrivateArray(usersFile, users);

  const session = issueUserSession(newUser.id, projectRoot);
  return {
    user: toPublicUser(newUser),
    sessionToken: session.sessionToken,
    expiresAt: session.expiresAt,
  };
}

export function loginUser(
  input: { email: unknown; password: unknown; ip?: string },
  projectRoot: string = process.cwd(),
): { user: PublicUser; sessionToken: string; expiresAt: string } {
  const email = normalizeEmail(input.email);
  if (typeof input.password !== 'string' || !input.password) {
    throw new AuthError(400, 'Password is required');
  }
  const ip = input.ip || 'unknown';
  checkLoginLockout(ip, email);

  const users = readJsonArray<UserRecord>(getUsersFilePath(projectRoot));
  const user = users.find((u) => u.email === email);

  if (!user) {
    verifyPassword(input.password, getDummyPasswordHash());
    recordLoginFailure(ip, email);
    throw new AuthError(401, 'Invalid email or password');
  }

  if (!verifyPassword(input.password, user.passwordHash)) {
    recordLoginFailure(ip, email);
    throw new AuthError(401, 'Invalid email or password');
  }

  clearLoginFailures(ip, email);
  const session = issueUserSession(user.id, projectRoot);
  return {
    user: toPublicUser(user),
    sessionToken: session.sessionToken,
    expiresAt: session.expiresAt,
  };
}

export function authenticateUserSession(
  rawToken: string | undefined,
  projectRoot: string = process.cwd(),
): AuthenticatedAccountSession | null {
  if (!rawToken || !rawToken.startsWith('esc_sess_')) return null;

  const tokenHash = sha256Hex(rawToken);
  const sessions = readJsonArray<UserSessionRecord>(getSessionsFilePath(projectRoot));
  const now = Date.now();

  const match = sessions.find(
    (s) =>
      !s.revoked &&
      Date.parse(s.expiresAt) > now &&
      timingSafeHexEqual(s.tokenHash, tokenHash),
  );
  if (!match) return null;

  const users = readJsonArray<UserRecord>(getUsersFilePath(projectRoot));
  const user = users.find((u) => u.id === match.userId);
  if (!user) return null;

  return {
    user: toPublicUser(user),
    billingKeyId: user.billingKeyId,
    sessionId: match.id,
    expiresAt: match.expiresAt,
  };
}

export function revokeUserSession(
  rawToken: string | undefined,
  projectRoot: string = process.cwd(),
): boolean {
  if (!rawToken || !rawToken.startsWith('esc_sess_')) return false;
  const tokenHash = sha256Hex(rawToken);
  const sessionsFile = getSessionsFilePath(projectRoot);
  const sessions = readJsonArray<UserSessionRecord>(sessionsFile);
  let revokedAny = false;
  const updated = sessions.map((s) => {
    if (!s.revoked && timingSafeHexEqual(s.tokenHash, tokenHash)) {
      revokedAny = true;
      return { ...s, revoked: true };
    }
    return s;
  });
  if (revokedAny) {
    writePrivateArray(sessionsFile, updated);
  }
  return revokedAny;
}

export function issueAccountCliToken(
  session: AuthenticatedAccountSession,
  projectRoot: string = process.cwd(),
): {
  token: string;
  keyId: string;
  prefix: string;
  role: 'operator';
  cliCommand: string;
} {
  const keys = loadKeys(projectRoot);
  const existing = keys.find(
    (k) => k.id === session.billingKeyId && !k.revoked,
  );

  if (existing) {
    const rawKey = `esc_live_${crypto.randomBytes(24).toString('hex')}`;
    const prefix = `${rawKey.slice(0, 14)}...`;
    existing.hash = hashToken(rawKey);
    existing.prefix = prefix;
    existing.role = 'operator';
    saveKeys(keys, projectRoot);
    return {
      token: rawKey,
      keyId: existing.id,
      prefix,
      role: 'operator',
      cliCommand: `esc api set ${rawKey}`,
    };
  }

  const created = generateKey(
    `account:${session.user.email}`,
    undefined,
    projectRoot,
    'operator',
  );
  const usersFile = getUsersFilePath(projectRoot);
  const users = readJsonArray<UserRecord>(usersFile);
  const updatedUsers = users.map((u) =>
    u.id === session.user.id
      ? { ...u, billingKeyId: created.metadata.id }
      : u,
  );
  writePrivateArray(usersFile, updatedUsers);

  return {
    token: created.key,
    keyId: created.metadata.id,
    prefix: created.metadata.prefix,
    role: 'operator',
    cliCommand: `esc api set ${created.key}`,
  };
}

export async function requestPasswordReset(
  input: { email: unknown; ip?: string; originBase: string },
  projectRoot: string = process.cwd(),
): Promise<{ ok: true; deliveryConfigured: boolean; message: string }> {
  const email = normalizeEmail(input.email);
  const ip = input.ip || 'unknown';
  checkResetRateLimit(ip, email);

  const users = readJsonArray<UserRecord>(getUsersFilePath(projectRoot));
  const user = users.find((u) => u.email === email);
  const deliveryConfigured = getResetDeliveryMode() !== 'none';

  if (user && deliveryConfigured) {
    const { resetUrl, expiresAt } = createResetTokenRecord(user.id, input.originBase, projectRoot);
    try {
      await deliverResetNotification(user, resetUrl, expiresAt);
    } catch {
      throw new AuthError(502, 'Unable to send password reset email. Try again later or contact your administrator.');
    }
  }

  return {
    ok: true,
    deliveryConfigured,
    message: deliveryConfigured
      ? 'If an account matches that email, password reset instructions have been sent.'
      : 'Email delivery is not configured on this server. Ask your administrator to run: esc auth reset-password <email>',
  };
}

export function resetPasswordWithToken(
  input: { token: unknown; newPassword: unknown },
  projectRoot: string = process.cwd(),
): { ok: true } {
  if (typeof input.token !== 'string' || !input.token.startsWith('esc_rst_')) {
    throw new AuthError(400, 'Reset link is invalid or has expired');
  }
  const newPassword = validatePassword(input.newPassword);
  const tokenHash = sha256Hex(input.token.trim());
  const now = Date.now();

  const resetsFile = getPasswordResetsFilePath(projectRoot);
  const resets = readJsonArray<PasswordResetRecord>(resetsFile);
  const match = resets.find(
    (r) =>
      !r.used &&
      Date.parse(r.expiresAt) > now &&
      timingSafeHexEqual(r.tokenHash, tokenHash),
  );
  if (!match) {
    throw new AuthError(400, 'Reset link is invalid or has expired');
  }

  const usersFile = getUsersFilePath(projectRoot);
  const users = readJsonArray<UserRecord>(usersFile);
  const userExists = users.some((u) => u.id === match.userId);
  if (!userExists) {
    throw new AuthError(400, 'Reset link is invalid or has expired');
  }

  const nextHash = hashPassword(newPassword);
  const updatedUsers = users.map((u) =>
    u.id === match.userId ? { ...u, passwordHash: nextHash } : u,
  );
  writePrivateArray(usersFile, updatedUsers);

  const updatedResets = resets.map((r) =>
    r.userId === match.userId ? { ...r, used: true } : r,
  );
  writePrivateArray(resetsFile, updatedResets);

  revokeAllUserSessions(match.userId, projectRoot);
  return { ok: true };
}

export function changeUserPassword(
  userId: string,
  input: { currentPassword: unknown; newPassword: unknown; keepSessionId?: string },
  projectRoot: string = process.cwd(),
): { ok: true } {
  if (typeof input.currentPassword !== 'string' || !input.currentPassword) {
    throw new AuthError(400, 'Current password is required');
  }
  const newPassword = validatePassword(input.newPassword);
  const usersFile = getUsersFilePath(projectRoot);
  const users = readJsonArray<UserRecord>(usersFile);
  const user = users.find((u) => u.id === userId);
  if (!user || !verifyPassword(input.currentPassword, user.passwordHash)) {
    throw new AuthError(401, 'Current password is incorrect');
  }

  const nextHash = hashPassword(newPassword);
  const updatedUsers = users.map((u) =>
    u.id === userId ? { ...u, passwordHash: nextHash } : u,
  );
  writePrivateArray(usersFile, updatedUsers);
  revokeAllUserSessions(userId, projectRoot, input.keepSessionId);
  return { ok: true };
}

export function issuePasswordResetForCli(
  rawEmail: unknown,
  originBase: string = 'http://127.0.0.1:3100',
  projectRoot: string = process.cwd(),
): { email: string; resetUrl: string; token: string; expiresAt: string } {
  const email = normalizeEmail(rawEmail);
  const users = readJsonArray<UserRecord>(getUsersFilePath(projectRoot));
  const user = users.find((u) => u.email === email);
  if (!user) {
    throw new AuthError(404, `No local account found for ${email}`);
  }
  const { rawToken, resetUrl, expiresAt } = createResetTokenRecord(user.id, originBase, projectRoot);
  return { email: user.email, resetUrl, token: rawToken, expiresAt };
}

export function setUserPasswordForCli(
  rawEmail: unknown,
  newPassword: unknown,
  projectRoot: string = process.cwd(),
): { email: string } {
  const email = normalizeEmail(rawEmail);
  const validated = validatePassword(newPassword);
  const usersFile = getUsersFilePath(projectRoot);
  const users = readJsonArray<UserRecord>(usersFile);
  const user = users.find((u) => u.email === email);
  if (!user) {
    throw new AuthError(404, `No local account found for ${email}`);
  }
  const nextHash = hashPassword(validated);
  const updatedUsers = users.map((u) =>
    u.id === user.id ? { ...u, passwordHash: nextHash } : u,
  );
  writePrivateArray(usersFile, updatedUsers);
  revokeAllUserSessions(user.id, projectRoot);
  return { email: user.email };
}

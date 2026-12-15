import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { atomicWritePrivateFile } from '../atomic-file';
import { generateKey } from '../commands/key';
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
const LOCKOUT_WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 5;

// Precomputed dummy scrypt hash to prevent email-enumeration timing leaks
const DUMMY_PASSWORD_HASH = hashPassword('esc-timing-dummy-secret-99');

const failedAttempts = new Map<string, number[]>();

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
    verifyPassword(input.password, DUMMY_PASSWORD_HASH);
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

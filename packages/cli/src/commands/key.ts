import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { BillingInfo, getDefaultBillingInfo } from '../billing/types';
import { workspacePath } from '../workspace-boundary';
import { atomicWritePrivateFile } from '../atomic-file';
import { withFileLock } from '@esc/dictionary';

export type KeyRole = 'reader' | 'operator' | 'admin';

export function isKeyRole(value: unknown): value is KeyRole {
  return value === 'reader' || value === 'operator' || value === 'admin';
}

// Legacy credentials retain agent access, never administrative privileges.
export function keyRole(key: KeyMetadata): KeyRole {
  return key.role === undefined
    ? 'operator'
    : isKeyRole(key.role)
      ? key.role
      : 'reader';
}

export interface KeyMetadata {
  id: string;
  name: string;
  prefix: string;
  hash: string;
  createdAt: string;
  expiresAt: string | null;
  revoked: boolean;
  role?: KeyRole;
  billing?: BillingInfo;
}

/** Accounts that sign up themselves get keys with this name. They reach only their own plan and usage. */
export const CUSTOMER_KEY_PREFIX = 'account:';

export function isCustomerKey(key: Pick<KeyMetadata, 'name'>): boolean {
  return key.name.startsWith(CUSTOMER_KEY_PREFIX);
}

/** The saved keys can't be read. Nothing may be written until someone restores them. */
export class KeyStoreError extends Error {
  constructor() {
    super(
      'The saved keys file (.esc/keys.json) is damaged. Restore it from a backup. To start again without the old keys and plans, move it out of the .esc folder.',
    );
    this.name = 'KeyStoreError';
  }
}

/** Runs a read-change-write cycle on the saved keys. Must not be nested. */
export function withKeysLock<T>(projectRoot: string, fn: () => T): T {
  const escDir = workspacePath(projectRoot, '.esc');
  if (!fs.existsSync(escDir)) fs.mkdirSync(escDir, { recursive: true });
  // Joined, not resolved: another program may remove the lock while its path is being checked
  return withFileLock(path.join(escDir, 'keys.lock'), fn, { waitMs: 10_000 });
}

function getKeysFilePath(projectRoot: string = process.cwd()): string {
  const dir = workspacePath(projectRoot, '.esc');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return workspacePath(projectRoot, path.join(dir, 'keys.json'));
}

/**
 * Reads the key file as saved. A damaged file stops the caller: treating it as empty would let the
 * next save replace every key and paid plan.
 */
function readKeyFile(projectRoot: string): unknown[] {
  const file = getKeysFilePath(projectRoot);
  if (!fs.existsSync(file)) return [];
  const raw = fs.readFileSync(file, 'utf-8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // Parser messages can quote key data, so they are not passed on
    throw new KeyStoreError();
  }
  if (!Array.isArray(parsed)) throw new KeyStoreError();
  return parsed;
}

function isUsableRecord(key: any): key is KeyMetadata {
  if (!key || typeof key !== 'object') return false;
  return (
    typeof key.id === 'string' &&
    typeof key.name === 'string' &&
    typeof key.hash === 'string' &&
    /^[a-f0-9]{64}$/i.test(key.hash) &&
    typeof key.revoked === 'boolean' &&
    (key.role === undefined || isKeyRole(key.role)) &&
    (key.expiresAt === null ||
      (typeof key.expiresAt === 'string' &&
        Number.isFinite(Date.parse(key.expiresAt))))
  );
}

export function loadKeys(projectRoot: string = process.cwd()): KeyMetadata[] {
  return readKeyFile(projectRoot).filter(isUsableRecord);
}

/** Replaces the saved keys. Records that can't be used are kept as they are, so they can be repaired. */
export function saveKeys(
  keys: KeyMetadata[],
  projectRoot: string = process.cwd(),
): void {
  const file = getKeysFilePath(projectRoot);
  const unusable = readKeyFile(projectRoot).filter(
    (record) => record && !isUsableRecord(record),
  );
  atomicWritePrivateFile(file, JSON.stringify([...keys, ...unusable], null, 2));
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    // Windows does not support POSIX permissions; ignore.
  }
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function timingSafeHexEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, 'hex');
  const right = Buffer.from(b, 'hex');
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

export function generateKey(
  name = 'AI Connector',
  expiresInDays?: number,
  projectRoot: string = process.cwd(),
  role: KeyRole = 'operator',
): { key: string; metadata: KeyMetadata } {
  if (!isKeyRole(role))
    throw new Error('Invalid key role: expected reader, operator, or admin');
  if (
    expiresInDays !== undefined &&
    (!Number.isFinite(expiresInDays) ||
      expiresInDays <= 0 ||
      expiresInDays > 36500)
  ) {
    throw new Error('Key expiry must be between 0 and 36500 days');
  }
  const randomBytes = crypto.randomBytes(24).toString('hex');
  const secretKey = `esc_live_${randomBytes}`;
  const id = `key-${crypto.randomBytes(4).toString('hex')}`;
  const prefix = secretKey.substring(0, 15) + '...';
  const hash = hashToken(secretKey);

  const now = new Date();
  let expiresAt: string | null = null;
  if (expiresInDays && expiresInDays > 0) {
    const exp = new Date(now.getTime() + expiresInDays * 24 * 60 * 60 * 1000);
    expiresAt = exp.toISOString();
  }

  const metadata: KeyMetadata = {
    id,
    name,
    prefix,
    hash,
    createdAt: now.toISOString(),
    expiresAt,
    revoked: false,
    role,
    billing: getDefaultBillingInfo('free'),
  };

  withKeysLock(projectRoot, () =>
    saveKeys([...loadKeys(projectRoot), metadata], projectRoot),
  );

  return { key: secretKey, metadata };
}

export function findKeyByToken(
  token: string,
  projectRoot: string = process.cwd(),
): KeyMetadata | null {
  if (!token || !token.startsWith('esc_live_')) return null;
  const tokenHash = hashToken(token);
  const keys = loadKeys(projectRoot);
  let match: KeyMetadata | null = null;

  for (const key of keys) {
    if (key.revoked) continue;
    const equal = timingSafeHexEqual(key.hash, tokenHash);
    if (!equal || match) continue;

    if (key.expiresAt) {
      const exp = new Date(key.expiresAt).getTime();
      if (!Number.isFinite(exp) || Date.now() >= exp) continue;
    }

    match = key;
  }

  return match;
}

export function validateKey(
  token: string,
  projectRoot: string = process.cwd(),
): boolean {
  return findKeyByToken(token, projectRoot) !== null;
}

export function revokeKey(
  keyId: string,
  projectRoot: string = process.cwd(),
): boolean {
  return withKeysLock(projectRoot, () => {
    const keys = loadKeys(projectRoot);
    const target = keys.find((k) => k.id === keyId);
    if (!target) return false;
    target.revoked = true;
    saveKeys(keys, projectRoot);
    return true;
  });
}

export async function cmdKey(
  args: string[],
  options: { name?: string; role?: string } = {},
): Promise<void> {
  const sub = args[0];

  switch (sub) {
    case 'generate': {
      const nameIndex = args.indexOf('--name');
      const name =
        options.name ??
        (nameIndex !== -1 && args[nameIndex + 1]
          ? args[nameIndex + 1]
          : 'AI Chatbot Connector');
      const roleIndex = args.indexOf('--role');
      const role =
        options.role ?? (roleIndex === -1 ? 'operator' : args[roleIndex + 1]);
      if (!isKeyRole(role))
        throw new Error(
          'Invalid key role: expected reader, operator, or admin',
        );
      const { key, metadata } = generateKey(
        name,
        undefined,
        process.cwd(),
        role,
      );

      console.log(`\n=== Esc MCP API Connector Key Generated ===`);
      console.log(`Key Name:    ${metadata.name}`);
      console.log(`Key ID:      ${metadata.id}`);
      console.log(`Role:        ${keyRole(metadata)}`);
      console.log(`Created:     ${metadata.createdAt}`);
      console.log(`\nSecret Key:  ${key}`);
      console.log(
        `\n⚠️  Copy this key now. It will not be displayed again in plain text.`,
      );
      console.log(
        `Use in Claude or Chatbot config with 'Authorization: Bearer <key>'.\n`,
      );
      break;
    }

    case 'list': {
      const keys = loadKeys();
      console.log(`\n=== Active Esc MCP Connector Keys (${keys.length}) ===`);
      if (keys.length === 0) {
        console.log(
          'No keys generated yet. Run: esc key generate --name "Claude"',
        );
        return;
      }

      for (const k of keys) {
        const status = k.revoked ? 'REVOKED' : 'ACTIVE';
        console.log(
          `- [${k.id}] ${k.name} | Role: ${keyRole(k)} | Prefix: ${k.prefix} | Status: ${status} | Created: ${k.createdAt}`,
        );
      }
      console.log('');
      break;
    }

    case 'revoke': {
      const keyId = args[1];
      if (!keyId) {
        console.error('Usage: esc key revoke <keyId>');
        process.exit(1);
      }
      const success = revokeKey(keyId);
      if (success) {
        console.log(`[esc key] Key ${keyId} successfully revoked.`);
      } else {
        console.error(`[esc key] Key ${keyId} not found.`);
        process.exit(1);
      }
      break;
    }

    default:
      console.log('Esc MCP Key Management:');
      console.log(
        '  esc key generate [--name <name>] [--role reader|operator|admin]',
      );
      console.log(
        '  esc key list                       List all connector keys',
      );
      console.log('  esc key revoke <keyId>             Revoke an active key');
  }
}

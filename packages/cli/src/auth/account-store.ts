import * as fs from 'fs';
import * as path from 'path';
import type { Pool, PoolClient, PoolConfig } from 'pg';
import { atomicWritePrivateFile } from '../atomic-file';
import { workspacePath } from '../workspace-boundary';
import { AuthError } from './users';

/**
 * Keeps accounts, sign-ins, keys, plans and payments in Postgres, for servers whose disk does not
 * last. The files in .esc stay the working copy that the rest of the server reads and changes.
 * Every request first takes over newer data from the database, and is answered only once its own
 * changes are saved there. If saving fails, the changes are undone and the caller is told to retry.
 */

const STATE_FILES = [
  'keys.json',
  'users.json',
  'sessions.json',
  'password-resets.json',
  'processed-webhooks.json',
];
const USAGE_FOLDER = 'usage-batches';
const USAGE_FILE = /^usage-batches\/[\w-]{1,80}\.json$/;
const HISTORY_FILE = 'billing-audit.jsonl';
/** Usage lines read back when a server starts. Older lines stay in the database. */
const HISTORY_LINES = 5000;

const SETUP_LOCK = 'esc-account-store';
const SETUP_SQL = `
  create table if not exists esc_accounts (
    name text primary key,
    content text not null,
    version bigint not null default 1,
    updated_at timestamptz not null default now()
  );
  create table if not exists esc_billing_history (
    id bigint generated always as identity primary key,
    entry text not null
  );`;

interface SavedFile {
  content: string;
  version: string;
  /** Changes whenever the local file is replaced. */
  mark: string;
}

/** The change was not saved, or the saved data can't be reached. */
export class AccountStoreError extends AuthError {
  constructor() {
    super(503, 'Accounts are unavailable right now. Please try again in a moment.', 5);
    this.name = 'AccountStoreError';
  }
}

function connectionSettings(rawUrl: string | undefined): PoolConfig {
  const value = rawUrl?.trim();
  if (!value) throw new Error('ESC_ACCOUNT_STORE=postgres needs a database address in DATABASE_URL.');
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    // The parser's message quotes the address, which holds a password
    throw new Error('DATABASE_URL is not a valid database address.');
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new Error('DATABASE_URL must start with postgresql://');
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  return {
    connectionString: value,
    // Without a setting of its own, the address would be used unencrypted
    ...(!local && !url.searchParams.has('sslmode') && { ssl: true }),
  };
}

/** Opens the store named by ESC_ACCOUNT_STORE, or returns null when accounts are kept in files only. */
export async function openAccountStore(projectRoot: string): Promise<AccountStore | null> {
  const kind = process.env.ESC_ACCOUNT_STORE?.trim().toLowerCase() || 'files';
  if (kind === 'files') return null;
  if (kind !== 'postgres') throw new Error('ESC_ACCOUNT_STORE must be "files" or "postgres".');
  const settings = connectionSettings(process.env.DATABASE_URL);
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({
    ...settings,
    max: 1, // Saves run one at a time
    connectionTimeoutMillis: 10_000,
    query_timeout: 15_000,
    idleTimeoutMillis: 30_000,
  });
  // An idle connection closed by the database is replaced on next use
  pool.on('error', (error) => console.error(`[esc accounts] Database connection closed: ${error.message}`));
  const store = new AccountStore(projectRoot, pool);
  try {
    await store.start();
  } catch (error) {
    await pool.end();
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Accounts could not be loaded from the database: ${reason}`);
  }
  return store;
}

export class AccountStore {
  private readonly saved = new Map<string, SavedFile>();
  private historyBytes = 0;
  private undone = 0;
  private running: Promise<void> = Promise.resolve();
  private waiting: Promise<void> | null = null;
  private closing?: Promise<void>;

  constructor(
    private readonly projectRoot: string,
    private readonly pool: Pool,
  ) {}

  async start(): Promise<void> {
    fs.mkdirSync(this.file(USAGE_FOLDER), { recursive: true });
    await this.withClient(async (client) => {
      await client.query('begin');
      // Two servers may start together during a deployment
      await client.query('select pg_advisory_xact_lock(hashtext($1))', [SETUP_LOCK]);
      await client.query(SETUP_SQL);
      await client.query('commit');
      const { rows } = await client.query('select 1 from esc_accounts limit 1');
      if (rows.length > 0) await this.load(client);
    });
    // An empty database takes over the accounts already in the files
    await this.sync();
  }

  /** Takes over changes saved by another server. Pass the result to `save`. */
  async refresh(): Promise<number> {
    await this.sync();
    return this.undone;
  }

  /** Resolves once everything changed since `refresh` is in the database. */
  async save(since: number): Promise<void> {
    if (this.undone === since && this.hasChanges()) await this.sync();
    if (this.undone !== since) throw new AccountStoreError();
  }

  close(): Promise<void> {
    this.closing ??= this.finish();
    return this.closing;
  }

  private async finish(): Promise<void> {
    try {
      await this.running.catch(() => undefined);
      if (this.hasChanges()) await this.sync();
    } catch {
      // Reported by sync; the callers were told their change was not saved
    } finally {
      await this.pool.end();
    }
  }

  /** Callers that arrive before a sync begins share it: it includes everything they changed. */
  private sync(): Promise<void> {
    this.waiting ??= this.running
      .catch(() => undefined)
      .then(() => {
        this.waiting = null;
        this.running = this.syncNow();
        return this.running;
      });
    return this.waiting;
  }

  private async syncNow(): Promise<void> {
    try {
      await this.withClient(async (client) => {
        const changes = this.changedFiles();
        const history = this.newHistory();
        if (changes.size === 0 && !history) {
          if (await this.isOutdated(client)) await this.load(client);
          return;
        }

        await client.query('begin');
        await client.query('lock table esc_accounts in share row exclusive mode');
        if (await this.isOutdated(client)) {
          await client.query('rollback');
          this.undo();
          await this.load(client);
          throw new Error('another server changed the accounts first');
        }
        const versions = new Map<string, string>();
        for (const [name, { content }] of changes) {
          const { rows } = await client.query<{ version: string }>(
            `insert into esc_accounts (name, content) values ($1, $2)
             on conflict (name) do update
               set content = excluded.content, version = esc_accounts.version + 1, updated_at = now()
             returning version`,
            [name, content],
          );
          versions.set(name, rows[0].version);
        }
        if (history) {
          await client.query(
            `insert into esc_billing_history (entry)
             select line from unnest($1::text[]) with ordinality as added(line, position) order by position`,
            [history.lines],
          );
        }
        await client.query('commit');
        for (const [name, change] of changes) {
          this.saved.set(name, { ...change, version: versions.get(name)! });
        }
        if (history) this.historyBytes = history.end;
      });
    } catch (error) {
      this.undo();
      console.error(`[esc accounts] Not saved: ${error instanceof Error ? error.message : String(error)}`);
      throw new AccountStoreError();
    }
  }

  private async withClient(work: (client: PoolClient) => Promise<void>): Promise<void> {
    const client = await this.pool.connect();
    // A connection lost between two queries fails the next query. Unheard, it would end the server.
    const lost = () => undefined;
    client.on('error', lost);
    try {
      await work(client);
      client.off('error', lost);
      client.release();
    } catch (error) {
      // The connection may be in the middle of a transaction, so it is not used again
      client.release(true);
      throw error;
    }
  }

  private async isOutdated(client: PoolClient): Promise<boolean> {
    const { rows } = await client.query<{ name: string; version: string }>(
      'select name, version from esc_accounts',
    );
    return rows.length !== this.saved.size || rows.some((row) => this.saved.get(row.name)?.version !== row.version);
  }

  /** Replaces the local files with what the database holds. */
  private async load(client: PoolClient): Promise<void> {
    const files = await client.query<{ name: string; content: string; version: string }>(
      'select name, content, version from esc_accounts',
    );
    const history = await client.query<{ entry: string }>(
      `select entry from (
         select id, entry from esc_billing_history order by id desc limit ${HISTORY_LINES}
       ) as latest order by id`,
    );
    const unknown = files.rows.find((row) => !STATE_FILES.includes(row.name) && !USAGE_FILE.test(row.name));
    if (unknown) throw new Error('the database holds a record this version of Esc does not know');

    // A request may have changed a file while the database was answering
    if (this.saved.size > 0) this.undo();
    for (const { name, content, version } of files.rows) {
      atomicWritePrivateFile(this.file(name), content);
      this.saved.set(name, { content, version, mark: this.markOf(name)! });
    }
    const lines = history.rows.map((row) => `${row.entry}\n`).join('');
    atomicWritePrivateFile(this.file(HISTORY_FILE), lines);
    this.historyBytes = Buffer.byteLength(lines);
  }

  /** Puts back the last saved version of every file changed since. */
  private undo(): void {
    let changed = false;
    for (const name of this.localNames()) {
      const saved = this.saved.get(name);
      if (saved && saved.mark === this.markOf(name)) continue;
      changed = true;
      if (saved) {
        atomicWritePrivateFile(this.file(name), saved.content);
        saved.mark = this.markOf(name)!;
      } else {
        fs.unlinkSync(this.file(name));
      }
    }
    if (this.historySize() > this.historyBytes) {
      changed = true;
      fs.truncateSync(this.file(HISTORY_FILE), this.historyBytes);
    }
    if (changed) this.undone++;
  }

  private hasChanges(): boolean {
    return (
      this.historySize() > this.historyBytes ||
      this.localNames().some((name) => this.saved.get(name)?.mark !== this.markOf(name))
    );
  }

  private changedFiles(): Map<string, { content: string; mark: string }> {
    const changes = new Map<string, { content: string; mark: string }>();
    for (const name of this.localNames()) {
      const mark = this.markOf(name);
      if (this.saved.get(name)?.mark === mark) continue;
      if (!mark) throw new Error(`${name} is missing`);
      const content = fs.readFileSync(this.file(name), 'utf-8');
      try {
        JSON.parse(content);
      } catch {
        // Never replace good data with a damaged file
        throw new Error(`${name} is damaged`);
      }
      changes.set(name, { content, mark });
    }
    return changes;
  }

  private newHistory(): { lines: string[]; end: number } | null {
    if (this.historySize() <= this.historyBytes) return null;
    const bytes = fs.readFileSync(this.file(HISTORY_FILE));
    const lines = bytes.subarray(this.historyBytes).toString('utf-8').split('\n').filter(Boolean);
    return { lines, end: bytes.length };
  }

  private historySize(): number {
    return fs.statSync(this.file(HISTORY_FILE), { throwIfNoEntry: false })?.size ?? 0;
  }

  /** Every state file that exists here or was saved before. */
  private localNames(): string[] {
    const present = STATE_FILES.filter((name) => fs.existsSync(this.file(name)));
    const usage = fs
      .readdirSync(this.file(USAGE_FOLDER))
      .map((name) => `${USAGE_FOLDER}/${name}`)
      .filter((name) => USAGE_FILE.test(name));
    return [...new Set([...this.saved.keys(), ...present, ...usage])];
  }

  private markOf(name: string): string | undefined {
    const stat = fs.statSync(this.file(name), { bigint: true, throwIfNoEntry: false });
    return stat && `${stat.ino}:${stat.mtimeNs}:${stat.size}`;
  }

  private file(name: string): string {
    return workspacePath(this.projectRoot, path.join('.esc', name));
  }
}

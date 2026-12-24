import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { openAccountStore } from '../auth/account-store';
import {
  AuthError,
  deleteAccountForCli,
  issuePasswordResetForCli,
  setUserPasswordForCli,
} from '../auth/users';
import { badge, c } from '../interface/terminal';
import { resolveConfiguredOrigins } from './serve';

export interface AuthCommandOptions {
  'set-password'?: string;
  password?: string;
  url?: string;
  yes?: boolean;
}

const usesDatabase = () => process.env.ESC_ACCOUNT_STORE?.trim().toLowerCase() === 'postgres';

/** Runs a change on this server's accounts, or on the live database when ESC_ACCOUNT_STORE=postgres. */
async function changeAccounts<T>(projectRoot: string, change: (root: string) => T): Promise<T> {
  if (!usesDatabase()) return change(projectRoot);
  // An empty folder, so accounts from this computer's project are never mixed into the live ones
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-accounts-'));
  try {
    const store = await openAccountStore(root);
    if (!store) throw new Error('The account database could not be opened.');
    try {
      const since = await store.refresh();
      const result = change(root);
      await store.save(since);
      return result;
    } finally {
      await store.close();
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

export async function cmdAuth(
  args: string[],
  options: AuthCommandOptions = {},
  projectRoot: string = process.cwd(),
): Promise<void> {
  const [sub, email] = args;

  if (sub !== 'reset-password' && sub !== 'delete-account') {
    console.log(`\nUsage: esc auth <subcommand>`);
    console.log(`Subcommands:`);
    console.log(`  reset-password <email> [--set-password <pwd>] [--url <origin>]  Issue reset link or set password`);
    console.log(`  delete-account <email> --yes                                    Delete an account for good\n`);
    return;
  }

  if (!email) {
    console.error(`${badge('fail')} Error: Account email is required.`);
    const rest = sub === 'delete-account' ? '--yes' : '[--set-password <newPassword>] [--url <origin>]';
    console.log(`Usage: ${c.cyan(`esc auth ${sub} <email> ${rest}`)}\n`);
    process.exit(1);
  }

  try {
    if (sub === 'delete-account') {
      if (!options.yes) {
        throw new Error(`This deletes ${email} and any paid time left. It can't be undone. Add --yes to go ahead.`);
      }
      const deleted = await changeAccounts(projectRoot, (root) => deleteAccountForCli(email, root));
      console.log(`\n${badge('pass')} ${c.bold('Account deleted')}`);
      console.log(`  Email:    ${c.cyan(deleted.email)}\n`);
      return;
    }

    const directPassword = options['set-password'] || options.password;
    if (directPassword) {
      const result = await changeAccounts(projectRoot, (root) => setUserPasswordForCli(email, directPassword, root));
      console.log(`\n${badge('pass')} ${c.bold('Account Password Updated')}`);
      console.log(`  Email:    ${c.cyan(result.email)}`);
      console.log(`  Sessions: ${c.dim('All prior web sessions have been revoked')}\n`);
      return;
    }

    const origin = options.url || resolveConfiguredOrigins().primaryOrigin;
    if (!origin && usesDatabase()) {
      throw new Error('Add your website address so the link works, for example: --url https://esc.example.com');
    }
    const issued = await changeAccounts(projectRoot, (root) =>
      issuePasswordResetForCli(email, origin || 'http://127.0.0.1:3100', root),
    );
    console.log(`\n${badge('pass')} ${c.bold('One-Time Password Reset Link Issued (15 min expiry)')}`);
    console.log(`  Email:      ${c.cyan(issued.email)}`);
    console.log(`  Expires At: ${c.dim(issued.expiresAt)}`);
    console.log(`  Reset URL:  ${c.underline(c.brightCyan(issued.resetUrl))}`);
    console.log(`  Token:      ${c.dim(issued.token)}\n`);
  } catch (err) {
    const msg = err instanceof AuthError ? err.message : err instanceof Error ? err.message : String(err);
    console.error(`${badge('fail')} ${msg}`);
    process.exit(1);
  }
}

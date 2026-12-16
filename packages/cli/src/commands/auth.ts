import {
  AuthError,
  issuePasswordResetForCli,
  setUserPasswordForCli,
} from '../auth/users';
import { badge, c } from '../interface/terminal';
import { resolveConfiguredOrigins } from './serve';

export interface AuthCommandOptions {
  'set-password'?: string;
  password?: string;
  url?: string;
}

export async function cmdAuth(
  args: string[],
  options: AuthCommandOptions = {},
  projectRoot: string = process.cwd(),
): Promise<void> {
  const sub = args[0];

  if (sub === 'reset-password') {
    const email = args[1];
    if (!email) {
      console.error(`${badge('fail')} Error: Account email is required.`);
      console.log(`Usage: ${c.cyan('esc auth reset-password <email> [--set-password <newPassword>] [--url <origin>]')}\n`);
      process.exit(1);
    }

    const directPassword = options['set-password'] || options.password;
    try {
      if (directPassword) {
        const result = setUserPasswordForCli(email, directPassword, projectRoot);
        console.log(`\n${badge('pass')} ${c.bold('Account Password Updated')}`);
        console.log(`  Email:    ${c.cyan(result.email)}`);
        console.log(`  Sessions: ${c.dim('All prior web sessions have been revoked')}\n`);
        return;
      }

      const originBase =
        options.url ||
        resolveConfiguredOrigins().primaryOrigin ||
        'http://127.0.0.1:3100';
      const issued = issuePasswordResetForCli(email, originBase, projectRoot);
      console.log(`\n${badge('pass')} ${c.bold('One-Time Password Reset Link Issued (15 min expiry)')}`);
      console.log(`  Email:      ${c.cyan(issued.email)}`);
      console.log(`  Expires At: ${c.dim(issued.expiresAt)}`);
      console.log(`  Reset URL:  ${c.underline(c.brightCyan(issued.resetUrl))}`);
      console.log(`  Token:      ${c.dim(issued.token)}\n`);
      return;
    } catch (err) {
      const msg = err instanceof AuthError ? err.message : (err instanceof Error ? err.message : String(err));
      console.error(`${badge('fail')} ${msg}`);
      process.exit(1);
    }
  }

  console.log(`\nUsage: esc auth <subcommand>`);
  console.log(`Subcommands:`);
  console.log(`  reset-password <email> [--set-password <pwd>] [--url <origin>]  Issue reset link or set password\n`);
}

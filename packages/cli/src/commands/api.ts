/**
 * Esc API Key Configuration & Management
 * Supports: esc api set <key>, esc api generate, esc api get, esc api verify, esc api revoke
 */

import { loadConfig, saveConfig } from '../config';
import {
  generateKey,
  loadKeys,
  saveKeys,
  withKeysLock,
  hashToken,
  findKeyByToken,
  validateKey,
  revokeKey,
  KeyMetadata,
  isKeyRole,
} from './key';
import { BILLING_PLANS, getDefaultBillingInfo } from '../billing/types';
import { c, badge, table } from '../interface/terminal';
import {
  accountServer,
  connectAccount,
  connectedKey,
  disconnectAccount,
  isAccountKey,
  planFor,
  syncAccount,
  type PlanView,
} from '../account/client';

export interface ApiCommandOptions {
  name?: string;
  requireAuth?: boolean;
  role?: string;
}

function maskKey(key: string): string {
  if (key.length <= 16) return '****';
  return `${key.slice(0, 12)}...${key.slice(-4)}`;
}

/** The name given to keys that were set here but created somewhere else. */
const OUTSIDE_KEY_NAME = 'Configured Developer Key';

function addProjectKey(key: string, name: string | undefined, projectRoot: string): KeyMetadata {
  const meta: KeyMetadata = {
    id: `key-${Date.now().toString(36)}`,
    name: name || OUTSIDE_KEY_NAME,
    prefix: key.slice(0, 15) + '...',
    hash: hashToken(key),
    createdAt: new Date().toISOString(),
    expiresAt: null,
    revoked: false,
    role: 'operator',
    billing: getDefaultBillingInfo('free'),
  };
  withKeysLock(projectRoot, () => saveKeys([...loadKeys(projectRoot), meta], projectRoot));
  return meta;
}

/** Saves the key in .esc/config.json and requires a key from now on. */
function useProjectKey(key: string, projectRoot: string): void {
  saveConfig({ apiKey: key, requireApiKey: true }, projectRoot);
}

/** The plan and what is left of it, in the same words everywhere. */
export function printPlan(plan: PlanView): void {
  console.log(`  Plan:           ${c.bold(BILLING_PLANS[plan.tier].name)}`);
  console.log(
    `  Actions left:   ${plan.remaining.toLocaleString()} of ${plan.quota.toLocaleString()}`,
  );
}

export async function cmdApi(
  args: string[],
  options: ApiCommandOptions = {},
  projectRoot: string = process.cwd(),
): Promise<void> {
  const sub = args[0];

  switch (sub) {
    case 'set': {
      const candidateKey = args[1]?.trim();
      if (!candidateKey) {
        console.error(`${badge('fail')} Error: API key required.`);
        console.log(`\nUsage: ${c.cyan('esc api set <api-key>')}`);
        console.log(
          `Example: ${c.cyan('esc api set esc_live_8f3a2b1c9d8e7f6a5b4c3d2e1')}\n`,
        );
        process.exit(1);
      }

      // Ensure key format is valid and matches findKeyByToken('esc_live_...')
      if (!candidateKey.startsWith('esc_live_') || candidateKey.length < 24) {
        console.error(
          `${badge('fail')} Error: Invalid API key format. Expected 'esc_live_' prefix and at least 24 characters.`,
        );
        process.exit(1);
      }

      const server = accountServer();
      if (server) {
        console.log(`Checking your key with ${server} ...`);
        // Generous, because a sleeping server can take most of a minute to wake
        const result = await connectAccount(candidateKey, 60_000);
        if (result === 'ok') {
          const plan = planFor(candidateKey);
          console.log(`\n${badge('pass')} ${c.bold('Connected to your Esc account')}`);
          if (plan.notice) console.log(`  ${plan.notice}`);
          else printPlan(plan);
          console.log(`  Works in every project on this computer.`);
          const config = loadConfig({}, projectRoot);
          if (config.requireApiKey && config.apiKey && config.apiKey !== candidateKey) {
            const projectKey = findKeyByToken(config.apiKey, projectRoot);
            if (!projectKey || projectKey.name === OUTSIDE_KEY_NAME) {
              // An earlier account key, saved here before computers could connect: replace it
              if (!findKeyByToken(candidateKey, projectRoot)) {
                addProjectKey(candidateKey, undefined, projectRoot);
              }
              useProjectKey(candidateKey, projectRoot);
            } else {
              console.log(`  This project has its own key, so its own limits still apply here.`);
            }
          }
          console.log('');
          break;
        }
        // A key made in this project keeps working without an account
        if (!findKeyByToken(candidateKey, projectRoot)) {
          console.error(
            result === 'rejected'
              ? `${badge('fail')} Esc doesn't recognize this key. Create a new one at ${server}/usage`
              : `${badge('fail')} Couldn't reach ${server}. Nothing was changed. Check your connection and try again.`,
          );
          process.exit(1);
        }
      }

      // Check if key already exists in .esc/keys.json; if not, register it without duplicates
      const keys = loadKeys(projectRoot);
      const hash = hashToken(candidateKey);
      let existing = findKeyByToken(candidateKey, projectRoot);

      if (!existing && keys.some((k) => k.hash === hash)) {
        throw new Error(
          'This API key has been revoked or has expired. Use another key, or create one with: esc api generate',
        );
      }

      existing ??= addProjectKey(candidateKey, options.name, projectRoot);
      useProjectKey(candidateKey, projectRoot);

      console.log(
        `\n${badge('pass')} ${c.bold('API Key Successfully Configured')}`,
      );
      console.log(`  Key ID:         ${c.cyan(existing.id)}`);
      console.log(`  Active Key:     ${c.green(maskKey(candidateKey))}`);
      console.log(
        `  Authentication: ${c.bold(c.brightGreen('STRICT ENFORCEMENT ENABLED'))}`,
      );
      console.log(
        `\n${c.dim('Only valid API keys are now permitted to execute Esc operations.')}\n`,
      );
      break;
    }

    case 'generate': {
      const name = options.name || args[1] || 'Developer Access Key';
      const role = options.role ?? 'operator';
      if (!isKeyRole(role))
        throw new Error(
          'Invalid key role: expected reader, operator, or admin',
        );
      const { key, metadata } = generateKey(name, undefined, projectRoot, role);

      // Set as active key in .esc/config.json
      saveConfig(
        {
          apiKey: key,
          requireApiKey: true,
        },
        projectRoot,
      );

      console.log(
        `\n${badge('pass')} ${c.bold('New Esc API Key Generated & Activated')}`,
      );
      console.log(`  Key Name:       ${c.white(metadata.name)}`);
      console.log(`  Key ID:         ${c.cyan(metadata.id)}`);
      console.log(`  Created:        ${c.gray(metadata.createdAt)}`);
      console.log(`\n${c.bold('Your Secret API Key:')}`);
      console.log(`  ${c.brightCyan(key)}`);
      console.log(
        `\n${c.yellow('⚠️  Store this key securely.')} It is now the active authentication key for Esc.\n`,
      );
      break;
    }

    case 'disconnect': {
      const key = connectedKey();
      if (key) await syncAccount(key, 10_000);
      console.log(
        disconnectAccount()
          ? `\n${badge('pass')} This computer is no longer connected to your account.\n`
          : `\n${badge('info')} This computer is not connected to an account.\n`,
      );
      break;
    }

    case 'get': {
      const accountKey = connectedKey();
      if (accountKey) {
        await syncAccount(accountKey, 10_000);
        const plan = planFor(accountKey);
        console.log(`\n${c.bold('Esc account')}`);
        console.log(`  Key:            ${maskKey(accountKey)}`);
        if (plan.notice) console.log(`  ${plan.notice}`);
        else printPlan(plan);
      }
      const config = loadConfig({}, projectRoot);
      if (!config.apiKey) {
        if (accountKey) {
          console.log('');
          return;
        }
        console.log(`\n${badge('info')} No active API key configured.`);
        console.log(
          `Run ${c.cyan('esc api generate')} or ${c.cyan('esc api set <key>')}.\n`,
        );
        return;
      }

      const keyMeta = findKeyByToken(config.apiKey, projectRoot);
      const isValid = keyMeta !== null && !keyMeta.revoked;

      console.log(`\n=== Esc Configured API Key ===`);
      console.log(`  Active Key:     ${maskKey(config.apiKey)}`);
      console.log(
        `  Status:         ${isValid ? c.bold(c.green('VALID & ACTIVE')) : c.bold(c.red('INVALID OR REVOKED'))}`,
      );
      console.log(
        `  Enforcement:    ${config.requireApiKey ? c.brightGreen('ENABLED') : c.gray('DISABLED')}`,
      );
      if (keyMeta) {
        console.log(`  Key ID:         ${keyMeta.id}`);
        console.log(`  Created At:     ${keyMeta.createdAt}`);
      }
      console.log('');
      break;
    }

    case 'verify': {
      const tokenToVerify = args[1] || loadConfig({}, projectRoot).apiKey || connectedKey();
      if (!tokenToVerify) {
        console.error(
          `${badge('fail')} Error: No key provided and no active key configured in project.`,
        );
        process.exit(1);
      }

      const isValid =
        validateKey(tokenToVerify, projectRoot) ||
        (isAccountKey(tokenToVerify) && (await syncAccount(tokenToVerify, 10_000)) === 'ok');
      if (isValid) {
        console.log(
          `\n${badge('pass')} Key verification successful. The API key is ${c.bold(c.green('VALID'))} and active.\n`,
        );
      } else {
        console.error(
          `\n${badge('fail')} Key verification failed. The provided API key is ${c.bold(c.red('INVALID'))} or revoked.\n`,
        );
        process.exit(1);
      }
      break;
    }

    case 'revoke': {
      const keyId = args[1];
      if (!keyId) {
        console.error('Usage: esc api revoke <keyId>');
        process.exit(1);
      }

      const success = revokeKey(keyId, projectRoot);
      if (success) {
        const config = loadConfig({}, projectRoot);
        if (config.apiKey) {
          const meta = findKeyByToken(config.apiKey, projectRoot);
          if (!meta || meta.revoked) {
            saveConfig({ apiKey: undefined }, projectRoot);
          }
        }
        console.log(
          `\n${badge('pass')} Key ${c.cyan(keyId)} successfully revoked.\n`,
        );
      } else {
        console.error(`\n${badge('fail')} Key ${c.cyan(keyId)} not found.\n`);
        process.exit(1);
      }
      break;
    }

    case 'list': {
      const keys = loadKeys(projectRoot);
      console.log(`\n=== Esc API Keys (${keys.length}) ===`);
      if (keys.length === 0) {
        console.log(
          `No keys registered yet. Run: ${c.cyan('esc api generate')}\n`,
        );
        return;
      }

      const headers = ['Key ID', 'Name', 'Prefix', 'Status', 'Created'];
      const rows = keys.map((k) => [
        k.id,
        k.name,
        k.prefix,
        k.revoked ? c.red('REVOKED') : c.green('ACTIVE'),
        k.createdAt.slice(0, 10),
      ]);

      console.log(table(headers, rows));
      console.log('');
      break;
    }

    default:
      console.log(`\n${c.bold('Esc API Key Management:')}`);
      console.log(
        `  ${c.cyan('esc api set <key>')}             Set and activate an Esc API key with strict enforcement`,
      );
      console.log(
        `  ${c.cyan('esc api generate [--name <n>]')}   Generate and activate a new secret key`,
      );
      console.log(
        `  ${c.cyan('esc api get')}                     Display current configured API key status`,
      );
      console.log(
        `  ${c.cyan('esc api disconnect')}              Disconnect this computer from your account`,
      );
      console.log(
        `  ${c.cyan('esc api verify [key]')}            Verify key validity and active status`,
      );
      console.log(
        `  ${c.cyan('esc api list')}                    List all registered keys in project`,
      );
      console.log(
        `  ${c.cyan('esc api revoke <keyId>')}          Revoke an existing key\n`,
      );
  }
}

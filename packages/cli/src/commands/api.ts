/**
 * Esc API Key Configuration & Management
 * Supports: esc api set <key>, esc api generate, esc api get, esc api verify, esc api revoke
 */

import { loadConfig, saveConfig } from '../config';
import {
  generateKey,
  loadKeys,
  saveKeys,
  hashToken,
  findKeyByToken,
  validateKey,
  revokeKey,
  KeyMetadata,
  isKeyRole,
} from './key';
import { getDefaultBillingInfo } from '../billing/types';
import { c, badge, table } from '../interface/terminal';

export interface ApiCommandOptions {
  name?: string;
  requireAuth?: boolean;
  role?: string;
}

function maskKey(key: string): string {
  if (key.length <= 16) return '****';
  return `${key.slice(0, 12)}...${key.slice(-4)}`;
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

      // Check if key already exists in .esc/keys.json; if not, register it without duplicates
      const keys = loadKeys(projectRoot);
      const hash = hashToken(candidateKey);
      let existing =
        findKeyByToken(candidateKey, projectRoot) ||
        keys.find((k) => k.hash === hash) ||
        null;

      if (!existing) {
        const id = `key-${Date.now().toString(36)}`;
        const prefix = candidateKey.slice(0, 15) + '...';
        const meta: KeyMetadata = {
          id,
          name: options.name || 'Configured Developer Key',
          prefix,
          hash,
          createdAt: new Date().toISOString(),
          expiresAt: null,
          revoked: false,
          role: 'operator',
          billing: getDefaultBillingInfo('free'),
        };
        keys.push(meta);
        saveKeys(keys, projectRoot);
        existing = meta;
      } else if (existing.revoked) {
        existing.revoked = false;
        saveKeys(keys, projectRoot);
      }

      // Save into .esc/config.json and enable strict authentication
      saveConfig(
        {
          apiKey: candidateKey,
          requireApiKey: true,
        },
        projectRoot,
      );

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

    case 'get': {
      const config = loadConfig({}, projectRoot);
      if (!config.apiKey) {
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
      const tokenToVerify = args[1] || loadConfig({}, projectRoot).apiKey;
      if (!tokenToVerify) {
        console.error(
          `${badge('fail')} Error: No key provided and no active key configured in project.`,
        );
        process.exit(1);
      }

      const isValid = validateKey(tokenToVerify, projectRoot);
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

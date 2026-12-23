import * as fs from 'fs';
import * as path from 'path';
import { z } from 'zod';
import { workspacePath } from './workspace-boundary';
import { atomicWritePrivateFile } from './atomic-file';

export const DefaultConfig = {
  projectId: 'proj-default',
  noLlm: false,
  concurrency: 4,
  scanDebounceMs: 300,
  ledgerPath: '.esc/ledger',
  databasePath: '.esc/database.sqlite',
  rulesPath: '.esc/rules.yml',
  requireApiKey: false,
};

export const ConfigSchema = z.object({
  projectId: z.string().default('proj-default'),
  noLlm: z.boolean().default(false),
  concurrency: z.number().int().positive().default(4),
  scanDebounceMs: z.number().int().positive().default(300),
  ledgerPath: z.string().default('.esc/ledger'),
  databasePath: z.string().default('.esc/database.sqlite'),
  rulesPath: z.string().default('.esc/rules.yml'),
  apiKey: z.string().optional(),
  requireApiKey: z.boolean().default(false),
  scopes: z.array(z.string()).optional(),
  ignore: z.array(z.string()).optional(),
  oidc: z
    .object({
      issuer: z.string().url(),
      audience: z.string().min(1),
      jwksUri: z.string().url(),
      tenantId: z.string().min(1),
      tenantClaim: z.string().min(1).default('tenant_id'),
      subjects: z.record(z.string(), z.enum(['reader', 'operator', 'admin'])),
    })
    .optional(),
});

export type Config = z.infer<typeof ConfigSchema>;

export function loadConfig(
  partial: Partial<Config> = {},
  projectRoot: string = process.cwd(),
): Config {
  const configFile = workspacePath(projectRoot, '.esc/config.json');
  let diskConfig = {};

  if (fs.existsSync(configFile)) {
    try {
      diskConfig = JSON.parse(fs.readFileSync(configFile, 'utf-8'));
    } catch {
      throw new Error(
        'Invalid Esc configuration JSON; refusing to fall back to unauthenticated defaults',
      );
    }
  }

  const raw = { ...DefaultConfig, ...diskConfig, ...partial };
  return ConfigSchema.parse(raw);
}

export function saveConfig(
  partial: Partial<Config>,
  projectRoot: string = process.cwd(),
): Config {
  const escDir = workspacePath(projectRoot, '.esc');
  if (!fs.existsSync(escDir)) {
    fs.mkdirSync(escDir, { recursive: true });
  }
  const configFile = workspacePath(projectRoot, path.join(escDir, 'config.json'));
  const current = loadConfig({}, projectRoot);
  const merged = { ...current, ...partial };
  const validated = ConfigSchema.parse(merged);
  atomicWritePrivateFile(configFile, JSON.stringify(validated, null, 2));
  return validated;
}

/** Stops a command that needs a project map. `esc init` and `esc sync` both set one up. */
export function requireProject(projectRoot: string): void {
  if (['config.json', 'HEAD'].some((file) => fs.existsSync(path.join(projectRoot, '.esc', file)))) return;
  console.error('Esc is not initialized in this project. Run `esc init` first.');
  process.exit(1);
}

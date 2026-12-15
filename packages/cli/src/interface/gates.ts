import * as fs from 'fs'
import { loadConfig } from '../config'
import { findKeyByToken, keyRole, loadKeys, validateKey, type KeyRole } from '../commands/key'
import { checkQuota } from '../billing/quota'
import { BILLING_PLANS, type SubscriptionTier } from '../billing/types'
import { workspacePath } from '../workspace-boundary'

export type CliGateId = 'auth' | 'rbac' | 'tier' | 'quota'

export interface CommandGatePolicy {
  minRole: KeyRole
  minTier: SubscriptionTier
  creditCost: number
  skipAuth?: boolean
  quotaExempt?: boolean
}

export interface CliGateDecision {
  allowed: boolean
  blockedBy?: CliGateId
  reason?: string
  remediation?: string
  requiredRole: KeyRole
  requiredTier: SubscriptionTier
  creditsRequired: number
  policy: CommandGatePolicy
  requireApiKey: boolean
  keyId?: string
  keyName?: string
  role?: KeyRole
  tier?: SubscriptionTier
  creditsRemaining?: number
}

export interface CliGateAuditEntry {
  ts: string
  command: string
  subcommand?: string
  allowed: boolean
  blockedBy?: CliGateId
  keyId?: string
  role?: KeyRole
  tier?: SubscriptionTier
  creditsRequired: number
  creditsRemaining?: number
  reason?: string
}

const ROLE_RANK: Record<KeyRole, number> = {
  reader: 0,
  operator: 1,
  admin: 2,
}

const TIER_RANK: Record<SubscriptionTier, number> = {
  free: 0,
  standard: 1,
  pro: 2,
}

export const COMMAND_POLICIES: Record<string, CommandGatePolicy> = {
  // Bootstrap & local shell commands
  init: { minRole: 'operator', minTier: 'free', creditCost: 0, skipAuth: true, quotaExempt: true },
  api: { minRole: 'operator', minTier: 'free', creditCost: 0, skipAuth: true, quotaExempt: true },
  interactive: { minRole: 'reader', minTier: 'free', creditCost: 0, skipAuth: true, quotaExempt: true },
  shell: { minRole: 'reader', minTier: 'free', creditCost: 0, skipAuth: true, quotaExempt: true },
  tui: { minRole: 'reader', minTier: 'free', creditCost: 0, skipAuth: true, quotaExempt: true },
  gate: { minRole: 'reader', minTier: 'free', creditCost: 0, skipAuth: true, quotaExempt: true },

  // System & status commands
  status: { minRole: 'reader', minTier: 'free', creditCost: 1 },
  doctor: { minRole: 'reader', minTier: 'free', creditCost: 1 },
  verify: { minRole: 'reader', minTier: 'free', creditCost: 1 },
  repair: { minRole: 'operator', minTier: 'free', creditCost: 5 },
  backup: { minRole: 'operator', minTier: 'free', creditCost: 2 },
  migrate: { minRole: 'operator', minTier: 'free', creditCost: 5 },
  drift: { minRole: 'operator', minTier: 'pro', creditCost: 2 },
  incident: { minRole: 'operator', minTier: 'pro', creditCost: 2 },
  export: { minRole: 'operator', minTier: 'pro', creditCost: 5 },

  // Core indexing & runtime
  sync: { minRole: 'operator', minTier: 'free', creditCost: 2 },
  scan: { minRole: 'operator', minTier: 'free', creditCost: 2 },
  update: { minRole: 'operator', minTier: 'free', creditCost: 2 },
  rebuild: { minRole: 'operator', minTier: 'free', creditCost: 5 },
  watch: { minRole: 'operator', minTier: 'standard', creditCost: 2 },
  serve: { minRole: 'operator', minTier: 'free', creditCost: 0, quotaExempt: true },
  mcp: { minRole: 'operator', minTier: 'free', creditCost: 2 },
  hooks: { minRole: 'operator', minTier: 'free', creditCost: 2 },

  // Architecture & analysis reads
  blast: { minRole: 'reader', minTier: 'free', creditCost: 1 },
  impact: { minRole: 'reader', minTier: 'free', creditCost: 1 },
  flow: { minRole: 'reader', minTier: 'standard', creditCost: 1 },
  trace: { minRole: 'reader', minTier: 'free', creditCost: 1 },
  view: { minRole: 'reader', minTier: 'free', creditCost: 1 },
  diff: { minRole: 'reader', minTier: 'free', creditCost: 1 },
  rules: { minRole: 'reader', minTier: 'free', creditCost: 1 },
  query: { minRole: 'reader', minTier: 'free', creditCost: 1 },
  file: { minRole: 'reader', minTier: 'free', creditCost: 1 },
  usecase: { minRole: 'reader', minTier: 'free', creditCost: 1 },

  // Agent collaboration
  context: { minRole: 'reader', minTier: 'free', creditCost: 1 },
  brief: { minRole: 'reader', minTier: 'free', creditCost: 1 },
  history: { minRole: 'reader', minTier: 'free', creditCost: 1 },
  task: { minRole: 'operator', minTier: 'free', creditCost: 2 },
  handoff: { minRole: 'operator', minTier: 'free', creditCost: 2 },
  decide: { minRole: 'operator', minTier: 'free', creditCost: 2 },
  record: { minRole: 'operator', minTier: 'free', creditCost: 2 },
  job: { minRole: 'operator', minTier: 'free', creditCost: 2 },
  locks: { minRole: 'operator', minTier: 'free', creditCost: 2 },

  // Admin account recovery
  auth: { minRole: 'admin', minTier: 'free', creditCost: 0, quotaExempt: true },
}

export function resolveCommandPolicy(
  commandName: string,
  args: string[] = [],
  options: Record<string, any> = {},
  projectRoot: string = process.cwd()
): CommandGatePolicy {
  const sub = (args[0] || '').toLowerCase()
  let policy: CommandGatePolicy

  if (commandName === 'billing' || commandName === 'pay' || commandName === 'sub' || commandName === 'upgrade') {
    const billingSub = sub || 'status'
    if (billingSub === 'plans') {
      policy = { minRole: 'reader', minTier: 'free', creditCost: 0, skipAuth: true, quotaExempt: true }
    } else if (billingSub === 'status' || billingSub === 'usage' || billingSub === 'history') {
      policy = { minRole: 'reader', minTier: 'free', creditCost: 0, quotaExempt: true }
    } else {
      // subscribe, upgrade, portal, topup, simulate remain accessible at 0 ops or past_due for recovery
      policy = { minRole: 'operator', minTier: 'free', creditCost: 0, quotaExempt: true }
    }
  } else if (commandName === 'key') {
    const hasExistingKeys = loadKeys(projectRoot).length > 0
    if (!hasExistingKeys && sub === 'generate') {
      policy = { minRole: 'operator', minTier: 'free', creditCost: 0, skipAuth: true, quotaExempt: true }
    } else if (sub === 'revoke' || String(options.role || '').toLowerCase() === 'admin') {
      policy = { minRole: 'admin', minTier: 'free', creditCost: 0, quotaExempt: true }
    } else {
      policy = { minRole: 'operator', minTier: 'free', creditCost: 0, quotaExempt: true }
    }
  } else if (commandName === 'config') {
    if (sub === 'set') {
      const targetKey = args[1] || ''
      const minRole: KeyRole = targetKey === 'requireApiKey' || targetKey === 'apiKey' ? 'admin' : 'operator'
      policy = { minRole, minTier: 'free', creditCost: 0, quotaExempt: true }
    } else {
      policy = { minRole: 'reader', minTier: 'free', creditCost: 0, quotaExempt: true }
    }
  } else if (commandName === 'tests') {
    policy = options.run
      ? { minRole: 'operator', minTier: 'free', creditCost: 5 }
      : { minRole: 'reader', minTier: 'free', creditCost: 1 }
  } else if (commandName === 'quality') {
    policy = options.quick
      ? { minRole: 'reader', minTier: 'free', creditCost: 1 }
      : { minRole: 'operator', minTier: 'pro', creditCost: 5 }
  } else if (commandName === 'scan') {
    policy = { minRole: 'operator', minTier: 'free', creditCost: options.full ? 5 : 2 }
  } else if (commandName === 'migrate') {
    policy = {
      minRole: options.force ? 'admin' : 'operator',
      minTier: 'free',
      creditCost: options['dry-run'] ? 0 : 5,
      quotaExempt: Boolean(options['dry-run']),
    }
  } else {
    policy = { ...(COMMAND_POLICIES[commandName] || { minRole: 'operator', minTier: 'free', creditCost: 1 }) }
  }

  if (options['dry-run']) {
    policy = { ...policy, creditCost: 0, quotaExempt: true }
  }

  return policy
}

export function evaluateCliGates(input: {
  commandName: string
  args: string[]
  options: Record<string, any>
  projectRoot?: string
  skipAuth?: boolean
}): CliGateDecision {
  const projectRoot = input.projectRoot || process.cwd()
  const config = loadConfig({}, projectRoot)
  const policy = resolveCommandPolicy(input.commandName, input.args, input.options, projectRoot)
  const requireApiKey = Boolean(config.requireApiKey)

  if (!requireApiKey || input.skipAuth || policy.skipAuth) {
    return {
      allowed: true,
      requiredRole: policy.minRole,
      requiredTier: policy.minTier,
      creditsRequired: policy.creditCost,
      policy,
      requireApiKey,
    }
  }

  // Layer 1: Authentication Gate
  const candidateToken =
    input.options['api-key'] ||
    input.options.apiKey ||
    process.env.ESC_API_KEY ||
    config.apiKey

  if (!candidateToken || !validateKey(String(candidateToken), projectRoot)) {
    return {
      allowed: false,
      blockedBy: 'auth',
      reason: `Missing or invalid API key for command '${input.commandName}'.`,
      remediation: "Run 'esc api generate' or 'esc api set <key>', or pass '--api-key <key>'.",
      requiredRole: policy.minRole,
      requiredTier: policy.minTier,
      creditsRequired: policy.creditCost,
      policy,
      requireApiKey,
    }
  }

  const keyMeta = findKeyByToken(String(candidateToken), projectRoot)
  if (!keyMeta) {
    return {
      allowed: false,
      blockedBy: 'auth',
      reason: `API key could not be resolved for '${input.commandName}'.`,
      remediation: "Run 'esc api generate' or pass a valid '--api-key <key>'.",
      requiredRole: policy.minRole,
      requiredTier: policy.minTier,
      creditsRequired: policy.creditCost,
      policy,
      requireApiKey,
    }
  }

  const role = keyRole(keyMeta)
  const tier = keyMeta.billing?.tier || 'free'

  // Layer 2: Role-Based Access Control Gate
  if (ROLE_RANK[role] < ROLE_RANK[policy.minRole]) {
    return {
      allowed: false,
      blockedBy: 'rbac',
      reason: `Role '${role}' is not permitted to run '${input.commandName}' (requires '${policy.minRole}').`,
      remediation: `Use a '${policy.minRole}' (or 'admin') API key via 'esc key generate --role ${policy.minRole}'.`,
      requiredRole: policy.minRole,
      requiredTier: policy.minTier,
      creditsRequired: policy.creditCost,
      policy,
      requireApiKey,
      keyId: keyMeta.id,
      keyName: keyMeta.name,
      role,
      tier,
      creditsRemaining: keyMeta.billing?.creditsRemaining,
    }
  }

  // Layer 3: Subscription Tier Entitlement Gate
  if (TIER_RANK[tier] < TIER_RANK[policy.minTier]) {
    const targetPlan = BILLING_PLANS[policy.minTier]
    return {
      allowed: false,
      blockedBy: 'tier',
      reason: `Command '${input.commandName}' requires the ${targetPlan.name} plan (₹${targetPlan.priceInr}/mo); active key is on '${tier}'.`,
      remediation: `Upgrade via 'esc billing subscribe ${policy.minTier}'.`,
      requiredRole: policy.minRole,
      requiredTier: policy.minTier,
      creditsRequired: policy.creditCost,
      policy,
      requireApiKey,
      keyId: keyMeta.id,
      keyName: keyMeta.name,
      role,
      tier,
      creditsRemaining: keyMeta.billing?.creditsRemaining,
    }
  }

  // Layer 4: Weighted Pre-Flight Quota & Status Gate
  const quota = checkQuota(keyMeta, projectRoot, policy.quotaExempt ? 0 : policy.creditCost)
  if (!policy.quotaExempt && !quota.allowed) {
    return {
      allowed: false,
      blockedBy: 'quota',
      reason: quota.reason,
      remediation:
        quota.status === 'past_due' || quota.status === 'unpaid'
          ? "Resolve payment via 'esc billing portal'."
          : "Upgrade via 'esc billing subscribe standard' or 'esc billing subscribe pro'.",
      requiredRole: policy.minRole,
      requiredTier: policy.minTier,
      creditsRequired: policy.creditCost,
      policy,
      requireApiKey,
      keyId: keyMeta.id,
      keyName: keyMeta.name,
      role,
      tier: quota.tier,
      creditsRemaining: quota.creditsRemaining,
    }
  }

  return {
    allowed: true,
    requiredRole: policy.minRole,
    requiredTier: policy.minTier,
    creditsRequired: policy.quotaExempt ? 0 : policy.creditCost,
    policy,
    requireApiKey,
    keyId: keyMeta.id,
    keyName: keyMeta.name,
    role,
    tier: quota.tier,
    creditsRemaining: quota.creditsRemaining,
  }
}

export function recordCliGateAudit(
  projectRoot: string,
  entry: CliGateAuditEntry
): void {
  try {
    const escDir = workspacePath(projectRoot, '.esc')
    if (!fs.existsSync(escDir)) return
    const file = workspacePath(projectRoot, '.esc/cli-gate-audit.jsonl')
    fs.appendFileSync(file, JSON.stringify(entry) + '\n', 'utf-8')
  } catch {
    // Non-blocking audit trail
  }
}

export function readCliGateAudit(
  limit: number = 25,
  projectRoot: string = process.cwd()
): CliGateAuditEntry[] {
  try {
    const file = workspacePath(projectRoot, '.esc/cli-gate-audit.jsonl')
    if (!fs.existsSync(file)) return []
    const lines = fs
      .readFileSync(file, 'utf-8')
      .trim()
      .split('\n')
      .filter((l) => l.trim().length > 0)
    return lines
      .slice(-Math.max(1, limit))
      .reverse()
      .map((l) => {
        try {
          return JSON.parse(l) as CliGateAuditEntry
        } catch {
          return null
        }
      })
      .filter((item): item is CliGateAuditEntry => item !== null)
  } catch {
    return []
  }
}

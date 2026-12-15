/**
 * Esc Billing & Quota Manager
 * Tracks usage, checks subscription state, handles tier upgrades, credit top-ups,
 * automated period rollover, and persistent audit logging.
 */

import * as fs from 'fs'
import { KeyMetadata, loadKeys, saveKeys } from '../commands/key'
import { workspacePath } from '../workspace-boundary'
import {
  BillingInfo,
  SubscriptionTier,
  PaymentStatus,
  BILLING_PLANS,
  getDefaultBillingInfo,
} from './types'

function withKeysLock<T>(projectRoot: string, fn: () => T): T {
  const escDir = workspacePath(projectRoot, '.esc')
  if (!fs.existsSync(escDir)) {
    fs.mkdirSync(escDir, { recursive: true })
  }
  const lockPath = workspacePath(projectRoot, '.esc/keys.lock')
  const deadline = Date.now() + 2000
  let acquired = false
  while (Date.now() < deadline) {
    try {
      const fd = fs.openSync(lockPath, 'wx', 0o600)
      fs.writeSync(fd, `${process.pid}:${Date.now()}`)
      fs.closeSync(fd)
      acquired = true
      break
    } catch (err: any) {
      if (err?.code === 'EEXIST') {
        try {
          const st = fs.statSync(lockPath)
          if (Date.now() - st.mtimeMs > 10_000) {
            fs.unlinkSync(lockPath)
            continue
          }
        } catch {}
        // Brief spin-wait for synchronous lock holder
        const until = Date.now() + 5
        while (Date.now() < until) { /* yield */ }
        continue
      }
      throw err
    }
  }
  if (!acquired) {
    throw new Error('Timed out acquiring .esc/keys.lock')
  }
  try {
    return fn()
  } finally {
    try {
      fs.unlinkSync(lockPath)
    } catch {}
  }
}

export interface QuotaCheckResult {
  allowed: boolean
  reason?: string
  tier: SubscriptionTier
  status: PaymentStatus
  creditsRemaining: number
  creditsRequired?: number
  monthlyQuota: number
}

export interface BillingAuditEntry {
  ts: string
  keyId: string
  op: string
  amount: number
  remaining: number
  tier: SubscriptionTier
}

/**
 * Returns path to .esc/billing-audit.jsonl
 */
function getAuditFilePath(projectRoot: string = process.cwd()): string {
  const dir = workspacePath(projectRoot, '.esc')
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true })
  }
  return workspacePath(projectRoot, '.esc/billing-audit.jsonl')
}

/**
 * Persists an operation audit entry to .esc/billing-audit.jsonl
 */
export function recordBillingAudit(
  entry: BillingAuditEntry,
  projectRoot: string = process.cwd()
): void {
  try {
    const file = getAuditFilePath(projectRoot)
    fs.appendFileSync(file, JSON.stringify(entry) + '\n', 'utf-8')
  } catch {
    // Non-blocking for daemon/cli execution
  }
}

/**
 * Reads recent billing audit records
 */
export function readBillingAudit(
  limit: number = 20,
  projectRoot: string = process.cwd()
): BillingAuditEntry[] {
  const file = getAuditFilePath(projectRoot)
  if (!fs.existsSync(file)) return []
  try {
    const content = fs.readFileSync(file, 'utf-8').trim()
    if (!content) return []
    const lines = content.split('\n').filter((l) => l.trim().length > 0)
    const records = lines.map((line) => {
      try {
        return JSON.parse(line) as BillingAuditEntry
      } catch {
        return null
      }
    }).filter((r): r is BillingAuditEntry => r !== null)

    return records.slice(-limit)
  } catch {
    return []
  }
}

/**
 * Checks if billing cycle period has expired for an active subscription,
 * and if so, automatically rolls over quota to the new 30-day period.
 */
export function checkAndRollPeriod(
  key: KeyMetadata,
  projectRoot: string = process.cwd()
): boolean {
  if (!key.billing || key.billing.status !== 'active') return false

  if (key.billing.currentPeriodEnd) {
    const periodEnd = new Date(key.billing.currentPeriodEnd).getTime()
    if (Date.now() >= periodEnd) {
      const isPaidExternal =
        key.billing.tier !== 'free' &&
        key.billing.paymentProvider === 'razorpay'
      const now = new Date()

      if (isPaidExternal) {
        // Paid live subscriptions require invoice settlement webhook before resetting quota
        key.billing.status = 'past_due'
        withKeysLock(projectRoot, () => {
          const keys = loadKeys(projectRoot)
          const target = keys.find((k) => k.id === key.id)
          if (target) {
            target.billing = key.billing
            saveKeys(keys, projectRoot)
          }
        })
        recordBillingAudit(
          {
            ts: now.toISOString(),
            keyId: key.id,
            op: 'period_expired_awaiting_payment',
            amount: 0,
            remaining: key.billing.creditsRemaining,
            tier: key.billing.tier,
          },
          projectRoot
        )
        return false
      }

      const plan = BILLING_PLANS[key.billing.tier] || BILLING_PLANS.free
      const newPeriodEnd = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000)

      key.billing.currentPeriodEnd = newPeriodEnd.toISOString()
      key.billing.creditsRemaining = plan.monthlyQuota
      key.billing.creditsMonthlyQuota = plan.monthlyQuota

      withKeysLock(projectRoot, () => {
        const keys = loadKeys(projectRoot)
        const target = keys.find((k) => k.id === key.id)
        if (target) {
          target.billing = key.billing
          saveKeys(keys, projectRoot)
        }
      })

      recordBillingAudit(
        {
          ts: now.toISOString(),
          keyId: key.id,
          op: 'auto_period_renewal',
          amount: 0,
          remaining: key.billing.creditsRemaining,
          tier: key.billing.tier,
        },
        projectRoot
      )

      return true
    }
  }

  return false
}

/**
 * Ensures a key has a valid BillingInfo object, initializing defaults if legacy or missing.
 */
export function getOrInitBilling(key: KeyMetadata, projectRoot: string = process.cwd()): BillingInfo {
  if (!key.billing) {
    key.billing = getDefaultBillingInfo('free')
  }
  checkAndRollPeriod(key, projectRoot)
  return key.billing
}

/**
 * Evaluates whether an API key is eligible to perform an operation costing `requiredCredits`.
 */
export function checkQuota(
  key: KeyMetadata,
  projectRoot: string = process.cwd(),
  requiredCredits: number = 1
): QuotaCheckResult {
  const billing = getOrInitBilling(key, projectRoot)
  const plan = BILLING_PLANS[billing.tier] || BILLING_PLANS.free
  const needed = Math.max(0, Math.floor(requiredCredits))

  // Check payment status
  if (billing.status === 'past_due' || billing.status === 'unpaid') {
    return {
      allowed: false,
      reason: `Subscription payment is ${billing.status.toUpperCase()}. Please update payment method with 'esc billing portal'.`,
      tier: billing.tier,
      status: billing.status,
      creditsRemaining: billing.creditsRemaining,
      creditsRequired: needed,
      monthlyQuota: plan.monthlyQuota,
    }
  }

  if (billing.status === 'canceled') {
    return {
      allowed: false,
      reason: `Subscription has been canceled. Please reactivate your plan with 'esc billing subscribe ${billing.tier}'.`,
      tier: billing.tier,
      status: billing.status,
      creditsRemaining: billing.creditsRemaining,
      creditsRequired: needed,
      monthlyQuota: plan.monthlyQuota,
    }
  }

  if (needed > 0 && billing.creditsRemaining < needed) {
    const reason =
      billing.creditsRemaining <= 0
        ? `Monthly quota exhausted (0 of ${plan.monthlyQuota.toLocaleString()} ops remaining). Upgrade via 'esc billing subscribe standard' or 'esc billing subscribe pro'.`
        : `Insufficient quota for operation (${needed} op credits required, ${billing.creditsRemaining.toLocaleString()} remaining). Upgrade via 'esc billing subscribe standard' or 'esc billing subscribe pro'.`
    return {
      allowed: false,
      reason,
      tier: billing.tier,
      status: billing.status,
      creditsRemaining: billing.creditsRemaining,
      creditsRequired: needed,
      monthlyQuota: plan.monthlyQuota,
    }
  }

  return {
    allowed: true,
    tier: billing.tier,
    status: billing.status,
    creditsRemaining: billing.creditsRemaining,
    creditsRequired: needed,
    monthlyQuota: plan.monthlyQuota,
  }
}

/**
 * Consumes operation quota for an API key.
 */
export function consumeQuota(
  keyId: string,
  amount: number = 1,
  projectRoot: string = process.cwd(),
  op: string = 'cli_op'
): { success: boolean; remaining: number } {
  return withKeysLock(projectRoot, () => {
    const keys = loadKeys(projectRoot)
    const target = keys.find((k) => k.id === keyId)
    if (!target) return { success: false, remaining: 0 }

    const billing = getOrInitBilling(target, projectRoot)
    if (billing.creditsRemaining < amount) {
      return { success: false, remaining: billing.creditsRemaining }
    }

    billing.creditsRemaining = Math.max(0, billing.creditsRemaining - amount)
    saveKeys(keys, projectRoot)

    recordBillingAudit(
      {
        ts: new Date().toISOString(),
        keyId,
        op,
        amount,
        remaining: billing.creditsRemaining,
        tier: billing.tier,
      },
      projectRoot
    )

    return { success: true, remaining: billing.creditsRemaining }
  })
}

/**
 * Upgrades or modifies an API key's subscription tier while preserving purchased top-up credits.
 */
export function upgradeKeyTier(
  keyId: string,
  tier: SubscriptionTier,
  details: Partial<BillingInfo> = {},
  projectRoot: string = process.cwd()
): KeyMetadata | null {
  return withKeysLock(projectRoot, () => {
    const keys = loadKeys(projectRoot)
    const target = keys.find((k) => k.id === keyId)
    if (!target) return null

    const plan = BILLING_PLANS[tier] || BILLING_PLANS.free
    const now = new Date()
    const periodEnd = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000)

    const current = getOrInitBilling(target, projectRoot)
    const extraTopUpCredits = Math.max(0, current.creditsRemaining - current.creditsMonthlyQuota)

    target.billing = {
      ...current,
      tier,
      status: 'active',
      creditsRemaining: plan.monthlyQuota + extraTopUpCredits,
      creditsMonthlyQuota: plan.monthlyQuota,
      currentPeriodEnd: periodEnd.toISOString(),
      lastPaymentDate: now.toISOString(),
      ...details,
    }

    saveKeys(keys, projectRoot)

    recordBillingAudit(
      {
        ts: now.toISOString(),
        keyId,
        op: `upgrade_to_${tier}`,
        amount: 0,
        remaining: target.billing.creditsRemaining,
        tier,
      },
      projectRoot
    )

    return target
  })
}

/**
 * Top up extra operational credits on an API key.
 */
export function topUpKeyCredits(
  keyId: string,
  creditsToAdd: number,
  projectRoot: string = process.cwd()
): KeyMetadata | null {
  if (!Number.isFinite(creditsToAdd) || creditsToAdd <= 0) return null
  return withKeysLock(projectRoot, () => {
    const keys = loadKeys(projectRoot)
    const target = keys.find((k) => k.id === keyId)
    if (!target) return null

    const billing = getOrInitBilling(target, projectRoot)
    billing.creditsRemaining += creditsToAdd
    saveKeys(keys, projectRoot)

    recordBillingAudit(
      {
        ts: new Date().toISOString(),
        keyId,
        op: 'topup_credits',
        amount: -creditsToAdd,
        remaining: billing.creditsRemaining,
        tier: billing.tier,
      },
      projectRoot
    )

    return target
  })
}

/**
 * Updates payment status (e.g. past_due, active, canceled)
 */
export function setPaymentStatus(
  keyId: string,
  status: PaymentStatus,
  projectRoot: string = process.cwd()
): KeyMetadata | null {
  return withKeysLock(projectRoot, () => {
    const keys = loadKeys(projectRoot)
    const target = keys.find((k) => k.id === keyId)
    if (!target) return null

    const billing = getOrInitBilling(target, projectRoot)
    billing.status = status
    saveKeys(keys, projectRoot)

    recordBillingAudit(
      {
        ts: new Date().toISOString(),
        keyId,
        op: `status_${status}`,
        amount: 0,
        remaining: billing.creditsRemaining,
        tier: billing.tier,
      },
      projectRoot
    )

    return target
  })
}

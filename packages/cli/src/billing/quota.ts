/**
 * Esc Billing & Quota Manager
 * Tracks usage, checks subscription state, handles tier upgrades, credit top-ups,
 * automated period rollover, and persistent audit logging.
 */

import * as fs from 'fs'
import { KeyMetadata, loadKeys, saveKeys, withKeysLock } from '../commands/key'
import { atomicWritePrivateFile } from '../atomic-file'
import { workspacePath } from '../workspace-boundary'
import {
  BillingInfo,
  SubscriptionTier,
  PaymentStatus,
  BILLING_PLANS,
  getDefaultBillingInfo,
} from './types'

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
 * Reads recent billing audit records, for one key when keyId is given
 */
export function readBillingAudit(
  limit: number = 20,
  projectRoot: string = process.cwd(),
  keyId?: string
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
    }).filter((r): r is BillingAuditEntry => r !== null && (!keyId || r.keyId === keyId))

    return records.slice(-limit)
  } catch {
    return []
  }
}

const PAID_PERIOD_MS = 30 * 24 * 60 * 60 * 1000

/** True once the key's current billing period has ended. */
function isPeriodOver(billing: BillingInfo): boolean {
  return Boolean(billing.currentPeriodEnd) && Date.now() >= new Date(billing.currentPeriodEnd!).getTime()
}

/**
 * Rolls an expired billing period on an in-memory key and records the audit entry.
 * Takes no lock and does not save, so callers already holding keys.lock can use it safely.
 */
function rollExpiredPeriod(
  key: KeyMetadata,
  projectRoot: string
): 'none' | 'renewed' | 'awaiting_payment' {
  const billing = key.billing
  if (!billing || billing.status !== 'active' || !isPeriodOver(billing)) return 'none'

  const now = new Date()
  // Paid live subscriptions require invoice settlement webhook before resetting quota
  const awaitingPayment = billing.tier !== 'free' && billing.paymentProvider === 'razorpay'
  if (awaitingPayment) {
    billing.status = 'past_due'
  } else {
    const plan = BILLING_PLANS[billing.tier] || BILLING_PLANS.free
    billing.currentPeriodEnd = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString()
    billing.creditsRemaining = plan.monthlyQuota
    billing.creditsMonthlyQuota = plan.monthlyQuota
  }

  recordBillingAudit(
    {
      ts: now.toISOString(),
      keyId: key.id,
      op: awaitingPayment ? 'period_expired_awaiting_payment' : 'auto_period_renewal',
      amount: 0,
      remaining: billing.creditsRemaining,
      tier: billing.tier,
    },
    projectRoot
  )
  return awaitingPayment ? 'awaiting_payment' : 'renewed'
}

/** Current billing for a key loaded while keys.lock is held; the caller saves the key store. */
function currentBillingLocked(key: KeyMetadata, projectRoot: string): BillingInfo {
  key.billing ??= getDefaultBillingInfo('free')
  rollExpiredPeriod(key, projectRoot)
  return key.billing
}

/**
 * Checks if billing cycle period has expired for an active subscription,
 * and if so, automatically rolls over quota to the new 30-day period.
 */
export function checkAndRollPeriod(
  key: KeyMetadata,
  projectRoot: string = process.cwd()
): boolean {
  if (!key.billing || key.billing.status !== 'active' || !isPeriodOver(key.billing)) return false

  return withKeysLock(projectRoot, () => {
    const keys = loadKeys(projectRoot)
    const stored = keys.find((k) => k.id === key.id)
    if (!stored?.billing) return rollExpiredPeriod(key, projectRoot) === 'renewed'

    // Roll the stored record: a payment may have settled since the caller loaded its copy.
    const outcome = rollExpiredPeriod(stored, projectRoot)
    if (outcome !== 'none') saveKeys(keys, projectRoot)
    key.billing = stored.billing
    return outcome === 'renewed'
  })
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

    const billing = currentBillingLocked(target, projectRoot)
    if (billing.creditsRemaining < amount) {
      saveKeys(keys, projectRoot) // keep a period change made above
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

const REMEMBERED_BATCHES = 1000

/**
 * Counts usage reported by a connected computer. A batch id already seen for this key changes
 * nothing. The work has already happened, so usage beyond the balance takes it to zero.
 */
export function recordReportedUsage(
  keyId: string,
  batchId: string,
  usage: Array<{ op: string; amount: number }>,
  projectRoot: string = process.cwd()
): void {
  withKeysLock(projectRoot, () => {
    const keys = loadKeys(projectRoot)
    const target = keys.find((k) => k.id === keyId)
    if (!target) return

    const file = workspacePath(projectRoot, `.esc/usage-batches/${keyId}.json`)
    fs.mkdirSync(workspacePath(projectRoot, '.esc/usage-batches'), { recursive: true })
    const seen: string[] = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf-8')) : []
    if (seen.includes(batchId)) return
    // Marked first: if this is interrupted, the customer is undercounted rather than charged twice
    atomicWritePrivateFile(file, JSON.stringify([...seen, batchId].slice(-REMEMBERED_BATCHES)))

    const billing = currentBillingLocked(target, projectRoot)
    const entries = usage.map(({ op, amount }) => {
      billing.creditsRemaining = Math.max(0, billing.creditsRemaining - amount)
      return {
        ts: new Date().toISOString(),
        keyId,
        op,
        amount,
        remaining: billing.creditsRemaining,
        tier: billing.tier,
      }
    })
    saveKeys(keys, projectRoot)
    for (const entry of entries) recordBillingAudit(entry, projectRoot)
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

    const current = currentBillingLocked(target, projectRoot)
    // Paying again before a paid month ends adds to it, so no paid day or action is lost
    const paidEarly =
      details.paymentProvider === 'razorpay' &&
      current.paymentProvider === 'razorpay' &&
      current.tier === tier &&
      current.status === 'active' &&
      Boolean(current.currentPeriodEnd)
    const periodStart = paidEarly ? Date.parse(current.currentPeriodEnd!) : now.getTime()
    const periodEnd = new Date(periodStart + PAID_PERIOD_MS)
    const extraTopUpCredits = Math.max(0, current.creditsRemaining - current.creditsMonthlyQuota)

    target.billing = {
      ...current,
      tier,
      status: 'active',
      creditsRemaining: plan.monthlyQuota + (paidEarly ? current.creditsRemaining : extraTopUpCredits),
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
 * Takes back the month a fully refunded payment bought. Only the latest payment counts: an older
 * one was already replaced by a newer purchase. Returns null when nothing had to change.
 */
export function endRefundedPeriod(
  keyId: string,
  orderId: string,
  projectRoot: string = process.cwd()
): KeyMetadata | null {
  return withKeysLock(projectRoot, () => {
    const keys = loadKeys(projectRoot)
    const target = keys.find((k) => k.id === keyId)
    const billing = target?.billing
    if (!target || !billing || billing.tier === 'free' || billing.subscriptionId !== orderId) return null
    if (!billing.currentPeriodEnd) return null

    const now = new Date()
    const periodEnd = Date.parse(billing.currentPeriodEnd) - PAID_PERIOD_MS
    billing.currentPeriodEnd = new Date(periodEnd).toISOString()
    // The same refund reported again must not take a second month
    delete billing.subscriptionId
    if (periodEnd <= now.getTime()) billing.status = 'canceled'
    else billing.creditsRemaining = Math.max(0, billing.creditsRemaining - billing.creditsMonthlyQuota)
    saveKeys(keys, projectRoot)

    recordBillingAudit(
      {
        ts: now.toISOString(),
        keyId,
        op: 'payment_refunded',
        amount: 0,
        remaining: billing.creditsRemaining,
        tier: billing.tier,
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

    const billing = currentBillingLocked(target, projectRoot)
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

    const billing = currentBillingLocked(target, projectRoot)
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

/**
 * Records a failed payment attempt. Free keys and paid keys still inside a settled period keep
 * their access; a paid key whose period has ended becomes past_due.
 */
export function recordPaymentFailure(
  keyId: string,
  projectRoot: string = process.cwd()
): PaymentStatus | null {
  return withKeysLock(projectRoot, () => {
    const keys = loadKeys(projectRoot)
    const target = keys.find((k) => k.id === keyId)
    if (!target) return null

    const billing = currentBillingLocked(target, projectRoot)
    saveKeys(keys, projectRoot)

    recordBillingAudit(
      {
        ts: new Date().toISOString(),
        keyId,
        op: 'payment_failed',
        amount: 0,
        remaining: billing.creditsRemaining,
        tier: billing.tier,
      },
      projectRoot
    )
    return billing.status
  })
}

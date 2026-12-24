import type { BillingStatusResponse } from '../api'

export const count = (value: number) => value.toLocaleString('en-IN')

export const day = (iso: string) =>
  new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'long' })

/** Why the account can't be used right now, or null when it can. */
export const STATUS_PROBLEM: Record<BillingStatusResponse['billing']['status'], string | null> = {
  active: null,
  past_due: 'Your plan has ended. Pay to keep going.',
  unpaid: 'Your last payment didn’t go through.',
  canceled: 'Your plan is canceled.',
}

const EVENTS: Record<string, string> = {
  'cli:sync': 'Mapped your code',
  'cli:status': 'Checked status',
  'cli:trace': 'Followed a click',
  'cli:blast': 'Checked a change',
  'cli:context': 'Gave context to AI',
  'cli:query': 'Searched the map',
  auto_period_renewal: 'New month started',
  period_expired_awaiting_payment: 'Plan ended',
  upgrade_to_free: 'Moved to Free',
  upgrade_to_standard: 'Moved to Standard',
  upgrade_to_pro: 'Moved to Pro',
  topup_credits: 'Added actions',
  payment_failed: 'Payment failed',
  payment_refunded: 'Payment refunded',
  status_active: 'Plan active',
  status_past_due: 'Payment due',
  status_unpaid: 'Payment failed',
  status_canceled: 'Plan canceled',
}

export function eventLabel(op: string): string {
  if (EVENTS[op]) return EVENTS[op]
  if (op.startsWith('cli:')) return `Ran esc ${op.slice(4)}`
  if (op.startsWith('serve:')) return 'Used by a connected tool'
  return op.replace(/_/g, ' ')
}

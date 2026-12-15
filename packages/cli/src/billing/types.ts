/**
 * Esc Billing & Subscription Types
 */

export type SubscriptionTier = 'free' | 'standard' | 'pro'
export type PaymentStatus = 'active' | 'trialing' | 'past_due' | 'canceled' | 'unpaid'

export interface BillingPlan {
  tier: SubscriptionTier
  name: string
  priceInr: number
  currency: 'INR'
  interval: 'month' | 'year'
  monthlyQuota: number
  features: string[]
  razorpayPlanId?: string
  badge?: string
}

export interface BillingInfo {
  tier: SubscriptionTier
  status: PaymentStatus
  customerId?: string
  subscriptionId?: string
  creditsRemaining: number
  creditsMonthlyQuota: number
  currentPeriodEnd: string | null
  cancelAtPeriodEnd: boolean
  paymentProvider: 'razorpay' | 'simulated'
  lastPaymentDate?: string
  invoiceUrl?: string
}

export interface CheckoutSessionResult {
  sessionId: string
  checkoutUrl: string
  expiresAt: string
  tier: SubscriptionTier
  provider: 'razorpay' | 'simulated'
  amountPaise?: number
  currency?: string
}

export interface PortalSessionResult {
  portalUrl: string
  provider: 'razorpay' | 'simulated'
}

export const BILLING_PLANS: Record<SubscriptionTier, BillingPlan> = {
  free: {
    tier: 'free',
    name: 'Free',
    priceInr: 0,
    currency: 'INR',
    interval: 'month',
    monthlyQuota: 1000,
    features: [
      'Unmetered local CLI scans & stdio MCP',
      'Single-repository local 3D spatial graph',
      'Deterministic AST symbols & trace',
      '1,000 API / daemon ops per month',
    ],
  },
  standard: {
    tier: 'standard',
    name: 'Standard',
    priceInr: 49,
    currency: 'INR',
    interval: 'month',
    monthlyQuota: 25000,
    badge: 'POPULAR',
    razorpayPlanId: 'plan_esc_standard_49',
    features: [
      'Single workspace real-time watcher (<50ms)',
      '25,000 monthly operational compute credits',
      'Full control-flow logic tree extraction',
      'Instant Razorpay UPI, QR, Cards & NetBanking checkout',
    ],
  },
  pro: {
    tier: 'pro',
    name: 'Pro',
    priceInr: 149,
    currency: 'INR',
    interval: 'month',
    monthlyQuota: 100000,
    badge: 'PRO',
    razorpayPlanId: 'plan_esc_pro_149',
    features: [
      'Everything in Standard',
      'Unlimited local & cross-repo workspaces',
      '100,000 monthly operational compute credits',
      'Automated GitHub PR blast-radius checks & multi-device sync',
    ],
  },
}

export function getDefaultBillingInfo(tier: SubscriptionTier = 'free'): BillingInfo {
  const plan = BILLING_PLANS[tier] || BILLING_PLANS.free
  const now = new Date()
  const periodEnd = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000)

  return {
    tier,
    status: 'active',
    creditsRemaining: plan.monthlyQuota,
    creditsMonthlyQuota: plan.monthlyQuota,
    currentPeriodEnd: periodEnd.toISOString(),
    cancelAtPeriodEnd: false,
    paymentProvider: 'simulated',
  }
}

export interface BillingProvider {
  name: 'razorpay' | 'simulated'
  createCheckoutSession(
    keyId: string,
    tier: SubscriptionTier,
    urls?: { successUrl?: string; cancelUrl?: string }
  ): Promise<CheckoutSessionResult>
  createPortalSession(customerId: string, returnUrl?: string): Promise<PortalSessionResult>
  handleWebhook(
    payload: any,
    signature?: string,
    rawBody?: string
  ): Promise<{ event: string; handled: boolean; details?: any }>
  topUp(
    keyId: string,
    amountUsd: number
  ): Promise<{ success: boolean; creditsAdded: number; newBalance: number }>
}

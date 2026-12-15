/**
 * Esc Billing & Subscription Types
 */

export type SubscriptionTier = 'free' | 'launch' | 'pro' | 'team' | 'enterprise'
export type PaymentStatus = 'active' | 'trialing' | 'past_due' | 'canceled' | 'unpaid'

export interface BillingPlan {
  tier: SubscriptionTier
  name: string
  priceUsd: number
  priceInr?: number
  currency?: 'USD' | 'INR'
  interval: 'month' | 'year'
  monthlyQuota: number
  features: string[]
  stripePriceId?: string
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
  paymentProvider: 'stripe' | 'razorpay' | 'simulated'
  lastPaymentDate?: string
  invoiceUrl?: string
}

export interface CheckoutSessionResult {
  sessionId: string
  checkoutUrl: string
  expiresAt: string
  tier: SubscriptionTier
  provider: 'stripe' | 'razorpay' | 'simulated'
  amountPaise?: number
  currency?: string
}

export interface PortalSessionResult {
  portalUrl: string
  provider: 'stripe' | 'razorpay' | 'simulated'
}

export const BILLING_PLANS: Record<SubscriptionTier, BillingPlan> = {
  free: {
    tier: 'free',
    name: 'Free Community',
    priceUsd: 0,
    priceInr: 0,
    currency: 'USD',
    interval: 'month',
    monthlyQuota: 1000,
    features: [
      'Single-repository local indexing',
      'Basic 3D spatial graph (Z=0, Z=1, Z=2)',
      'Deterministic AST parsing & symbols',
      'Community CLI commands & MCP gateway',
    ],
  },
  launch: {
    tier: 'launch',
    name: 'Launch Special',
    priceInr: 49,
    priceUsd: 0.6,
    currency: 'INR',
    interval: 'month',
    monthlyQuota: 25000,
    badge: 'LAUNCH OFFER - RS. 49',
    razorpayPlanId: 'plan_esc_launch_49',
    features: [
      'Initial launch introductory price: Rs. 49 only',
      'Real-time incremental AST watcher (<50ms hot-sync)',
      'Cross-plane 3D semantic blast radius engine',
      'Full control-flow decision flowchart extraction',
      '25,000 monthly operational compute credits',
      'Instant Razorpay UPI, QR, Cards & NetBanking checkout',
    ],
  },
  pro: {
    tier: 'pro',
    name: 'Pro Developer',
    priceUsd: 29,
    priceInr: 2499,
    interval: 'month',
    monthlyQuota: 25000,
    badge: 'POPULAR',
    stripePriceId: 'price_esc_pro_monthly',
    features: [
      'Real-time incremental watcher (<50ms)',
      'Cross-plane semantic blast radius analysis',
      'Control-flow decision logic flowcharts',
      'Unlimited projects and local AST queries',
      'Email & priority issue support',
    ],
  },
  team: {
    tier: 'team',
    name: 'Team Collaboration',
    priceUsd: 99,
    priceInr: 7999,
    interval: 'month',
    monthlyQuota: 100000,
    badge: 'BEST VALUE',
    stripePriceId: 'price_esc_team_monthly',
    features: [
      'Everything in Pro Developer',
      'Multi-Agent coordination with TTL claims',
      'Conflict-free file locking & claim DAG',
      'Live Web UI dashboard multi-user sync',
      'Up to 5 collaborative seats included',
      'Priority MCP daemon bridge & webhooks',
    ],
  },
  enterprise: {
    tier: 'enterprise',
    name: 'Enterprise Scale',
    priceUsd: 499,
    priceInr: 39999,
    interval: 'month',
    monthlyQuota: 1000000,
    stripePriceId: 'price_esc_enterprise_monthly',
    features: [
      'Everything in Team Collaboration',
      'Unlimited operational quota & seats',
      'Dedicated sync daemon & custom LLM models',
      'SOC2 / Audit compliance ledger export',
      '99.9% uptime SLA & dedicated solution engineer',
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
  name: 'stripe' | 'razorpay' | 'simulated'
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

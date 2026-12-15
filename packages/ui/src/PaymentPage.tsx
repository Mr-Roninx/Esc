import React, { useCallback, useEffect, useState } from 'react'
import {
  apiFetch,
  ApiError,
  type AccountUser,
  type BillingPlan,
  type BillingStatusResponse,
  type CheckoutResponse,
  type PlansResponse,
} from './api'
import type { AppRoute } from './LandingPage'

export interface PaymentPageProps {
  user: AccountUser | null
  initialPlan?: string
  onNavigate: (route: AppRoute, options?: { plan?: string; next?: string }) => void
}

type CurrencyMode = 'INR' | 'USD'

const FALLBACK_PLANS: BillingPlan[] = [
  {
    tier: 'free',
    name: 'Free Community',
    priceUsd: 0,
    priceInr: 0,
    interval: 'month',
    monthlyQuota: 1000,
    features: [
      'Single-repository local indexing',
      '3D spatial graph across Z=0, Z=1, Z=2',
      'CLI commands and local MCP gateway',
    ],
  },
  {
    tier: 'launch',
    name: 'Launch Special',
    priceUsd: 0.6,
    priceInr: 49,
    interval: 'month',
    monthlyQuota: 25000,
    badge: 'LAUNCH OFFER',
    features: [
      'Real-time sub-50ms AST watcher',
      'Cross-plane 3D blast radius shield',
      '25,000 monthly operational credits',
      'Razorpay UPI, QR, Cards & NetBanking',
    ],
  },
  {
    tier: 'pro',
    name: 'Pro Developer',
    priceUsd: 29,
    priceInr: 2499,
    interval: 'month',
    monthlyQuota: 25000,
    badge: 'POPULAR',
    features: [
      'Unlimited local projects and queries',
      'Control-flow logic tree extraction',
      'Priority issue support',
    ],
  },
  {
    tier: 'team',
    name: 'Team Collaboration',
    priceUsd: 99,
    priceInr: 7999,
    interval: 'month',
    monthlyQuota: 100000,
    badge: 'TEAM',
    features: [
      'Everything in Pro Developer',
      'Multi-agent TTL claim locking',
      'Up to 5 seats and priority webhooks',
    ],
  },
]

function formatPlanPrice(plan: BillingPlan, currency: CurrencyMode): string {
  if (plan.priceUsd === 0) {
    return currency === 'INR' ? '₹0' : '$0'
  }
  if (currency === 'INR') {
    const inr = plan.priceInr ?? Math.round(plan.priceUsd * 85)
    return `₹${inr.toLocaleString('en-IN')}`
  }
  return `$${plan.priceUsd}`
}

export const PaymentPage: React.FC<PaymentPageProps> = ({
  user,
  initialPlan,
  onNavigate,
}) => {
  const [plans, setPlans] = useState<BillingPlan[]>(FALLBACK_PLANS)
  const [billingProvider, setBillingProvider] = useState<'razorpay' | 'stripe' | 'simulated'>('simulated')
  const [liveBillingReady, setLiveBillingReady] = useState(false)
  const [currency, setCurrency] = useState<CurrencyMode>('INR')
  const [selectedTier, setSelectedTier] = useState<BillingPlan['tier']>(() => {
    if (
      initialPlan === 'free' ||
      initialPlan === 'launch' ||
      initialPlan === 'pro' ||
      initialPlan === 'team' ||
      initialPlan === 'enterprise'
    ) {
      return initialPlan
    }
    return 'launch'
  })

  const [status, setStatus] = useState<BillingStatusResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [checkoutResult, setCheckoutResult] = useState<CheckoutResponse | null>(null)
  const [portalMessage, setPortalMessage] = useState<string | null>(null)

  const loadBillingData = useCallback(async () => {
    setLoading(true)
    setErrorMsg(null)
    try {
      const plansRes = await apiFetch<PlansResponse>('/api/billing/plans')
      if (Array.isArray(plansRes.plans) && plansRes.plans.length > 0) {
        setPlans(plansRes.plans)
      }
      if (plansRes.billingProvider) {
        setBillingProvider(plansRes.billingProvider)
      }
      setLiveBillingReady(Boolean(plansRes.liveBillingReady))

      if (user) {
        try {
          const statusRes = await apiFetch<BillingStatusResponse>('/api/billing/status')
          setStatus(statusRes)
        } catch (err) {
          if (err instanceof ApiError && (err.status === 401 || err.status === 404)) {
            setStatus(null)
          } else {
            throw err
          }
        }
      } else {
        setStatus(null)
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load pricing information')
    } finally {
      setLoading(false)
    }
  }, [user])

  useEffect(() => {
    void loadBillingData()
  }, [loadBillingData])

  const selfServePlans = plans.filter((p) => p.tier !== 'enterprise')
  const enterprisePlan = plans.find((p) => p.tier === 'enterprise')
  const activePlan = plans.find((p) => p.tier === selectedTier) || selfServePlans[0]

  const handleCheckout = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!activePlan) return

    if (!user) {
      onNavigate('/signin', { plan: activePlan.tier, next: '/payment' })
      return
    }

    if (activePlan.tier === 'free') {
      setCheckoutResult(null)
      setPortalMessage('Your account already includes Free Community access (1,000 ops/mo).')
      return
    }

    setSubmitting(true)
    setErrorMsg(null)
    setPortalMessage(null)
    setCheckoutResult(null)

    try {
      const origin = window.location.origin
      const session = await apiFetch<CheckoutResponse>('/api/billing/checkout', {
        method: 'POST',
        body: JSON.stringify({
          tier: activePlan.tier,
          successUrl: `${origin}/payment?checkout=success&tier=${activePlan.tier}`,
          cancelUrl: `${origin}/payment?checkout=canceled`,
        }),
      })
      setCheckoutResult(session)
      await loadBillingData()
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Checkout request failed')
    } finally {
      setSubmitting(false)
    }
  }

  const handleOpenPortal = async () => {
    if (!user) {
      onNavigate('/signin', { next: '/payment' })
      return
    }
    setSubmitting(true)
    setErrorMsg(null)
    setPortalMessage(null)
    try {
      const res = await apiFetch<{ portalUrl?: string }>('/api/billing/portal', {
        method: 'POST',
        body: JSON.stringify({
          returnUrl: `${window.location.origin}/payment`,
        }),
      })
      if (res.portalUrl) {
        setPortalMessage(`Customer portal URL ready: ${res.portalUrl}`)
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to open billing portal')
    } finally {
      setSubmitting(false)
    }
  }

  const payButtonLabel = !user
    ? `Sign in to subscribe (${activePlan ? formatPlanPrice(activePlan, currency) : ''})`
    : activePlan?.tier === 'free'
      ? 'Continue with Free Community'
      : submitting
        ? 'Preparing checkout...'
        : `Pay ${formatPlanPrice(activePlan, currency)} / ${activePlan.interval}`

  return (
    <div className="page-container">
      <section className="page-header-block" aria-labelledby="payment-heading">
        <div className="payment-title-row">
          <div>
            <p className="section-label">Billing &amp; Checkout</p>
            <h1 id="payment-heading" className="page-title">
              Plans and payment
            </h1>
            <p className="page-subtitle">
              Choose an operational tier. INR payments settle via Razorpay; USD payments settle via Stripe.
            </p>
          </div>

          <div className="segmented-control" role="group" aria-label="Display currency">
            <button
              type="button"
              aria-pressed={currency === 'INR'}
              className={currency === 'INR' ? 'is-active' : ''}
              onClick={() => setCurrency('INR')}
            >
              INR (₹)
            </button>
            <button
              type="button"
              aria-pressed={currency === 'USD'}
              className={currency === 'USD' ? 'is-active' : ''}
              onClick={() => setCurrency('USD')}
            >
              USD ($)
            </button>
          </div>
        </div>

        {/* Account & Gateway Status Strip */}
        <div className="status-banner-grid">
          <div className="obsidian-card compact-card">
            <span className="mono-badge">
              {liveBillingReady
                ? `Gateway: ${billingProvider.toUpperCase()} LIVE`
                : 'Gateway: Local Sandbox'}
            </span>
            <p className="card-body">
              {liveBillingReady
                ? 'Verified merchant gateway credentials are active.'
                : 'Configure RAZORPAY_KEY_ID or STRIPE_SECRET_KEY in .env to process real commercial charges.'}
            </p>
          </div>

          <div className="obsidian-card compact-card">
            {user && status ? (
              <>
                <span className="mono-badge">
                  Account: {user.email} · {status.billing.tier.toUpperCase()}
                </span>
                <p className="card-body">
                  Credits remaining: {status.billing.creditsRemaining.toLocaleString()} /{' '}
                  {status.billing.creditsMonthlyQuota.toLocaleString()} ops
                </p>
              </>
            ) : (
              <div className="signed-out-prompt">
                <div>
                  <span className="mono-badge">Account status</span>
                  <p className="card-body">
                    {loading
                      ? 'Checking account status...'
                      : 'Sign in or create an account to attach a subscription.'}
                  </p>
                </div>
                <div className="cta-pair">
                  <button
                    type="button"
                    className="btn-secondary-outline btn-sm"
                    onClick={() => onNavigate('/signin', { next: '/payment', plan: selectedTier })}
                  >
                    Sign in
                  </button>
                  <button
                    type="button"
                    className="btn-primary-solid btn-sm"
                    onClick={() => onNavigate('/signup', { next: '/payment', plan: selectedTier })}
                  >
                    Sign up
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {errorMsg && (
        <div className="feedback-alert is-error" role="alert">
          {errorMsg}
        </div>
      )}

      {portalMessage && (
        <div className="feedback-alert is-info" role="status">
          {portalMessage}
        </div>
      )}

      {/* Plan Selection Form */}
      <form onSubmit={handleCheckout} className="payment-layout" aria-labelledby="payment-heading">
        <fieldset className="plans-fieldset">
          <legend className="visually-hidden">Select subscription tier</legend>
          <div className="payment-plans-grid">
            {selfServePlans.map((plan) => {
              const isSelected = selectedTier === plan.tier
              return (
                <label
                  key={plan.tier}
                  className={`obsidian-card plan-option-card ${isSelected ? 'is-selected' : ''}`}
                >
                  <input
                    type="radio"
                    name="subscriptionTier"
                    value={plan.tier}
                    checked={isSelected}
                    onChange={() => setSelectedTier(plan.tier)}
                    className="visually-hidden"
                  />
                  <div>
                    <div className="plan-card-head">
                      <span className="plan-name-label">{plan.name}</span>
                      {plan.badge && <span className="plan-tag">{plan.badge}</span>}
                    </div>
                    <div className="plan-figure">
                      <span className="plan-amount">{formatPlanPrice(plan, currency)}</span>
                      <span className="plan-period">/ {plan.interval}</span>
                    </div>
                    <p className="mono-quota">{plan.monthlyQuota.toLocaleString()} ops / month</p>
                    {plan.features && (
                      <ul className="plan-features">
                        {plan.features.map((feat) => (
                          <li key={feat}>{feat}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <span className="plan-select-indicator">
                    {isSelected ? 'Selected' : 'Select plan'}
                  </span>
                </label>
              )
            })}
          </div>

          {enterprisePlan && (
            <label
              className={`obsidian-card enterprise-option-row ${selectedTier === 'enterprise' ? 'is-selected' : ''}`}
            >
              <input
                type="radio"
                name="subscriptionTier"
                value="enterprise"
                checked={selectedTier === 'enterprise'}
                onChange={() => setSelectedTier('enterprise')}
                className="visually-hidden"
              />
              <div>
                <strong>{enterprisePlan.name}</strong>
                <span className="enterprise-summary">
                  {formatPlanPrice(enterprisePlan, currency)} / {enterprisePlan.interval} ·{' '}
                  {enterprisePlan.monthlyQuota.toLocaleString()} ops / month · Audit ledger export &amp;
                  99.9% SLA
                </span>
              </div>
              <span className="plan-select-indicator">
                {selectedTier === 'enterprise' ? 'Selected' : 'Select Enterprise'}
              </span>
            </label>
          )}
        </fieldset>

        {/* Checkout Summary Panel */}
        <aside className="obsidian-card checkout-summary-card" aria-label="Order summary">
          <p className="section-label">Order Summary</p>
          <h2 className="card-title">{activePlan?.name}</h2>

          <dl className="summary-dl">
            <div className="summary-row">
              <dt>Billing cycle</dt>
              <dd>Monthly, cancel anytime</dd>
            </div>
            <div className="summary-row">
              <dt>Monthly quota</dt>
              <dd>{activePlan ? `${activePlan.monthlyQuota.toLocaleString()} ops` : '—'}</dd>
            </div>
            <div className="summary-row">
              <dt>Payment rail</dt>
              <dd>
                {currency === 'INR'
                  ? 'Razorpay (UPI, QR, Cards, NetBanking)'
                  : 'Stripe (Cards & Apple/Google Pay)'}
              </dd>
            </div>
            <div className="summary-row summary-total">
              <dt>Total due today</dt>
              <dd>{activePlan ? formatPlanPrice(activePlan, currency) : '—'}</dd>
            </div>
          </dl>

          <button type="submit" className="btn-primary-solid btn-full" disabled={submitting}>
            {payButtonLabel}
          </button>

          {user && (
            <button
              type="button"
              className="btn-secondary-outline btn-full"
              disabled={submitting}
              onClick={handleOpenPortal}
            >
              Manage existing subscription
            </button>
          )}

          {checkoutResult && (
            <div className="checkout-result-box" role="status">
              <p className="checkout-result-title">
                Checkout session prepared ({checkoutResult.provider})
              </p>
              <p className="checkout-result-meta">
                Session ID: <code>{checkoutResult.sessionId}</code>
              </p>
              <a
                href={checkoutResult.checkoutUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="checkout-link"
              >
                Continue to checkout URL
              </a>
            </div>
          )}
        </aside>
      </form>
    </div>
  )
}

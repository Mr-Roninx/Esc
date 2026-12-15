import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  apiFetch,
  ApiError,
  changePasswordAccount,
  issueCliToken,
  type AccountUser,
  type BillingPlan,
  type BillingStatusResponse,
  type CheckoutResponse,
  type CliTokenResponse,
  type PlansResponse,
} from './api'
import type { AppRoute } from './LandingPage'

export interface PaymentPageProps {
  user: AccountUser | null
  initialPlan?: string
  onNavigate: (route: AppRoute, options?: { plan?: string; next?: string }) => void
}

const FALLBACK_PLANS: BillingPlan[] = [
  {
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
  {
    tier: 'standard',
    name: 'Standard',
    priceInr: 49,
    currency: 'INR',
    interval: 'month',
    monthlyQuota: 25000,
    badge: 'POPULAR',
    features: [
      'Single workspace real-time watcher (<50ms)',
      '25,000 monthly operational compute credits',
      'Full control-flow logic tree extraction',
      'Razorpay UPI, QR, Cards & NetBanking',
    ],
  },
  {
    tier: 'pro',
    name: 'Pro',
    priceInr: 149,
    currency: 'INR',
    interval: 'month',
    monthlyQuota: 100000,
    badge: 'PRO',
    features: [
      'Everything in Standard',
      'Unlimited local & cross-repo workspaces',
      '100,000 monthly operational compute credits',
      'GitHub PR blast-radius checks & multi-device sync',
    ],
  },
]

function formatInrPrice(plan: BillingPlan): string {
  return `₹${(plan.priceInr ?? 0).toLocaleString('en-IN')}`
}

function formatActivityLabel(op: string): string {
  return op.replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase())
}

export const PaymentPage: React.FC<PaymentPageProps> = ({
  user,
  initialPlan,
  onNavigate,
}) => {
  const [plans, setPlans] = useState<BillingPlan[]>(FALLBACK_PLANS)
  const [billingProvider, setBillingProvider] = useState<'razorpay' | 'simulated'>('simulated')
  const [availableProviders, setAvailableProviders] = useState<{ razorpay: boolean }>({
    razorpay: false,
  })
  const [liveBillingReady, setLiveBillingReady] = useState(false)
  const [selectedTier, setSelectedTier] = useState<BillingPlan['tier']>(() => {
    if (
      initialPlan === 'free' ||
      initialPlan === 'standard' ||
      initialPlan === 'pro'
    ) {
      return initialPlan
    }
    return 'standard'
  })

  const [status, setStatus] = useState<BillingStatusResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [issuingToken, setIssuingToken] = useState(false)
  const [cliTokenResult, setCliTokenResult] = useState<CliTokenResponse | null>(null)
  const [copiedCli, setCopiedCli] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [checkoutResult, setCheckoutResult] = useState<CheckoutResponse | null>(null)
  const [portalMessage, setPortalMessage] = useState<string | null>(null)

  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [passwordStatus, setPasswordStatus] = useState<{ ok: boolean; text: string } | null>(null)
  const [changingPassword, setChangingPassword] = useState(false)

  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    }
  }, [])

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
      if (plansRes.availableProviders) {
        setAvailableProviders(plansRes.availableProviders)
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

  const activePlan = plans.find((p) => p.tier === selectedTier) || plans[0]

  const handleCheckout = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!activePlan) return

    if (!user) {
      onNavigate('/signin', { plan: activePlan.tier, next: '/payment' })
      return
    }

    if (activePlan.tier === 'free') {
      setCheckoutResult(null)
      setPortalMessage('Your account already includes Free access (1,000 ops/mo).')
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

  const handleIssueCliToken = async () => {
    setIssuingToken(true)
    setErrorMsg(null)
    setCopiedCli(false)
    try {
      const issued = await issueCliToken()
      setCliTokenResult(issued)
      await loadBillingData()
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to generate CLI key')
    } finally {
      setIssuingToken(false)
    }
  }

  const handleCopyCliCmd = (cmd: string) => {
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(cmd)
    }
    setCopiedCli(true)
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    copyTimerRef.current = setTimeout(() => setCopiedCli(false), 1800)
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

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault()
    setPasswordStatus(null)
    if (!currentPassword || newPassword.length < 8) {
      setPasswordStatus({
        ok: false,
        text: 'Enter your current password and a new password of at least 8 characters.',
      })
      return
    }
    setChangingPassword(true)
    try {
      const res = await changePasswordAccount({ currentPassword, newPassword })
      setCurrentPassword('')
      setNewPassword('')
      setPasswordStatus({ ok: true, text: res.message })
    } catch (err) {
      setPasswordStatus({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to update password.',
      })
    } finally {
      setChangingPassword(false)
    }
  }

  const quotaPct = status
    ? Math.max(
        0,
        Math.min(
          100,
          status.billing.creditsMonthlyQuota > 0
            ? Math.round((status.billing.creditsRemaining / status.billing.creditsMonthlyQuota) * 100)
            : 0
        )
      )
    : 100

  const payButtonLabel = !user
    ? `Sign in to pay (${activePlan ? formatInrPrice(activePlan) : ''})`
    : activePlan?.tier === 'free'
      ? 'Continue on Free tier'
      : submitting
        ? 'Creating Razorpay link...'
        : `Pay ${formatInrPrice(activePlan)} / ${activePlan.interval} via Razorpay`

  return (
    <div className="page-container">
      <section className="page-header-block" aria-labelledby="payment-heading">
        <div className="payment-title-row">
          <div>
            <p className="section-label">Razorpay Billing Dashboard</p>
            <h1 id="payment-heading" className="page-title">
              Plans &amp; payment dashboard
            </h1>
            <p className="page-subtitle">
              Instant INR billing settled via Razorpay UPI, QR, Cards, and NetBanking.
            </p>
          </div>

          <div className="razorpay-rail-chip" aria-label="Payment gateway currency">
            INR (₹) · Razorpay
          </div>
        </div>

        {/* Account & Gateway Status Strip */}
        <div className="status-banner-grid">
          <div className="obsidian-card compact-card">
            <span className="mono-badge">
              {availableProviders.razorpay || liveBillingReady
                ? 'Gateway: RAZORPAY LIVE (INR)'
                : `Gateway: ${billingProvider === 'razorpay' ? 'RAZORPAY' : 'LOCAL SANDBOX'} (INR)`}
            </span>
            <p className="card-body">
              {liveBillingReady
                ? 'Verified Razorpay merchant keys active for UPI, QR, Cards & NetBanking.'
                : 'Configure RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, and RAZORPAY_WEBHOOK_SECRET in .env to accept live INR payments.'}
            </p>
          </div>

          <div className="obsidian-card compact-card">
            {user && status ? (
              <div className="quota-dashboard-summary">
                <div className="quota-header-row">
                  <span className="mono-badge">
                    {user.email} · {status.billing.tier.toUpperCase()}
                  </span>
                  <span
                    className={`status-pill ${status.billing.status === 'active' ? 'is-healthy' : 'is-warn'}`}
                  >
                    {status.billing.status.toUpperCase()}
                  </span>
                </div>
                <p className="card-body">
                  Credits remaining: <strong>{status.billing.creditsRemaining.toLocaleString('en-IN')}</strong> /{' '}
                  {status.billing.creditsMonthlyQuota.toLocaleString('en-IN')} ops ({quotaPct}%)
                </p>
                <div
                  className="quota-meter-track"
                  role="progressbar"
                  aria-valuenow={quotaPct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label="Monthly quota remaining"
                >
                  <div className="quota-meter-fill" style={{ width: `${quotaPct}%` }} />
                </div>
              </div>
            ) : (
              <div className="signed-out-prompt">
                <div>
                  <span className="mono-badge">Account status</span>
                  <p className="card-body">
                    {loading
                      ? 'Checking account status...'
                      : 'Sign in or create an account to manage Razorpay billing and quota.'}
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
            {plans.map((plan) => {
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
                      <span className="plan-amount">{formatInrPrice(plan)}</span>
                      <span className="plan-period">/ {plan.interval}</span>
                    </div>
                    <p className="mono-quota">{plan.monthlyQuota.toLocaleString('en-IN')} ops / month</p>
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
              <dd>{activePlan ? `${activePlan.monthlyQuota.toLocaleString('en-IN')} ops` : '—'}</dd>
            </div>
            <div className="summary-row">
              <dt>Payment rail</dt>
              <dd>Razorpay (UPI, QR, Cards, NetBanking)</dd>
            </div>
            <div className="summary-row summary-total">
              <dt>Total due today</dt>
              <dd>{activePlan ? formatInrPrice(activePlan) : '—'}</dd>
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

          {user && (
            <div className="cli-license-box">
              <p className="section-label">Local CLI &amp; MCP Key</p>
              <p className="card-body">
                Bind your paid account to your local Esc CLI and MCP server. Rotating replaces any
                prior key.
              </p>
              <button
                type="button"
                className="btn-secondary-outline btn-sm btn-full"
                disabled={issuingToken}
                onClick={handleIssueCliToken}
              >
                {issuingToken
                  ? 'Issuing CLI key...'
                  : cliTokenResult
                    ? 'Rotate CLI / MCP key'
                    : 'Generate CLI / MCP key'}
              </button>
              {cliTokenResult && (
                <div className="cli-token-reveal" role="status">
                  <code>{cliTokenResult.cliCommand}</code>
                  <button
                    type="button"
                    className="btn-copy-inline"
                    onClick={() => handleCopyCliCmd(cliTokenResult.cliCommand)}
                    aria-label="Copy CLI activation command"
                  >
                    {copiedCli ? 'Copied' : 'Copy'}
                  </button>
                </div>
              )}
            </div>
          )}
        </aside>
      </form>

      {user && (
        <section
          className="dashboard-extras-grid"
          aria-label="Recent billing activity and account security"
        >
          <div className="obsidian-card">
            <p className="section-label">Billing Ledger</p>
            <h2 className="card-title">Recent billing activity</h2>
            {status?.recentActivity && status.recentActivity.length > 0 ? (
              <ul className="activity-list">
                {status.recentActivity.map((entry, idx) => (
                  <li key={`${entry.ts}-${idx}`} className="activity-row">
                    <div>
                      <span className="activity-op">{formatActivityLabel(entry.op)}</span>
                      <span className="activity-ts">
                        {new Date(entry.ts).toLocaleString()} · {entry.tier.toUpperCase()}
                      </span>
                    </div>
                    <span className="activity-balance">
                      {entry.remaining.toLocaleString('en-IN')} ops
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="card-body">
                No payment or usage ledger events recorded yet for this account.
              </p>
            )}
          </div>

          <div className="obsidian-card">
            <p className="section-label">Account Security</p>
            <h2 className="card-title">Update password</h2>
            <p className="card-body">
              Rotating your password immediately signs out any other active browser sessions.
            </p>
            {passwordStatus && (
              <div
                className={`feedback-alert ${passwordStatus.ok ? 'is-info' : 'is-error'}`}
                role={passwordStatus.ok ? 'status' : 'alert'}
              >
                {passwordStatus.text}
              </div>
            )}
            <form onSubmit={handleChangePassword} className="inline-password-form" noValidate>
              <div className="form-field">
                <label htmlFor="dash-current-password" className="form-label">
                  Current password
                </label>
                <input
                  id="dash-current-password"
                  type="password"
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="form-input"
                />
              </div>
              <div className="form-field">
                <label htmlFor="dash-new-password" className="form-label">
                  New password
                </label>
                <input
                  id="dash-new-password"
                  type="password"
                  autoComplete="new-password"
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="form-input"
                />
              </div>
              <button
                type="submit"
                className="btn-secondary-outline btn-sm"
                disabled={changingPassword}
              >
                {changingPassword ? 'Updating...' : 'Update password'}
              </button>
            </form>
          </div>
        </section>
      )}
    </div>
  )
}

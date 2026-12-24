import React, { useEffect, useRef, useState } from 'react'
import { apiFetch, type AccountUser, type BillingPlan, type CheckoutResponse } from './api'
import type { AppRoute } from './LandingPage'
import { PLAN_LINES, price, usePlans } from './landing/plans'
import { Tiles } from './account/Tiles'
import { count, STATUS_PROBLEM } from './account/format'
import { useBillingStatus } from './account/useBillingStatus'
import './landing/landing.css'
import './account/account.css'

export interface PaymentPageProps {
  user: AccountUser | null
  checkingAccount: boolean
  initialPlan?: string
  onNavigate: (route: AppRoute, options?: { plan?: string; next?: string }) => void
}

const ACTIONS_PER_TILE = 1000
const TIERS: BillingPlan['tier'][] = ['free', 'standard', 'pro']
const asTier = (value?: string | null) => TIERS.find((tier) => tier === value)

/** The plan someone was paying for, when checkout has just sent them back here. */
function returnedFromCheckout() {
  const params = new URLSearchParams(window.location.search)
  return params.get('checkout') === 'success' ? asTier(params.get('tier')) : undefined
}

export const PaymentPage: React.FC<PaymentPageProps> = ({ user, checkingAccount, initialPlan, onNavigate }) => {
  const { plans, testMode, failed } = usePlans()
  const { status, error: statusError, reload } = useBillingStatus(user)
  const [paidFor] = useState(returnedFromCheckout)
  const [tier, setTier] = useState<BillingPlan['tier']>(asTier(initialPlan) ?? paidFor ?? 'standard')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [checkout, setCheckout] = useState<CheckoutResponse | null>(null)
  const checkoutLink = useRef<HTMLAnchorElement>(null)

  // The pay button has just been replaced by this link, so keyboard focus moves with it
  useEffect(() => {
    if (checkout) checkoutLink.current?.focus()
  }, [checkout])

  const chosen = plans?.find((plan) => plan.tier === tier)
  const billing = status?.billing
  const problem = billing && STATUS_PROBLEM[billing.status]
  const planIsLive = Boolean(paidFor && billing?.tier === paidFor && billing.status === 'active')

  const choose = (next: BillingPlan['tier']) => {
    setTier(next)
    setCheckout(null)
    setError(null)
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!chosen) return
    if (chosen.tier === 'free') {
      onNavigate(user ? '/usage' : '/signup', user ? undefined : { next: '/usage' })
      return
    }
    if (!user) {
      onNavigate('/signin', { plan: chosen.tier, next: '/payment' })
      return
    }

    setSubmitting(true)
    setError(null)
    try {
      const origin = window.location.origin
      setCheckout(
        await apiFetch<CheckoutResponse>('/api/billing/checkout', {
          method: 'POST',
          body: JSON.stringify({
            tier: chosen.tier,
            successUrl: `${origin}/payment?checkout=success&tier=${chosen.tier}`,
            cancelUrl: `${origin}/payment?checkout=canceled`,
          }),
        })
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Checkout didn’t open. Try again.')
    } finally {
      setSubmitting(false)
    }
  }

  const submitLabel = () => {
    if (!chosen) return failed ? 'Unavailable' : 'Loading'
    if (submitting) return 'Opening checkout'
    if (chosen.tier === 'free') return user ? 'See usage' : 'Create account'
    return user || checkingAccount ? `Pay ${price(chosen)}` : `Sign in to pay ${price(chosen)}`
  }

  return (
    <div className="esc-ui acct">
      <h1 id="payment-heading">Pick your size.</h1>
      <p className="tiles-key">
        <i data-lit aria-hidden="true" /> One tile is {count(ACTIONS_PER_TILE)} actions a month.
      </p>

      {failed && (
        <p className="notice is-error" role="alert">
          Plans didn’t load. Refresh to try again.
        </p>
      )}
      {(error || statusError) && (
        <p className="notice is-error" role="alert">
          {error || statusError}
        </p>
      )}
      {problem && !paidFor && <p className="notice is-error">{problem}</p>}
      {paidFor && user && status && plans && (
        <div className="notice" role="status">
          {planIsLive
            ? 'Payment confirmed. Your plan is ready.'
            : testMode
              ? 'Test mode. No money was taken and your plan didn’t change.'
              : 'If you’ve paid, your plan updates once Razorpay confirms it.'}
          {!planIsLive && !testMode && (
            <button type="button" className="acct-small" onClick={() => void reload()}>
              Check again
            </button>
          )}
        </div>
      )}

      <form className="pay-form" onSubmit={handleSubmit} aria-labelledby="payment-heading">
        <fieldset>
          <legend className="visually-hidden">Plan</legend>
          {!plans && !failed && TIERS.map((key) => <Tiles key={key} lit={0} />)}
          {plans?.map((plan) => (
            <label key={plan.tier} className="pay-plan">
              <input
                type="radio"
                name="plan"
                value={plan.tier}
                className="visually-hidden"
                checked={plan.tier === tier}
                onChange={() => choose(plan.tier)}
              />
              <Tiles lit={plan.monthlyQuota / ACTIONS_PER_TILE} />
              <span className="pay-name">{plan.name}</span>
              <strong>{price(plan)}</strong>
              <span className="pay-line">{PLAN_LINES[plan.tier]}</span>
              <span className="pay-line">
                {count(plan.monthlyQuota)} actions a month.
                {billing?.tier === plan.tier && <b> Your plan.</b>}
              </span>
            </label>
          ))}
        </fieldset>

        <div className="pay-total">
          <p className="pay-due">
            <span>Pay today</span> <strong>{chosen && price(chosen)}</strong>
          </p>
          <p className="pay-note">
            {chosen?.tier === 'free'
              ? 'No card needed.'
              : testMode
                ? 'Test mode. No money is taken.'
                : 'One payment covers 30 days. It doesn’t renew by itself. UPI, cards and net banking through Razorpay.'}{' '}
            {chosen && chosen.tier !== 'free' && (
              <>
                By paying you agree to the <a href="/terms">terms</a> and <a href="/refunds">refund policy</a>.
              </>
            )}
          </p>
          {checkout ? (
            <div className="pay-ready" role="status">
              {/* Same tab: sign-in is kept per tab, so a new one would come back signed out */}
              <a ref={checkoutLink} className="acct-main" href={checkout.checkoutUrl}>
                Continue to payment
              </a>
              <p>Session ID: {checkout.sessionId}</p>
            </div>
          ) : (
            <button type="submit" className="acct-main" disabled={submitting || !chosen || checkingAccount}>
              {submitLabel()}
            </button>
          )}
        </div>
      </form>
    </div>
  )
}

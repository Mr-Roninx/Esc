/**
 * Esc Billing Provider Interface & Implementations
 * Supports:
 * 1. SimulatedBillingProvider (offline local deterministic sandbox for development & tests)
 * 2. StripeBillingProvider (live Stripe Checkout & Customer Portal integration via native HTTPS)
 */

import * as https from 'https'
import * as crypto from 'crypto'
import { RazorpayBillingProvider } from './razorpay'
import { verifyStripeWebhook } from './webhook-signature'
import {
  SubscriptionTier,
  CheckoutSessionResult,
  PortalSessionResult,
  BILLING_PLANS,
  BillingProvider,
} from './types'
import { isWebhookProcessed, markWebhookProcessed } from './processed-webhooks'
import { upgradeKeyTier, topUpKeyCredits, setPaymentStatus } from './quota'

export { isWebhookProcessed, markWebhookProcessed }
export type { BillingProvider }

/**
 * Deterministic Local Simulated Billing Provider (Offline & Dev Sandbox)
 */
export class SimulatedBillingProvider implements BillingProvider {
  public name = 'simulated' as const

  constructor(private projectRoot: string = process.cwd()) {}

  async createCheckoutSession(
    keyId: string,
    tier: SubscriptionTier,
    urls?: { successUrl?: string; cancelUrl?: string }
  ): Promise<CheckoutSessionResult> {
    const sessionId = `cs_sim_${crypto.randomBytes(12).toString('hex')}`
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
    const _plan = BILLING_PLANS[tier] || BILLING_PLANS.free

    const checkoutUrl = urls?.successUrl || `http://localhost:3100/?tab=billing&session_id=${sessionId}&tier=${tier}`

    return {
      sessionId,
      checkoutUrl,
      expiresAt,
      tier,
      provider: 'simulated',
    }
  }

  async createPortalSession(
    customerId: string,
    returnUrl?: string
  ): Promise<PortalSessionResult> {
    return {
      portalUrl: returnUrl || `http://localhost:3100/?tab=billing&portal=active&customer=${customerId}`,
      provider: 'simulated',
    }
  }

  async handleWebhook(
    payload: any,
    _signature?: string
  ): Promise<{ event: string; handled: boolean; details?: any }> {
    const eventType = payload?.type || payload?.event || 'checkout.session.completed'
    const eventId = payload?.id
    if (eventId && isWebhookProcessed(eventId, this.projectRoot)) {
      return { event: eventType, handled: true, details: { idempotentDuplicate: true } }
    }

    const keyId = payload?.data?.object?.client_reference_id || payload?.keyId

    if (!keyId) {
      return { event: eventType, handled: false, details: 'Missing keyId in webhook payload' }
    }

    let result: { event: string; handled: boolean; details?: any }

    const rawTier =
      payload?.data?.object?.metadata?.tier ||
      payload?.payload?.payment?.entity?.notes?.tier ||
      payload?.tier ||
      'launch'
    if (typeof rawTier !== 'string' || !(rawTier in BILLING_PLANS)) {
      return { event: eventType, handled: false, details: `Invalid tier in webhook payload: ${String(rawTier)}` }
    }

    switch (eventType) {
      case 'checkout.session.completed':
      case 'order.paid':
      case 'payment.captured': {
        const tier = rawTier as SubscriptionTier
        const upgraded = upgradeKeyTier(
          keyId,
          tier,
          {
            customerId: payload?.data?.object?.customer || payload?.payload?.payment?.entity?.customer_id || `cus_sim_${Date.now()}`,
            subscriptionId: payload?.data?.object?.subscription || payload?.payload?.payment?.entity?.order_id || `sub_sim_${Date.now()}`,
            paymentProvider: 'simulated',
          },
          this.projectRoot
        )
        result = { event: eventType, handled: true, details: { upgraded: Boolean(upgraded), tier } }
        break
      }

      case 'invoice.payment_failed': {
        setPaymentStatus(keyId, 'past_due', this.projectRoot)
        result = { event: eventType, handled: true, details: { status: 'past_due' } }
        break
      }

      case 'invoice.payment_succeeded': {
        setPaymentStatus(keyId, 'active', this.projectRoot)
        result = { event: eventType, handled: true, details: { status: 'active' } }
        break
      }

      case 'customer.subscription.deleted': {
        setPaymentStatus(keyId, 'canceled', this.projectRoot)
        result = { event: eventType, handled: true, details: { status: 'canceled' } }
        break
      }

      default:
        result = { event: eventType, handled: true, details: 'Unhandled event acknowledged' }
        break
    }

    if (eventId) {
      markWebhookProcessed(eventId, this.projectRoot)
    }

    return result
  }

  async topUp(
    keyId: string,
    amountUsd: number
  ): Promise<{ success: boolean; creditsAdded: number; newBalance: number }> {
    if (!Number.isFinite(amountUsd) || amountUsd <= 0 || amountUsd > 10_000) {
      return { success: false, creditsAdded: 0, newBalance: 0 }
    }
    // 1 USD = 1,000 extra operational credits
    const creditsToAdd = Math.max(1000, Math.round(amountUsd * 1000))
    const updated = topUpKeyCredits(keyId, creditsToAdd, this.projectRoot)
    if (!updated || !updated.billing) {
      return { success: false, creditsAdded: 0, newBalance: 0 }
    }
    return {
      success: true,
      creditsAdded: creditsToAdd,
      newBalance: updated.billing.creditsRemaining,
    }
  }
}

/**
 * Production Stripe Billing Provider via native HTTPS
 */
export class StripeBillingProvider implements BillingProvider {
  public name = 'stripe' as const

  constructor(
    private apiKey: string,
    private webhookSecret?: string,
    private projectRoot: string = process.cwd()
  ) {}

  private async makeStripeRequest(endpoint: string, method: string, data?: Record<string, string>): Promise<any> {
    return new Promise((resolve, reject) => {
      const postBody = data ? new URLSearchParams(data).toString() : ''
      const options: https.RequestOptions = {
        hostname: 'api.stripe.com',
        port: 443,
        path: endpoint,
        method,
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/x-www-form-urlencoded',
          'Content-Length': Buffer.byteLength(postBody),
        },
      }

      const req = https.request(options, (res) => {
        let body = ''
        let bytes = 0
        res.on('data', (chunk) => {
          bytes += chunk.length
          if (bytes > 1024 * 1024) { req.destroy(new Error('Stripe response too large')); return }
          body += chunk
        })
        res.on('error', reject)
        res.on('aborted', () => reject(new Error('Stripe response aborted')))
        res.on('end', () => {
          try {
            const parsed = JSON.parse(body)
            if (res.statusCode && res.statusCode >= 400) {
              reject(new Error(parsed.error?.message || `Stripe API error: ${res.statusCode}`))
            } else {
              resolve(parsed)
            }
          } catch (_errr) {
            reject(new Error('Failed to parse Stripe response'))
          }
        })
      })

      req.on('error', (err) => reject(err))
      req.setTimeout(15000, () => req.destroy(new Error('Stripe request timed out')))
      if (postBody) {
        req.write(postBody)
      }
      req.end()
    })
  }

  async createCheckoutSession(
    keyId: string,
    tier: SubscriptionTier,
    urls?: { successUrl?: string; cancelUrl?: string }
  ): Promise<CheckoutSessionResult> {
    const plan = BILLING_PLANS[tier] || BILLING_PLANS.free
    const priceId = plan.stripePriceId || 'price_esc_pro_monthly'

    const successUrl = urls?.successUrl || 'http://localhost:3100/?tab=billing&session_id={CHECKOUT_SESSION_ID}'
    const cancelUrl = urls?.cancelUrl || 'http://localhost:3100/?tab=billing&canceled=true'

    try {
      const resp = await this.makeStripeRequest('/v1/checkout/sessions', 'POST', {
        mode: 'subscription',
        'line_items[0][price]': priceId,
        'line_items[0][quantity]': '1',
        success_url: successUrl,
        cancel_url: cancelUrl,
        client_reference_id: keyId,
        'metadata[keyId]': keyId,
        'metadata[tier]': tier,
      })

      return {
        sessionId: resp.id,
        checkoutUrl: resp.url,
        expiresAt: new Date(resp.expires_at * 1000).toISOString(),
        tier,
        provider: 'stripe',
      }
    } catch {
      throw new Error('Stripe checkout unavailable')
    }
  }

  async createPortalSession(
    customerId: string,
    returnUrl?: string
  ): Promise<PortalSessionResult> {
    const finalReturnUrl = returnUrl || 'http://localhost:3100/?tab=billing'

    try {
      const resp = await this.makeStripeRequest('/v1/billing_portal/sessions', 'POST', {
        customer: customerId,
        return_url: finalReturnUrl,
      })
      return {
        portalUrl: resp.url,
        provider: 'stripe',
      }
    } catch {
      throw new Error('Stripe billing portal unavailable')
    }
  }

  async handleWebhook(
    payload: any,
    signature?: string,
    rawBody?: string
  ): Promise<{ event: string; handled: boolean; details?: any }> {
    if (!this.webhookSecret || !signature || !rawBody || !verifyStripeWebhook(rawBody, signature, this.webhookSecret)) {
      return { event: 'unknown', handled: false, details: 'Invalid Stripe signature' }
    }
    // Never process a caller-supplied object that differs from the signed bytes.
    try { payload = JSON.parse(rawBody) } catch { return { event: 'unknown', handled: false } }

    const eventType = payload?.type
    if (typeof eventType !== 'string' || !eventType) {
      return { event: 'unknown', handled: false, details: 'Missing Stripe event type' }
    }
    const eventId = typeof payload?.id === 'string' ? payload.id : undefined
    if (eventId && isWebhookProcessed(eventId, this.projectRoot)) {
      return { event: eventType, handled: true, details: { idempotentDuplicate: true } }
    }

    const keyId = payload?.data?.object?.client_reference_id || payload?.keyId
    if (!keyId || typeof keyId !== 'string') {
      return { event: eventType, handled: false, details: 'Missing keyId in Stripe webhook payload' }
    }

    let result: { event: string; handled: boolean; details?: any }

    switch (eventType) {
      case 'checkout.session.completed': {
        const rawTier = payload?.data?.object?.metadata?.tier || payload?.tier
        if (typeof rawTier !== 'string' || !(rawTier in BILLING_PLANS) || rawTier === 'free') {
          return { event: eventType, handled: false, details: `Invalid Stripe tier: ${String(rawTier)}` }
        }
        const tier = rawTier as SubscriptionTier
        const upgraded = upgradeKeyTier(
          keyId,
          tier,
          {
            customerId: payload?.data?.object?.customer || `cus_stripe_${Date.now()}`,
            subscriptionId: payload?.data?.object?.subscription || `sub_stripe_${Date.now()}`,
            paymentProvider: 'stripe',
          },
          this.projectRoot
        )
        result = { event: eventType, handled: true, details: { upgraded: Boolean(upgraded), tier } }
        break
      }

      case 'invoice.payment_failed': {
        setPaymentStatus(keyId, 'past_due', this.projectRoot)
        result = { event: eventType, handled: true, details: { status: 'past_due' } }
        break
      }

      case 'invoice.payment_succeeded': {
        setPaymentStatus(keyId, 'active', this.projectRoot)
        result = { event: eventType, handled: true, details: { status: 'active' } }
        break
      }

      case 'customer.subscription.deleted': {
        setPaymentStatus(keyId, 'canceled', this.projectRoot)
        result = { event: eventType, handled: true, details: { status: 'canceled' } }
        break
      }

      default:
        result = { event: eventType, handled: true, details: 'Unhandled Stripe event acknowledged' }
        break
    }

    if (eventId) {
      markWebhookProcessed(eventId, this.projectRoot)
    }
    return result
  }

  async topUp(
    _keyId: string,
    _amountUsd: number
  ): Promise<{ success: boolean; creditsAdded: number; newBalance: number }> {
    throw new Error('Live Stripe credit top-ups require a verified payment workflow')
  }
}

export { RazorpayBillingProvider } from './razorpay'

/**
 * Returns the appropriate billing provider based on environment & configuration.
 */
export function getBillingProvider(projectRoot: string = process.cwd()): BillingProvider {
  const razorpayKey = process.env.RAZORPAY_KEY_ID
  const razorpaySecret = process.env.RAZORPAY_KEY_SECRET
  const razorpayWebhook = process.env.RAZORPAY_WEBHOOK_SECRET

  if (razorpayKey && razorpaySecret) {
    return new RazorpayBillingProvider(
      { keyId: razorpayKey, keySecret: razorpaySecret, webhookSecret: razorpayWebhook },
      projectRoot
    )
  }

  const stripeKey = process.env.STRIPE_SECRET_KEY
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET

  if (stripeKey && stripeKey.startsWith('sk_')) {
    return new StripeBillingProvider(stripeKey, webhookSecret, projectRoot)
  }

  return new SimulatedBillingProvider(projectRoot)
}

/**
 * Esc Billing Provider Interface & Implementations
 * Supports:
 * 1. SimulatedBillingProvider (offline local deterministic sandbox for development & tests)
 * 2. RazorpayBillingProvider (live Razorpay INR Payment Links & Webhook settlement)
 */

import * as crypto from 'crypto'
import { accountServer } from '../account/client'
import { RazorpayBillingProvider } from './razorpay'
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

  /** Test payments may not unlock plans in a build that sells them. */
  private assertTestSetup(): void {
    if (accountServer()) throw new Error(`Test payments are off. Choose a plan at ${accountServer()}/payment`)
  }

  async handleWebhook(
    payload: any,
    _signature?: string
  ): Promise<{ event: string; handled: boolean; details?: any }> {
    this.assertTestSetup()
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
      'standard'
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
    this.assertTestSetup()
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

export { RazorpayBillingProvider } from './razorpay'

export function getConfiguredGateways(): { razorpay: boolean } {
  const razorpay = Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET)
  return { razorpay }
}

/**
 * Returns the active billing provider: Razorpay when configured, otherwise local simulated sandbox.
 */
export function getBillingProvider(
  projectRoot: string = process.cwd(),
): BillingProvider {
  const razorpayKey = process.env.RAZORPAY_KEY_ID
  const razorpaySecret = process.env.RAZORPAY_KEY_SECRET
  const razorpayWebhook = process.env.RAZORPAY_WEBHOOK_SECRET
  const hasRazorpay = Boolean(razorpayKey && razorpaySecret)

  if (hasRazorpay) {
    return new RazorpayBillingProvider(
      { keyId: razorpayKey, keySecret: razorpaySecret, webhookSecret: razorpayWebhook },
      projectRoot
    )
  }

  return new SimulatedBillingProvider(projectRoot)
}

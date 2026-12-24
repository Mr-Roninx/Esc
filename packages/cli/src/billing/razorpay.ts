/**
 * Esc Razorpay Billing Provider
 * Implements native Razorpay checkout, Orders API, Payment Links,
 * HMAC-SHA256 webhook signature verification, and idempotent transaction handling.
 */

import * as https from 'https'
import * as crypto from 'crypto'
import {
  SubscriptionTier,
  CheckoutSessionResult,
  PortalSessionResult,
  BillingProvider,
  BILLING_PLANS,
} from './types'
import { isWebhookProcessed, markWebhookProcessed } from './processed-webhooks'
import { upgradeKeyTier, topUpKeyCredits, recordPaymentFailure, endRefundedPeriod } from './quota'

export interface RazorpayConfig {
  keyId?: string
  keySecret?: string
  webhookSecret?: string
}

export class RazorpayBillingProvider implements BillingProvider {
  public name = 'razorpay' as const
  private keyId?: string
  private keySecret?: string
  private webhookSecret?: string

  constructor(
    config: RazorpayConfig = {},
    private projectRoot: string = process.cwd()
  ) {
    this.keyId = config.keyId || process.env.RAZORPAY_KEY_ID
    this.keySecret = config.keySecret || process.env.RAZORPAY_KEY_SECRET
    this.webhookSecret = config.webhookSecret || process.env.RAZORPAY_WEBHOOK_SECRET
  }

  private async makeRazorpayRequest(
    endpoint: string,
    method: string,
    data?: Record<string, any>
  ): Promise<any> {
    if (!this.keyId || !this.keySecret) {
      throw new Error('Razorpay credentials not configured')
    }

    return new Promise((resolve, reject) => {
      const postBody = data ? JSON.stringify(data) : ''
      const authHeader = Buffer.from(`${this.keyId}:${this.keySecret}`).toString('base64')

      const options: https.RequestOptions = {
        hostname: 'api.razorpay.com',
        port: 443,
        path: endpoint,
        method,
        headers: {
          Authorization: `Basic ${authHeader}`,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(postBody),
        },
      }

      const req = https.request(options, (res) => {
        let body = ''
        let bytes = 0
        res.on('data', (chunk) => {
          bytes += chunk.length
          if (bytes > 1024 * 1024) { req.destroy(new Error('Razorpay response too large')); return }
          body += chunk
        })
        res.on('error', reject)
        res.on('aborted', () => reject(new Error('Razorpay response aborted')))
        res.on('end', () => {
          try {
            const parsed = JSON.parse(body)
            if (res.statusCode && res.statusCode >= 400) {
              reject(new Error(parsed.error?.description || `Razorpay error: ${res.statusCode}`))
            } else {
              resolve(parsed)
            }
          } catch (_errr) {
            reject(new Error('Failed to parse Razorpay response'))
          }
        })
      })

      req.on('error', (err) => reject(err))
      req.setTimeout(15000, () => req.destroy(new Error('Razorpay request timed out')))
      if (postBody) {
        req.write(postBody)
      }
      req.end()
    })
  }

  async createCheckoutSession(
    keyId: string,
    tier: SubscriptionTier = 'standard',
    urls?: { successUrl?: string; cancelUrl?: string }
  ): Promise<CheckoutSessionResult> {
    const plan = BILLING_PLANS[tier]
    if (!plan || tier === 'free' || plan.priceInr === undefined || plan.priceInr <= 0) {
      throw new Error(`Unsupported Razorpay subscription tier: ${tier}`)
    }
    const amountInr = plan.priceInr
    const amountPaise = Math.round(amountInr * 100)
    const currency = 'INR'

    const orderPayload = {
      amount: amountPaise,
      currency,
      receipt: `rcpt_${keyId.replace(/^key-/, '')}_${Date.now().toString(36)}`,
      notes: {
        keyId,
        tier,
        planName: plan.name,
      },
    }

    try {
      if (this.keyId && this.keySecret) {
        const paymentLink = await this.makeRazorpayRequest('/v1/payment_links', 'POST', {
          amount: amountPaise,
          currency,
          description: `Esc ${plan.name} (${plan.monthlyQuota.toLocaleString()} ops/mo)`,
          notes: orderPayload.notes,
          ...(urls?.successUrl ? { callback_url: urls.successUrl, callback_method: 'get' } : {}),
        })
        return {
          sessionId: paymentLink.id,
          checkoutUrl: paymentLink.short_url || urls?.successUrl || `https://rzp.io/i/${paymentLink.id}`,
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
          tier,
          provider: 'razorpay',
          amountPaise,
          currency,
        }
      }
    } catch {
      throw new Error('Razorpay checkout unavailable')
    }

    const simOrderId = `order_rzp_${crypto.randomBytes(10).toString('hex')}`
    const callbackUrl =
      urls?.successUrl ||
      `http://localhost:3100/?tab=billing&order_id=${simOrderId}&tier=${tier}&amount=${amountInr}&status=success`

    return {
      sessionId: simOrderId,
      checkoutUrl: callbackUrl,
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      tier,
      provider: 'razorpay',
      amountPaise,
      currency,
    }
  }

  async createPortalSession(
    customerId: string,
    returnUrl?: string
  ): Promise<PortalSessionResult> {
    return {
      portalUrl: returnUrl || `http://localhost:3100/?tab=billing&portal=razorpay&customer=${customerId}`,
      provider: 'razorpay',
    }
  }

  verifyWebhookSignature(rawBody: string, signature: string): boolean {
    if (!this.webhookSecret || !/^[a-fA-F0-9]{64}$/.test(signature)) return false
    try {
      const hmac = crypto.createHmac('sha256', this.webhookSecret)
      const computed = hmac.update(rawBody).digest('hex')
      const a = Buffer.from(signature, 'hex')
      const b = Buffer.from(computed, 'hex')
      return a.length === b.length && crypto.timingSafeEqual(a, b)
    } catch {
      return false
    }
  }

  async handleWebhook(
    payload: any,
    signature?: string,
    rawBody?: string
  ): Promise<{ event: string; handled: boolean; details?: any }> {
    if (!rawBody || !signature || !this.verifyWebhookSignature(rawBody, signature)) {
      return { event: 'unknown', handled: false, details: 'Invalid Razorpay HMAC signature' }
    }
    try { payload = JSON.parse(rawBody) } catch { return { event: 'unknown', handled: false } }
    const eventType = payload?.event || payload?.type || 'payment.captured'
    const paymentEntity = payload?.payload?.payment?.entity
    const orderEntity = payload?.payload?.order?.entity
    const refundEntity = payload?.payload?.refund?.entity

    // One payment produces several events (failed, authorized, captured), so its id alone does not
    // identify an event. Razorpay's own event id is only in an unsigned header, so it is not used.
    const entityId = refundEntity?.id || paymentEntity?.id || orderEntity?.id
    const eventId = payload?.id || `${eventType}:${entityId || `rzp_evt_${Date.now()}`}`

    // payment.captured and order.paid both report the same money: credit it once.
    const settlementIds = [paymentEntity?.id, paymentEntity?.order_id, orderEntity?.id]
      .filter((id): id is string => typeof id === 'string' && id.length > 0)
      .map((id) => `settled:${id}`)
    const isPaymentOutcome =
      eventType === 'payment.captured' || eventType === 'order.paid' || eventType === 'payment.failed'
    const alreadySettled =
      isPaymentOutcome &&
      settlementIds.some((id) => isWebhookProcessed(id, this.projectRoot))

    // Webhook idempotency guard
    if (alreadySettled || isWebhookProcessed(eventId, this.projectRoot)) {
      return { event: eventType, handled: true, details: { idempotentDuplicate: true } }
    }

    const keyId =
      paymentEntity?.notes?.keyId ||
      orderEntity?.notes?.keyId ||
      payload?.keyId ||
      payload?.notes?.keyId

    if (!keyId) {
      // Bank downtime, or a payment for another app on the same Razorpay account. Answering with an
      // error would make Razorpay retry it and in the end switch the webhook off.
      return { event: eventType, handled: true, details: 'Not an Esc payment' }
    }

    const rawTier =
      paymentEntity?.notes?.tier ||
      orderEntity?.notes?.tier ||
      payload?.tier ||
      'standard'
    if (typeof rawTier !== 'string' || !(rawTier in BILLING_PLANS) || rawTier === 'free') {
      return { event: eventType, handled: false, details: `Invalid tier in Razorpay webhook: ${String(rawTier)}` }
    }
    const tier = rawTier as SubscriptionTier
    const expectedPaise = Math.round((BILLING_PLANS[tier].priceInr ?? 0) * 100)

    let result: { event: string; handled: boolean; details?: any }

    switch (eventType) {
      case 'payment.captured':
      case 'order.paid': {
        const entityAmount = paymentEntity?.amount ?? orderEntity?.amount
        const entityCurrency = paymentEntity?.currency ?? orderEntity?.currency
        if (entityCurrency && String(entityCurrency).toUpperCase() !== 'INR') {
          return { event: eventType, handled: false, details: `Unexpected currency: ${String(entityCurrency)}` }
        }
        if (typeof entityAmount === 'number' && expectedPaise > 0 && entityAmount < expectedPaise) {
          return { event: eventType, handled: false, details: `Insufficient payment amount: ${entityAmount} < ${expectedPaise}` }
        }
        const paidInr = typeof entityAmount === 'number' ? entityAmount / 100 : (BILLING_PLANS[tier].priceInr ?? 0)
        const paymentId = paymentEntity?.id || `pay_rzp_${Date.now()}`
        const orderId = orderEntity?.id || paymentEntity?.order_id || `order_rzp_${Date.now()}`

        const upgraded = upgradeKeyTier(
          keyId,
          tier,
          {
            customerId: paymentEntity?.customer_id || `cus_rzp_${Date.now()}`,
            subscriptionId: orderId,
            paymentProvider: 'razorpay',
          },
          this.projectRoot
        )

        if (!upgraded) {
          // Money was taken but nobody got a plan, so the owner has to refund it
          console.error(`[esc billing] Payment ${paymentId} matches no account. Refund it in Razorpay.`)
        }

        result = {
          event: eventType,
          handled: true,
          details: {
            upgraded: Boolean(upgraded),
            tier,
            paymentId,
            orderId,
            amountInr: paidInr,
          },
        }
        for (const id of settlementIds) markWebhookProcessed(id, this.projectRoot)
        break
      }

      case 'payment.failed': {
        const status = recordPaymentFailure(keyId, this.projectRoot)
        result = { event: eventType, handled: true, details: { status } }
        break
      }

      case 'refund.processed': {
        // A partial refund is a goodwill gesture and keeps the plan
        const full =
          paymentEntity?.refund_status === 'full' ||
          (typeof paymentEntity?.amount === 'number' && paymentEntity.amount_refunded === paymentEntity.amount)
        const ended =
          full && typeof paymentEntity?.order_id === 'string'
            ? endRefundedPeriod(keyId, paymentEntity.order_id, this.projectRoot)
            : null
        result = { event: eventType, handled: true, details: { full, planChanged: Boolean(ended) } }
        break
      }

      default:
        result = { event: eventType, handled: true, details: 'Unhandled Razorpay event acknowledged' }
        break
    }

    markWebhookProcessed(eventId, this.projectRoot)
    return result
  }

  async topUp(
    keyId: string,
    amountInr: number
  ): Promise<{ success: boolean; creditsAdded: number; newBalance: number }> {
    if (this.keyId && this.keySecret) {
      throw new Error('Live Razorpay credit top-ups require a verified payment workflow')
    }
    if (!Number.isFinite(amountInr) || amountInr <= 0 || amountInr > 1_000_000) {
      return { success: false, creditsAdded: 0, newBalance: 0 }
    }
    // 1 INR = ~510 operational credits (Rs. 49 = 25,000 credits)
    const creditsToAdd = Math.round(amountInr * (25000 / 49))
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

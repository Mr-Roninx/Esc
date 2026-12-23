/**
 * Esc Billing & Subscription CLI Command
 * Usage:
 *   esc billing plans
 *   esc billing status
 *   esc billing subscribe <standard|pro>
 *   esc billing portal
 *   esc billing topup <amountUsd>
 *   esc billing simulate <event>
 */

import { loadConfig } from '../config'
import { loadKeys, findKeyByToken, KeyMetadata } from './key'
import { BILLING_PLANS, SubscriptionTier } from '../billing/types'
import { getBillingProvider } from '../billing/provider'
import { getOrInitBilling, readBillingAudit } from '../billing/quota'
import { c, badge, table } from '../interface/terminal'
import { accountServer, planFor, syncAccount } from '../account/client'
import { accountKeyFor } from '../interface/gates'
import { printPlan } from './api'

export interface BillingCommandOptions {
  key?: string
  tier?: string
}

function getActiveKey(
  options: BillingCommandOptions,
  projectRoot: string
): { key: string; metadata: KeyMetadata } | null {
  const config = loadConfig({}, projectRoot)
  const candidate = options.key || config.apiKey

  if (!candidate) {
    const keys = loadKeys(projectRoot).filter((k) => !k.revoked)
    if (keys.length > 0) {
      return { key: keys[0].prefix, metadata: keys[0] }
    }
    return null
  }

  const meta = findKeyByToken(candidate, projectRoot)
  if (meta) {
    return { key: candidate, metadata: meta }
  }

  // Also check if passed by keyId
  const keys = loadKeys(projectRoot)
  const byId = keys.find((k) => k.id === candidate)
  if (byId) {
    return { key: byId.prefix, metadata: byId }
  }

  return null
}

function renderProgressBar(current: number, total: number, width: number = 24): string {
  const ratio = Math.max(0, Math.min(1, total > 0 ? current / total : 0))
  const filled = Math.round(ratio * width)
  const empty = width - filled
  const bar = `${c.green('━'.repeat(filled))}${c.dim('─'.repeat(empty))}`
  const pct = Math.round(ratio * 100)
  return `${bar} ${pct}%`
}

/**
 * Billing for builds with an account server, where plans are bought on the website. Returns false
 * for projects that run on their own key, which keep the local commands.
 */
async function accountBilling(
  sub: string,
  args: string[],
  options: BillingCommandOptions,
  projectRoot: string
): Promise<boolean> {
  const server = accountServer()
  if (!server || sub === 'plans') return false
  const key = accountKeyFor(options, projectRoot)
  if (!key && loadConfig({}, projectRoot).requireApiKey) return false

  if (sub === 'subscribe' || sub === 'upgrade') {
    const tier = String(args[1] || options.tier || '').toLowerCase()
    const query = tier === 'standard' || tier === 'pro' ? `?plan=${tier}` : ''
    console.log(`\nChoose and pay for a plan at ${c.cyan(`${server}/payment${query}`)}\n`)
    return true
  }
  if (sub !== 'status' && sub !== 'usage' && sub !== 'history') {
    console.log(`\nManage your plan at ${c.cyan(`${server}/payment`)}\n`)
    return true
  }

  if (key) await syncAccount(key, 10_000)
  const plan = planFor(key)
  console.log('')
  printPlan(plan)
  if (plan.periodEnd) console.log(`  Until:          ${new Date(plan.periodEnd).toLocaleDateString()}`)
  if (plan.notice) console.log(`  ${plan.notice}`)
  console.log(key ? `  Details:        ${server}/usage\n` : `  No account connected. Plans: ${server}/payment\n`)
  return true
}

export async function cmdBilling(
  args: string[],
  options: BillingCommandOptions = {},
  projectRoot: string = process.cwd()
): Promise<void> {
  const sub = args[0] || 'status'

  if (await accountBilling(sub, args, options, projectRoot)) return

  switch (sub) {
    case 'plans': {
      console.log(`\n${c.bold('=== Esc Subscription & Operational Tiers ===')}\n`)
      const headers = ['Tier', 'Price', 'Monthly Quota', 'Key Features']
      const rows = Object.values(BILLING_PLANS).map((p) => {
        const badgeStr = p.badge ? ` ${c.yellow(`[${p.badge}]`)}` : ''
        const tierName = `${c.bold(p.name)}${badgeStr}`
        const price =
          p.priceInr === 0
            ? c.green('FREE')
            : c.green(`₹${p.priceInr}/mo`)
        const quota = `${p.monthlyQuota.toLocaleString()} ops`
        const feats = p.features.slice(0, 2).join('; ')
        return [tierName, price, quota, feats]
      })

      console.log(table(headers, rows))
      console.log(`\nTo upgrade an active key, run: ${c.cyan('esc billing subscribe <tier>')}`)
      console.log(`Example: ${c.cyan('esc billing subscribe pro')}\n`)
      break
    }

    case 'status': {
      const active = getActiveKey(options, projectRoot)
      if (!active) {
        console.log(`\n${badge('info')} No active API key found.`)
        console.log(`Generate a key first with: ${c.cyan('esc api generate')} or configure with ${c.cyan('esc api set <key>')}\n`)
        return
      }

      const billing = getOrInitBilling(active.metadata, projectRoot)
      const plan = BILLING_PLANS[billing.tier] || BILLING_PLANS.free
      const statusColor =
        billing.status === 'active'
          ? c.green
          : billing.status === 'past_due'
            ? c.yellow
            : c.red

      console.log(`\n=== Esc API Key Billing & Subscription ===`)
      console.log(`  Key ID:         ${c.cyan(active.metadata.id)} (${active.metadata.name})`)
      console.log(`  Tier:           ${c.bold(c.brightCyan(plan.name.toUpperCase()))}`)
      console.log(`  Status:         ${c.bold(statusColor(billing.status.toUpperCase()))}`)
      console.log(`  Provider:       ${billing.paymentProvider === 'razorpay' ? c.blue('Razorpay Live') : c.magenta('Local Simulated')}`)
      console.log(`  Renewal Date:   ${billing.currentPeriodEnd ? c.white(new Date(billing.currentPeriodEnd).toLocaleDateString()) : 'N/A'}`)
      console.log(
        `  Usage / Quota:  ${renderProgressBar(billing.creditsRemaining, billing.creditsMonthlyQuota)}`
      )
      console.log(
        `  Credits Left:   ${c.bold(c.white(billing.creditsRemaining.toLocaleString()))} / ${billing.creditsMonthlyQuota.toLocaleString()} ops`
      )

      if (billing.status !== 'active') {
        console.log(`\n  ${c.yellow(`⚠️  Payment action needed: Run 'esc billing portal' to resolve payment.`)}`)
      }
      console.log(`\nCommands:`)
      console.log(`  • Upgrade Plan: ${c.cyan('esc billing subscribe <standard|pro>')}`)
      console.log(`  • Billing Info: ${c.cyan('esc billing portal')}`)
      console.log(`  • Usage Ledger: ${c.cyan('esc billing usage')}\n`)
      break
    }

    case 'subscribe':
    case 'upgrade': {
      const tierInput = (args[1] || options.tier || '').toLowerCase() as SubscriptionTier
      if (!tierInput || !BILLING_PLANS[tierInput] || tierInput === 'free') {
        console.error(`${badge('fail')} Error: Valid paid tier required.`)
        console.log(`\nAvailable Tiers: ${c.cyan('standard')} (₹49/mo), ${c.cyan('pro')} (₹149/mo)`)
        console.log(`Example: ${c.cyan('esc billing subscribe standard')}\n`)
        process.exit(1)
      }

      const active = getActiveKey(options, projectRoot)
      if (!active) {
        console.error(`${badge('fail')} Error: No active API key found to upgrade. Run 'esc api generate' first.`)
        process.exit(1)
      }

      const provider = getBillingProvider(projectRoot)
      const session = await provider.createCheckoutSession(active.metadata.id, tierInput)

      const plan = BILLING_PLANS[tierInput]
      const priceStr = `₹${plan.priceInr} / month`

      console.log(`\n${badge('pass')} ${c.bold('Checkout Session Initialized')}`)
      console.log(`  Tier:           ${c.brightCyan(BILLING_PLANS[tierInput].name)}`)
      console.log(`  Price:          ${c.green(priceStr)}`)
      console.log(`  Target Key ID:  ${c.cyan(active.metadata.id)}`)
      console.log(`  Session ID:     ${c.dim(session.sessionId)}`)
      console.log(`  Provider:       ${session.provider === 'razorpay' ? c.blue('Razorpay Checkout') : c.magenta('Local Simulated Checkout')}`)
      console.log(`\n${c.bold('Complete your subscription at:')}`)
      console.log(`  ${c.underline(c.brightCyan(session.checkoutUrl))}`)

      if (session.provider === 'simulated') {
        console.log(`\n${c.dim('Tip: In simulated mode, automatically activate this tier by running:')}`)
        console.log(`  ${c.cyan(`esc billing simulate checkout_completed --tier ${tierInput}`)}\n`)
      } else {
        console.log(`\n${c.dim('Once checkout completes in your browser, your API key will be upgraded automatically.')}\n`)
      }
      break
    }

    case 'portal': {
      const active = getActiveKey(options, projectRoot)
      if (!active) {
        console.error(`${badge('fail')} Error: No active API key found.`)
        process.exit(1)
      }

      const billing = getOrInitBilling(active.metadata, projectRoot)
      const provider = getBillingProvider(projectRoot)
      const customerId = billing.customerId || `cus_${active.metadata.id}`
      const portal = await provider.createPortalSession(customerId)

      console.log(`\n${badge('pass')} ${c.bold('Customer Billing Portal Session Created')}`)
      console.log(`  Key ID:     ${c.cyan(active.metadata.id)}`)
      console.log(`  Portal URL: ${c.underline(c.brightCyan(portal.portalUrl))}`)
      console.log(`\nUse this link to update your credit card, download invoices, or cancel subscriptions.\n`)
      break
    }

    case 'topup': {
      const amountStr = args[1]
      const amountUsd = parseFloat(amountStr)
      if (isNaN(amountUsd) || amountUsd <= 0) {
        console.error(`${badge('fail')} Error: Valid dollar amount required.`)
        console.log(`Example: ${c.cyan('esc billing topup 10')} (Adds 10,000 operational credits for $10)\n`)
        process.exit(1)
      }

      const active = getActiveKey(options, projectRoot)
      if (!active) {
        console.error(`${badge('fail')} Error: No active API key found.`)
        process.exit(1)
      }

      const provider = getBillingProvider(projectRoot)
      if (provider.name !== 'simulated') {
        console.error(`${badge('fail')} Live ${provider.name} credit top-ups require a verified payment workflow.\n`)
        process.exit(1)
      }
      const result = await provider.topUp(active.metadata.id, amountUsd)

      if (result.success) {
        console.log(`\n${badge('pass')} ${c.bold('Credits Top-Up Successful!')}`)
        console.log(`  Amount Paid:    ${c.green(`$${amountUsd.toFixed(2)}`)}`)
        console.log(`  Credits Added:  ${c.cyan(`+${result.creditsAdded.toLocaleString()} ops`)}`)
        console.log(`  New Balance:    ${c.bold(c.brightGreen(`${result.newBalance.toLocaleString()} ops`))}\n`)
      } else {
        console.error(`${badge('fail')} Top-up failed. Could not find key or process payment.\n`)
        process.exit(1)
      }
      break
    }

    case 'simulate': {
      const eventName = args[1] || 'checkout_completed'
      const active = getActiveKey(options, projectRoot)
      if (!active) {
        console.error(`${badge('fail')} Error: No active API key found.`)
        process.exit(1)
      }

      const provider = getBillingProvider(projectRoot)
      if (provider.name !== 'simulated') {
        console.error(`${badge('fail')} Simulated webhooks are only available in simulated billing mode.\n`)
        process.exit(1)
      }
      const tier = (options.tier || 'pro') as SubscriptionTier

      let webhookPayload: any
      if (eventName === 'checkout_completed') {
        webhookPayload = {
          type: 'checkout.session.completed',
          keyId: active.metadata.id,
          tier,
          data: {
            object: {
              client_reference_id: active.metadata.id,
              customer: `cus_sim_${Date.now()}`,
              subscription: `sub_sim_${Date.now()}`,
              metadata: { tier },
            },
          },
        }
      } else if (eventName === 'payment_failed') {
        webhookPayload = {
          type: 'invoice.payment_failed',
          keyId: active.metadata.id,
        }
      } else if (eventName === 'payment_succeeded') {
        webhookPayload = {
          type: 'invoice.payment_succeeded',
          keyId: active.metadata.id,
        }
      } else if (eventName === 'subscription_deleted' || eventName === 'canceled') {
        webhookPayload = {
          type: 'customer.subscription.deleted',
          keyId: active.metadata.id,
        }
      } else {
        console.error(`${badge('fail')} Unknown simulation event: ${eventName}`)
        console.log(`Valid events: checkout_completed, payment_failed, payment_succeeded, canceled\n`)
        process.exit(1)
      }

      const result = await provider.handleWebhook(webhookPayload)
      console.log(`\n${badge('pass')} Simulated Webhook Triggered: ${c.cyan(result.event)}`)
      console.log(`  Handled: ${result.handled ? c.green('YES') : c.red('NO')}`)
      console.log(`  Details: ${JSON.stringify(result.details)}`)

      // Display updated key status
      const updatedKeys = loadKeys(projectRoot)
      const updated = updatedKeys.find((k) => k.id === active.metadata.id)
      if (updated?.billing) {
        console.log(`  Updated Key Tier:   ${c.bold(c.brightCyan(updated.billing.tier.toUpperCase()))}`)
        console.log(`  Updated Key Status: ${c.bold(c.green(updated.billing.status.toUpperCase()))}`)
        console.log(`  Credits Balance:    ${updated.billing.creditsRemaining.toLocaleString()} ops\n`)
      }
      break
    }

    case 'usage':
    case 'history': {
      const records = readBillingAudit(15, projectRoot)
      console.log(`\n=== Esc API Key Operational Usage & Audit History ===\n`)
      if (records.length === 0) {
        console.log(`${badge('info')} No billing operations recorded in ledger yet.`)
        console.log(`Operational commands (blast, sync, trace, mcp) will log consumption events here.\n`)
        return
      }

      const headers = ['Timestamp', 'Operation', 'Credits Used', 'Balance Remaining', 'Tier']
      const rows = records.map((r) => {
        const timeStr = new Date(r.ts).toLocaleTimeString()
        const amountStr = r.amount > 0 ? c.yellow(`-${r.amount}`) : r.amount < 0 ? c.green(`+${Math.abs(r.amount)}`) : c.dim('0')
        return [
          timeStr,
          c.cyan(r.op),
          amountStr,
          c.bold(r.remaining.toLocaleString()),
          r.tier.toUpperCase(),
        ]
      })

      console.log(table(headers, rows))
      console.log(`\nDisplaying last ${records.length} events from ${c.dim('.esc/billing-audit.jsonl')}\n`)
      break
    }

    default:
      console.log(`\nUsage: esc billing <subcommand>`)
      console.log(`Subcommands:`)
      console.log(`  plans                 List subscription plans and pricing`)
      console.log(`  status                View active key subscription & quota`)
      console.log(`  usage                 Inspect recent operational quota consumption audit`)
      console.log(`  subscribe <tier>      Upgrade to Standard (₹49) or Pro (₹149)`)
      console.log(`  portal                Open customer billing management portal`)
      console.log(`  topup <amountUsd>     Purchase additional operational credits`)
      console.log(`  simulate <event>      Simulate payment events in local sandbox\n`)
      break
  }
}

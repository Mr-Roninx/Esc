import * as crypto from 'crypto'
import * as fs from 'fs'
import * as path from 'path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { RazorpayBillingProvider } from '../../packages/cli/src/billing/razorpay'
import { BILLING_PLANS } from '../../packages/cli/src/billing/types'
import { generateKey, loadKeys } from '../../packages/cli/src/commands/key'
import { cleanup, makeTempProject } from '../helpers'

const SECRET = 'test-webhook-secret'
const DAY = 24 * 60 * 60 * 1000
const START = Date.parse('2026-01-01T00:00:00Z')

let root: string
let keyId: string
let razorpay: RazorpayBillingProvider
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: START })
  root = makeTempProject()
  keyId = generateKey('buyer', undefined, root).metadata.id
  razorpay = new RazorpayBillingProvider({ webhookSecret: SECRET }, root)
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  cleanup(root)
})

const send = (event: string, payload: object) => {
  const body = JSON.stringify({ event, payload })
  return razorpay.handleWebhook(null, crypto.createHmac('sha256', SECRET).update(body).digest('hex'), body)
}
const payment = (number: number, tier: 'standard' | 'pro', key = keyId, extra = {}) => ({
  entity: {
    id: `pay_${number}`,
    order_id: `order_${number}`,
    amount: BILLING_PLANS[tier].priceInr * 100,
    currency: 'INR',
    notes: { keyId: key, tier },
    ...extra,
  },
})
const pay = (number: number, tier: 'standard' | 'pro', key?: string) =>
  send('payment.captured', { payment: payment(number, tier, key) })
const refund = (number: number, tier: 'standard' | 'pro', status: 'full' | 'partial' = 'full', id = `rfnd_${number}`) =>
  send('refund.processed', { refund: { entity: { id } }, payment: payment(number, tier, keyId, { refund_status: status }) })
const billing = () => loadKeys(root).find((key) => key.id === keyId)!.billing!
const daysPaid = () => (Date.parse(billing().currentPeriodEnd!) - START) / DAY

it('adds an early payment to the paid month instead of cutting it short', async () => {
  await pay(1, 'standard')
  vi.setSystemTime(START + 20 * DAY)
  await pay(2, 'standard')
  expect(daysPaid()).toBe(60)
  expect(billing().creditsRemaining).toBe(50_000)
})

it('starts a new month for another plan, or once the old month is over', async () => {
  await pay(1, 'standard')
  vi.setSystemTime(START + 10 * DAY)
  await pay(2, 'pro')
  expect(daysPaid()).toBe(40)
  vi.setSystemTime(START + 50 * DAY)
  await pay(3, 'pro')
  expect(daysPaid()).toBe(80)
  expect(billing().creditsRemaining).toBe(100_000)
})

it('ends the plan when its payment is fully refunded', async () => {
  await pay(1, 'pro')
  await refund(1, 'pro', 'partial', 'rfnd_part')
  expect(billing().status).toBe('active')
  await refund(1, 'pro')
  expect(billing().status).toBe('canceled')
  await pay(2, 'pro')
  expect(billing().status).toBe('active')
  expect(daysPaid()).toBe(30)
})

it('takes back only the refunded month, once', async () => {
  await pay(1, 'standard')
  await pay(2, 'standard')
  await refund(2, 'standard')
  await refund(2, 'standard', 'full', 'rfnd_again')
  expect(billing().status).toBe('active')
  expect(daysPaid()).toBe(30)
  expect(billing().creditsRemaining).toBe(25_000)
})

it('keeps the current plan when an older payment is refunded', async () => {
  await pay(1, 'standard')
  await pay(2, 'pro')
  await refund(1, 'standard')
  expect(billing()).toMatchObject({ tier: 'pro', status: 'active' })
})

it('tells the owner about a payment that matches no account', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  await pay(1, 'pro', 'key-missing')
  expect(error).toHaveBeenCalledWith(expect.stringContaining('pay_1'))
})

it('accepts messages that are not about Esc, without changing any plan', async () => {
  const other = { entity: { id: 'pay_9', order_id: 'order_9', amount: 14900, currency: 'INR', notes: [] } }
  const before = fs.readFileSync(path.join(root, '.esc/keys.json'), 'utf8')
  expect((await send('payment.captured', { payment: other })).handled).toBe(true)
  expect((await send('payment.downtime.started', { 'payment.downtime': { entity: { id: 'down_1' } } })).handled).toBe(true)
  expect(fs.readFileSync(path.join(root, '.esc/keys.json'), 'utf8')).toBe(before)
})

it('never points customers at another person’s npm package', () => {
  const docs = ['README.md', 'PRODUCTION_RUNBOOK.md', 'REALTIME_USER_GUIDE.md', 'packages/cli/README.md']
  const wrong = docs.filter((file) => /^\s*npm (i|install) .*\besc-cli\b/m.test(fs.readFileSync(path.resolve(file), 'utf8')))
  expect(wrong).toEqual([])
})

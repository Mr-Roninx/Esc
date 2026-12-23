/**
 * Connects this computer to an Esc account.
 *
 * The account server decides the plan. This keeps the last answer, so commands work offline, and
 * reports usage as command names with counts. Code, file names and project names are never sent.
 */
import { randomUUID } from 'crypto'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { z } from 'zod'
import { atomicWritePrivateFile } from '../atomic-file'
import { getDefaultBillingInfo, type PaymentStatus, type SubscriptionTier } from '../billing/types'
import { hashToken } from '../commands/key'
import { withFileLock } from '@esc/dictionary'

const HOUR = 60 * 60 * 1000
const PLAN_FRESH_MS = 24 * HOUR
const OFFLINE_LIMIT_MS = 7 * 24 * HOUR
const RETRY_AFTER_FAILURE_MS = 10 * 60 * 1000

const PlanSchema = z.object({
  tier: z.enum(['free', 'standard', 'pro']),
  status: z.enum(['active', 'trialing', 'past_due', 'canceled', 'unpaid']),
  remaining: z.number().int().nonnegative(),
  quota: z.number().int().nonnegative(),
  periodEnd: z.string().nullable(),
})
export type AccountPlan = z.infer<typeof PlanSchema>

const UsageSchema = z.object({
  commands: z.record(z.string(), z.number().int().positive()),
  credits: z.number().int().nonnegative(),
})

const AccountSchema = z.object({
  plan: PlanSchema.extend({ checkedAt: z.number() }).optional(),
  /** The server said this key is not valid. */
  rejected: z.boolean().optional(),
  /** After a failed contact, wait until then before trying again by ourselves. */
  retryAt: z.number().optional(),
  pending: UsageSchema.optional(),
  /** Being sent. Keeps its id until the server confirms it, so a retry is never counted twice. */
  sending: UsageSchema.extend({ id: z.string() }).optional(),
})
type AccountRecord = z.infer<typeof AccountSchema>

const StateSchema = z.object({
  current: z.object({ server: z.string(), key: z.string() }).optional(),
  accounts: z.record(z.string(), AccountSchema).default({}),
  /** Free use without an account, counted on this computer. */
  free: z.object({ remaining: z.number(), periodEnd: z.string() }).optional(),
})
type State = z.infer<typeof StateSchema>

/** Where accounts live, or null when this build has no account server and plans are not checked. */
export function accountServer(): string | null {
  // ESC_BUILD_ACCOUNT_URL is replaced with its value when the package is built (tsup.config.ts)
  const raw = process.env.ESC_ACCOUNT_URL?.trim() || process.env.ESC_BUILD_ACCOUNT_URL || ''
  return raw ? parseAccountServer(raw) : null
}

export function parseAccountServer(raw: string): string {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error('ESC_ACCOUNT_URL must be a full address such as https://esc.example.com')
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new Error('ESC_ACCOUNT_URL must start with https://')
  }
  return url.origin
}

function stateDir(): string {
  if (process.env.ESC_CONFIG_DIR?.trim()) return path.resolve(process.env.ESC_CONFIG_DIR.trim())
  const base =
    process.platform === 'win32'
      ? process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
      : process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config')
  return path.join(base, 'esc')
}

const stateFile = () => path.join(stateDir(), 'account.json')

function readState(): State {
  const file = stateFile()
  if (!fs.existsSync(file)) return { accounts: {} }
  try {
    return StateSchema.parse(JSON.parse(fs.readFileSync(file, 'utf-8')))
  } catch {
    throw new Error(`Your Esc account file is damaged. Delete ${file}, then run: esc api set <key>`)
  }
}

function updateState<T>(change: (state: State) => T): T {
  fs.mkdirSync(stateDir(), { recursive: true, mode: 0o700 })
  return withFileLock(`${stateFile()}.lock`, () => {
    const state = readState()
    const result = change(state)
    atomicWritePrivateFile(stateFile(), JSON.stringify(state, null, 2))
    return result
  })
}

/** Accounts are filed under a hash, so only the connected key itself is ever stored. */
const accountId = (server: string, key: string) => hashToken(`${server}\n${key}`)

/** The key this computer is connected with, for the current server. */
export function connectedKey(): string | null {
  const server = accountServer()
  const current = server ? readState().current : undefined
  return current && current.server === server ? current.key : null
}

export function isAccountKey(key: string): boolean {
  const server = accountServer()
  if (!server) return false
  return key === connectedKey() || Boolean(readState().accounts[accountId(server, key)])
}

export interface PlanView {
  source: 'account' | 'free'
  tier: SubscriptionTier
  status: PaymentStatus
  remaining: number
  quota: number
  periodEnd: string | null
  /** Why a connected account is not being used, in words for the user. */
  notice?: string
}

function freePlan(notice?: string): PlanView {
  const defaults = getDefaultBillingInfo('free')
  const saved = readState().free
  const current = saved && Date.parse(saved.periodEnd) > Date.now() ? saved : undefined
  return {
    source: 'free',
    tier: 'free',
    status: 'active',
    remaining: current?.remaining ?? defaults.creditsRemaining,
    quota: defaults.creditsMonthlyQuota,
    periodEnd: current?.periodEnd ?? defaults.currentPeriodEnd,
    notice,
  }
}

/** The plan to apply now, from what is already known. A key that can't be used falls back to Free. */
export function planFor(key: string | null): PlanView {
  const server = accountServer()
  if (!server || !key) return freePlan()
  const record = readState().accounts[accountId(server, key)]

  if (record?.rejected) {
    return freePlan(`Your Esc key no longer works. Create a new one at ${server}/usage, then run: esc api set <key>`)
  }
  if (!record?.plan) return freePlan(`Couldn't reach ${server} to check your plan. Using Free for now.`)
  if (Date.now() - record.plan.checkedAt > OFFLINE_LIMIT_MS) {
    return freePlan(`Your plan hasn't been checked for 7 days. Go online to use it again. Using Free for now.`)
  }
  if (record.plan.status !== 'active' && record.plan.status !== 'trialing') {
    return freePlan(`Your plan has ended. Pay at ${server}/payment to use it again. Using Free for now.`)
  }
  const unsent = (record.pending?.credits ?? 0) + (record.sending?.credits ?? 0)
  const { checkedAt: _checkedAt, ...plan } = record.plan
  return { ...plan, source: 'account', remaining: Math.max(0, plan.remaining - unsent) }
}

/** Counts one command. Returns false if it could not be saved. */
export function recordUsage(key: string | null, view: PlanView, command: string, credits: number): boolean {
  const server = accountServer()
  try {
    updateState((state) => {
      if (view.source === 'account' && server && key) {
        const record = (state.accounts[accountId(server, key)] ??= {})
        const pending = (record.pending ??= { commands: {}, credits: 0 })
        pending.commands[command] = (pending.commands[command] ?? 0) + 1
        pending.credits += credits
        return
      }
      const now = freePlanIn(state)
      state.free = { ...now, remaining: Math.max(0, now.remaining - credits) }
    })
    return true
  } catch {
    return false
  }
}

function freePlanIn(state: State): { remaining: number; periodEnd: string } {
  if (state.free && Date.parse(state.free.periodEnd) > Date.now()) return state.free
  const fresh = getDefaultBillingInfo('free')
  return { remaining: fresh.creditsRemaining, periodEnd: fresh.currentPeriodEnd! }
}

class AccountError extends Error {
  constructor(public readonly status: number) {
    super(`Account server answered ${status}`)
  }
}

async function request(server: string, key: string, timeoutMs: number, batch?: AccountRecord['sending']) {
  const response = await fetch(`${server}/api/account/${batch ? 'usage' : 'plan'}`, {
    method: batch ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: batch && JSON.stringify({ id: batch.id, commands: batch.commands }),
    redirect: 'error', // never carry the key to another address
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!response.ok) throw new AccountError(response.status)
  return PlanSchema.parse(await response.json())
}

export type SyncResult = 'ok' | 'rejected' | 'unreachable'

/** Sends waiting usage, if any, and stores the plan the server answers with. */
export async function syncAccount(key: string, timeoutMs: number): Promise<SyncResult> {
  const server = accountServer()
  if (!server) return 'unreachable'
  const id = accountId(server, key)
  try {
    const batch = updateState((state) => {
      const record = (state.accounts[id] ??= {})
      if (!record.sending && record.pending) {
        record.sending = { id: randomUUID(), ...record.pending }
        delete record.pending
      }
      return record.sending
    })
    const plan = await request(server, key, timeoutMs, batch)
    updateState((state) => {
      const record = (state.accounts[id] ??= {})
      if (batch && record.sending?.id === batch.id) delete record.sending
      record.plan = { ...plan, checkedAt: Date.now() }
      delete record.rejected
      delete record.retryAt
    })
    return 'ok'
  } catch (err) {
    const status = err instanceof AccountError ? err.status : 0
    const rejected = status === 401 || status === 403
    updateState((state) => {
      const record = (state.accounts[id] ??= {})
      record.retryAt = Date.now() + RETRY_AFTER_FAILURE_MS
      if (rejected) {
        record.rejected = true
        delete record.plan
      }
      // The server will never accept this batch, so sending it again would block all later usage
      if (status === 400) delete record.sending
    })
    return rejected ? 'rejected' : 'unreachable'
  }
}

/** True when the saved plan is due a check and the last failure was long enough ago. */
export function planNeedsCheck(key: string): boolean {
  const server = accountServer()
  if (!server) return false
  const record = readState().accounts[accountId(server, key)]
  if (record?.retryAt && Date.now() < record.retryAt) return false
  if (!record?.plan) return true
  const age = Date.now() - record.plan.checkedAt
  const ended = record.plan.periodEnd !== null && Date.parse(record.plan.periodEnd) <= Date.now()
  return age < 0 || age > PLAN_FRESH_MS || ended
}

/** Reports usage after a command, unless the server was just found to be out of reach. */
export async function sendUsage(key: string, timeoutMs: number): Promise<void> {
  const server = accountServer()
  if (!server) return
  const record = readState().accounts[accountId(server, key)]
  if (record?.retryAt && Date.now() < record.retryAt) return
  await syncAccount(key, timeoutMs)
}

/** Connects this computer. Nothing is saved unless the server accepts the key. */
export async function connectAccount(key: string, timeoutMs: number): Promise<SyncResult> {
  const server = accountServer()
  if (!server) return 'unreachable'
  let plan: AccountPlan
  try {
    plan = await request(server, key, timeoutMs)
  } catch (err) {
    return err instanceof AccountError && (err.status === 401 || err.status === 403) ? 'rejected' : 'unreachable'
  }
  updateState((state) => {
    state.current = { server, key }
    const { pending, sending } = state.accounts[accountId(server, key)] ?? {}
    state.accounts[accountId(server, key)] = { pending, sending, plan: { ...plan, checkedAt: Date.now() } }
  })
  return 'ok'
}

/** Forgets the key on this computer. Returns false if none was connected. */
export function disconnectAccount(): boolean {
  if (!readState().current) return false
  updateState((state) => {
    if (state.current) delete state.accounts[accountId(state.current.server, state.current.key)]
    delete state.current
  })
  return true
}

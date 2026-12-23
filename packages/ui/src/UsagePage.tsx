import React, { useState } from 'react'
import { changePasswordAccount, issueCliToken, type AccountUser, type BillingStatusResponse } from './api'
import type { AppRoute } from './LandingPage'
import { CopyButton } from './landing/CopyButton'
import { Tiles } from './account/Tiles'
import { count, day, eventLabel, STATUS_PROBLEM } from './account/format'
import { useBillingStatus } from './account/useBillingStatus'
import './landing/landing.css'
import './account/account.css'

export interface UsagePageProps {
  user: AccountUser | null
  checkingAccount: boolean
  onNavigate: (route: AppRoute, options?: { plan?: string; next?: string }) => void
}

const PLAN_NAMES = { free: 'Free plan', standard: 'Standard plan', pro: 'Pro plan' }

type Billing = BillingStatusResponse['billing']

/** Of 100 tiles. Rounds down so a used action always shows, but never hides the last few. */
function tilesLeft({ creditsRemaining: left, creditsMonthlyQuota: quota }: Billing) {
  if (left <= 0 || quota <= 0) return 0
  return Math.min(100, Math.max(1, Math.floor((left / quota) * 100)))
}

function periodLine(billing: Billing) {
  const quota = `Of ${count(billing.creditsMonthlyQuota)}.`
  if (!billing.currentPeriodEnd) return quota
  // Razorpay plans are paid one month at a time; everything else starts again by itself
  const paidMonth = billing.tier !== 'free' && billing.paymentProvider === 'razorpay'
  const verb = !paidMonth ? 'Resets' : billing.status === 'active' ? 'Paid until' : 'Ended'
  return `${quota} ${verb} ${day(billing.currentPeriodEnd)}.`
}

export const UsagePage: React.FC<UsagePageProps> = ({ user, checkingAccount, onNavigate }) => {
  const { status, error, reload } = useBillingStatus(user)
  const billing = status?.billing
  const problem = billing && STATUS_PROBLEM[billing.status]
  const signedOut = !user && !checkingAccount
  const lit = billing ? tilesLeft(billing) : 0

  return (
    <div className="esc-ui acct">
      <div className="use-head">
        <h1>
          {signedOut
            ? 'Sign in to see your usage.'
            : billing
              ? `${count(billing.creditsRemaining)} actions left.`
              : 'Your usage.'}
        </h1>
        {billing && <p>{periodLine(billing)}</p>}
      </div>

      {error && (
        <div className="notice is-error" role="alert">
          {error}
          <button type="button" className="acct-small" onClick={() => void reload()}>
            Try again
          </button>
        </div>
      )}
      {problem && <p className="notice is-error">{problem}</p>}

      {signedOut ? (
        <button type="button" className="acct-main" onClick={() => onNavigate('/signin', { next: '/usage' })}>
          Sign in
        </button>
      ) : (
        <div
          className="use-wall"
          role="meter"
          aria-label="Actions left"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={lit}
          aria-valuetext={billing ? `${count(billing.creditsRemaining)} of ${count(billing.creditsMonthlyQuota)}` : 'Loading'}
        >
          <Tiles lit={lit} />
        </div>
      )}

      {user && status && (
        <div className="use-columns">
          <Activity rows={status.recentActivity ?? []} />
          <ul className="use-actions">
            <li>
              <span>{PLAN_NAMES[status.billing.tier]}</span>
              <button type="button" className="acct-small" onClick={() => onNavigate('/payment')}>
                Change plan
              </button>
            </li>
            <CommandLineKey />
            <Password />
          </ul>
        </div>
      )}
    </div>
  )
}

function Activity({ rows }: { rows: NonNullable<BillingStatusResponse['recentActivity']> }) {
  return (
    <section className="use-activity" aria-labelledby="use-activity">
      <h2 id="use-activity">Recent</h2>
      {rows.length === 0 && <p>Nothing used yet.</p>}
      <ul>
        {rows.map((row, index) => (
          <li key={`${row.ts}-${index}`}>
            <span>{eventLabel(row.op)}</span>
            <time dateTime={row.ts}>
              {new Date(row.ts).toLocaleString('en-IN', {
                day: 'numeric',
                month: 'short',
                hour: 'numeric',
                minute: '2-digit',
              })}
            </time>
            <b>{row.amount > 0 && count(row.amount)}</b>
          </li>
        ))}
      </ul>
    </section>
  )
}

function CommandLineKey() {
  const [command, setCommand] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const create = async () => {
    setBusy(true)
    setError(null)
    try {
      setCommand((await issueCliToken()).cliCommand)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The key wasn’t created. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <li>
      <span>
        Command line key
        <small>A new key replaces the old one.</small>
      </span>
      <button type="button" className="acct-small" disabled={busy} onClick={() => void create()}>
        {busy ? 'Creating' : command ? 'Replace key' : 'Create key'}
      </button>
      {error && (
        <p className="acct-error" role="alert">
          {error}
        </p>
      )}
      {command && (
        <div className="use-key" role="status">
          <p>Copy this now. It’s shown once.</p>
          <code>{command}</code>
          <CopyButton key={command} text={command} label="Copy command" />
        </div>
      )}
    </li>
  )
}

function Password() {
  const [open, setOpen] = useState(false)
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!current || next.length < 8) {
      setError(current ? 'Use 8 or more characters for the new password.' : 'Enter your current password.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const response = await changePasswordAccount({ currentPassword: current, newPassword: next })
      setDone(response.message)
      setCurrent('')
      setNext('')
      setOpen(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Your password wasn’t changed. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <li>
      <span>
        Password
        <small>Changing it signs you out everywhere else.</small>
      </span>
      <button
        type="button"
        className="acct-small"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open)
          setError(null)
          setDone(null)
        }}
      >
        {open ? 'Cancel' : 'Change'}
      </button>
      {done && (
        <p className="use-done" role="status">
          {done}
        </p>
      )}
      {open && (
        <form method="POST" className="acct-form" onSubmit={save} noValidate aria-label="Change password">
          <div className="acct-field">
            <label htmlFor="current-password">Current password</label>
            <input
              id="current-password"
              type="password"
              autoComplete="current-password"
              value={current}
              onChange={(event) => setCurrent(event.target.value)}
            />
          </div>
          <div className="acct-field">
            <label htmlFor="new-password">New password</label>
            <input
              id="new-password"
              type="password"
              autoComplete="new-password"
              aria-describedby="new-password-hint"
              value={next}
              onChange={(event) => setNext(event.target.value)}
            />
            <p id="new-password-hint" className="acct-hint">
              Use 8 or more characters.
            </p>
          </div>
          {error && (
            <p className="acct-error" role="alert">
              {error}
            </p>
          )}
          <button type="submit" className="acct-main" disabled={busy}>
            {busy ? 'Saving' : 'Save password'}
          </button>
        </form>
      )}
    </li>
  )
}

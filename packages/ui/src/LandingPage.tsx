import React, { useEffect, useRef, useState } from 'react'
import type { AccountUser } from './api'

export type AppRoute = '/' | '/payment' | '/signin' | '/signup' | '/forgot-password' | '/reset-password'

export interface LandingPageProps {
  user: AccountUser | null
  onNavigate: (route: AppRoute, options?: { plan?: string }) => void
}

const PLANES = [
  {
    layer: 'Z = 0',
    name: 'Presentation',
    detail: 'UI screens, routes, forms, and trigger actions across React, Next.js, Vue, Flutter, and React Native.',
  },
  {
    layer: 'Z = 1',
    name: 'Domain & API',
    detail: 'REST, GraphQL, and RPC handlers, auth guards, middleware, and decision flowcharts.',
  },
  {
    layer: 'Z = 2',
    name: 'Data & Ledger',
    detail: 'Prisma, Drizzle, SQL, JPA, Exposed, Room, Drift, and GORM schemas indexed into SQLite WAL.',
  },
]

const CAPABILITIES = [
  {
    title: 'Cross-Plane Trace',
    detail: 'Trace any UI action directly to the backend route, auth check, and database table with exact file and line numbers.',
    command: 'esc trace "CheckoutButton"',
  },
  {
    title: 'Blast Radius Shield',
    detail: 'See every downstream screen, endpoint, and schema dependent on a symbol before you rename or delete it.',
    command: 'esc blast "PaymentCard"',
  },
  {
    title: '41-Tool MCP Bridge',
    detail: 'Stream deterministic, token-budgeted context cards into Cursor, Claude Code, VS Code, and Antigravity.',
    command: 'esc mcp',
  },
  {
    title: 'Multi-Agent File Locks',
    detail: 'Coordinate concurrent coding agents with lease-backed claims and fencing tokens so edits never collide.',
    command: 'esc job list',
  },
]

const INSTALL_STEPS = [
  {
    step: '01',
    title: 'Initialize workspace',
    command: 'esc init --yes',
  },
  {
    step: '02',
    title: 'Start sub-50ms watcher',
    command: 'esc watch',
  },
  {
    step: '03',
    title: 'Connect MCP bridge',
    command: 'esc mcp',
  },
]

export const LandingPage: React.FC<LandingPageProps> = ({ user, onNavigate }) => {
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    }
  }, [])

  const handleCopy = (value: string, id: string) => {
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(value)
    }
    setCopiedId(id)
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    copyTimerRef.current = setTimeout(() => setCopiedId(null), 1800)
  }

  return (
    <div className="page-container">
      {/* 1. HERO */}
      <section className="hero-section" aria-labelledby="hero-heading">
        <p className="eyebrow">Engineering Session Context · v1.3.0</p>
        <h1 id="hero-heading" className="hero-title">
          Know what breaks before you edit.
        </h1>
        <p className="hero-lead">
          Esc maintains a local-first, deterministic 3D dependency graph across your UI, API, and
          database—giving engineers and AI coding agents exact impact context in milliseconds.
        </p>

        <div className="hero-actions">
          <button
            type="button"
            className="btn-primary-solid"
            onClick={() => onNavigate(user ? '/payment' : '/signup')}
          >
            {user ? 'Manage plan & payment' : 'Create free account'}
          </button>
          <button
            type="button"
            className="btn-secondary-outline"
            onClick={() => onNavigate('/payment')}
          >
            Pricing &amp; payment
          </button>
        </div>

        <div className="cli-inline-pill">
          <code>$ esc init --yes</code>
          <button
            type="button"
            className="btn-copy-inline"
            onClick={() => handleCopy('esc init --yes', 'hero')}
            aria-label="Copy command esc init --yes"
          >
            {copiedId === 'hero' ? 'Copied' : 'Copy'}
          </button>
        </div>
      </section>

      {/* 2. HOW IT WORKS (3 PLANES + TRACE) */}
      <section id="how-it-works" className="content-section" aria-labelledby="planes-heading">
        <div className="section-intro">
          <p className="section-label">How it works</p>
          <h2 id="planes-heading" className="section-title">
            Three planes, one deterministic graph.
          </h2>
          <p className="section-desc">
            Every file change updates a local SQLite WAL index and atomic CAS ledger—keeping AI
            assistants grounded in real AST structure rather than guesswork.
          </p>
        </div>

        <div className="planes-grid" role="list" aria-label="Three spatial planes">
          {PLANES.map((plane) => (
            <article key={plane.layer} className="obsidian-card" role="listitem">
              <span className="mono-badge">{plane.layer}</span>
              <h3 className="card-title">{plane.name}</h3>
              <p className="card-body">{plane.detail}</p>
            </article>
          ))}
        </div>

        <div className="trace-example-strip">
          <span className="mono-muted">Example cross-plane trace</span>
          <code className="trace-chain">
            CheckoutButton (Z=0) -&gt; POST /api/billing/checkout (Z=1) -&gt; KeyBilling.tier (Z=2)
          </code>
        </div>
      </section>

      {/* 3. CORE CAPABILITIES */}
      <section id="capabilities" className="content-section" aria-labelledby="capabilities-heading">
        <div className="section-intro">
          <p className="section-label">Capabilities</p>
          <h2 id="capabilities-heading" className="section-title">
            Built for teams shipping with AI agents.
          </h2>
        </div>

        <div className="capabilities-grid">
          {CAPABILITIES.map((cap) => (
            <article key={cap.title} className="obsidian-card capability-card">
              <div>
                <h3 className="card-title">{cap.title}</h3>
                <p className="card-body">{cap.detail}</p>
              </div>
              <div className="card-code-line">
                <code>{cap.command}</code>
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* 4. QUICK INSTALL & COMMERCIAL CTA */}
      <section id="install" className="content-section" aria-labelledby="install-heading">
        <div className="section-intro">
          <p className="section-label">Quick install</p>
          <h2 id="install-heading" className="section-title">
            Running locally in three commands.
          </h2>
          <p className="section-desc">
            Requires Node.js 20+. Source code stays on your machine across TypeScript, JavaScript,
            Python, Java, Kotlin, Go, Flutter, and React Native.
          </p>
        </div>

        <div className="install-row">
          {INSTALL_STEPS.map((item) => (
            <article key={item.step} className="obsidian-card install-card">
              <span className="mono-badge">Step {item.step}</span>
              <h3 className="card-title">{item.title}</h3>
              <div className="install-cmd-bar">
                <code>{item.command}</code>
                <button
                  type="button"
                  className="btn-copy-inline"
                  onClick={() => handleCopy(item.command, `step-${item.step}`)}
                  aria-label={`Copy command ${item.command}`}
                >
                  {copiedId === `step-${item.step}` ? 'Copied' : 'Copy'}
                </button>
              </div>
            </article>
          ))}
        </div>

        <div className="launch-cta-box">
          <div>
            <h3 className="card-title">Ready to activate Esc for your workflow?</h3>
            <p className="card-body">
              Start free (₹0) or unlock Standard (₹49 / mo) and Pro (₹149 / mo) via Razorpay UPI,
              QR, Cards, or NetBanking.
            </p>
          </div>
          <div className="cta-pair">
            <button
              type="button"
              className="btn-primary-solid"
              onClick={() => onNavigate('/payment', { plan: 'standard' })}
            >
              View payment &amp; plans
            </button>
            {!user && (
              <button
                type="button"
                className="btn-secondary-outline"
                onClick={() => onNavigate('/signin')}
              >
                Sign in
              </button>
            )}
          </div>
        </div>
      </section>
    </div>
  )
}

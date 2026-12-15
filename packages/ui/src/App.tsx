import React, { useCallback, useEffect, useState } from 'react'
import { LandingPage, type AppRoute } from './LandingPage'
import { PaymentPage } from './PaymentPage'
import { AuthPage } from './AuthPage'
import { getAuthToken, getCurrentAccount, logoutAccount, type AccountUser } from './api'

function parseRouteFromLocation(): {
  route: AppRoute
  plan?: string
  next?: AppRoute
} {
  const path = window.location.pathname
  const params = new URLSearchParams(window.location.search)
  const plan = params.get('plan') || undefined
  const rawNext = params.get('next')
  const next: AppRoute =
    rawNext === '/payment' || rawNext === '/signin' || rawNext === '/signup' || rawNext === '/'
      ? rawNext
      : '/payment'

  if (path === '/payment') return { route: '/payment', plan, next }
  if (path === '/signin') return { route: '/signin', plan, next }
  if (path === '/signup') return { route: '/signup', plan, next }
  return { route: '/', plan, next }
}

export default function App() {
  const initial = parseRouteFromLocation()
  const [route, setRoute] = useState<AppRoute>(initial.route)
  const [pendingPlan, setPendingPlan] = useState<string | undefined>(initial.plan)
  const [pendingNext, setPendingNext] = useState<AppRoute>(initial.next || '/payment')
  const [user, setUser] = useState<AccountUser | null>(null)
  const [authRevision, setAuthRevision] = useState(0)

  const navigate = useCallback(
    (target: AppRoute, options?: { plan?: string; next?: string }) => {
      const search = new URLSearchParams()
      if (options?.plan) {
        search.set('plan', options.plan)
        setPendingPlan(options.plan)
      }
      if (options?.next) {
        search.set('next', options.next)
        if (
          options.next === '/' ||
          options.next === '/payment' ||
          options.next === '/signin' ||
          options.next === '/signup'
        ) {
          setPendingNext(options.next)
        }
      }
      const query = search.toString()
      const nextUrl = query ? `${target}?${query}` : target
      if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
        window.history.pushState({}, '', nextUrl)
      }
      setRoute(target)
      window.scrollTo({ top: 0 })
    },
    []
  )

  useEffect(() => {
    const onPopState = () => {
      const parsed = parseRouteFromLocation()
      setRoute(parsed.route)
      setPendingPlan(parsed.plan)
      if (parsed.next) setPendingNext(parsed.next)
    }
    const onAuthChanged = () => setAuthRevision((r) => r + 1)

    window.addEventListener('popstate', onPopState)
    window.addEventListener('esc:auth-changed', onAuthChanged)
    return () => {
      window.removeEventListener('popstate', onPopState)
      window.removeEventListener('esc:auth-changed', onAuthChanged)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    if (!getAuthToken()) {
      setUser(null)
      return
    }
    void getCurrentAccount()
      .then((account) => {
        if (!cancelled) setUser(account)
      })
      .catch(() => {
        if (!cancelled) setUser(null)
      })
    return () => {
      cancelled = true
    }
  }, [authRevision])

  const handleLogout = async () => {
    await logoutAccount()
    setUser(null)
    navigate('/')
  }

  return (
    <div className="obsidian-shell">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      <header className="top-navbar">
        <div className="top-navbar-inner">
          <a
            href="/"
            className="brand-link"
            onClick={(e) => {
              e.preventDefault()
              navigate('/')
            }}
          >
            <span className="brand-mark">Esc</span>
            <span className="brand-version">v1.3</span>
          </a>

          <nav className="primary-nav" aria-label="Primary Navigation">
            <a
              href="/"
              className={`nav-item ${route === '/' ? 'is-active' : ''}`}
              onClick={(e) => {
                e.preventDefault()
                navigate('/')
              }}
            >
              Overview
            </a>
            <a
              href="/payment"
              className={`nav-item ${route === '/payment' ? 'is-active' : ''}`}
              onClick={(e) => {
                e.preventDefault()
                navigate('/payment')
              }}
            >
              Payment
            </a>
          </nav>

          <div className="nav-account-actions">
            {user ? (
              <>
                <span className="account-chip" title={user.email}>
                  {user.email}
                </span>
                <button
                  type="button"
                  className="btn-nav-ghost"
                  onClick={() => void handleLogout()}
                >
                  Sign out
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  id="nav-signin"
                  className="btn-nav-ghost"
                  onClick={() => navigate('/signin', { next: route === '/payment' ? '/payment' : '/' })}
                >
                  Sign in
                </button>
                <button
                  type="button"
                  id="nav-signup"
                  className="btn-nav-solid"
                  onClick={() => navigate('/signup', { next: '/payment' })}
                >
                  Get started
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      <main id="main-content" className="main-content">
        {route === '/' && <LandingPage user={user} onNavigate={navigate} />}
        {route === '/payment' && (
          <PaymentPage user={user} initialPlan={pendingPlan} onNavigate={navigate} />
        )}
        {(route === '/signin' || route === '/signup') && (
          <AuthPage
            mode={route === '/signup' ? 'signup' : 'signin'}
            nextRoute={pendingNext}
            nextPlan={pendingPlan}
            onAuthenticated={(account, nextTarget, plan) => {
              setUser(account)
              navigate(nextTarget, plan ? { plan } : undefined)
            }}
            onSwitchMode={(nextMode) =>
              navigate(nextMode === 'signup' ? '/signup' : '/signin', {
                plan: pendingPlan,
                next: pendingNext,
              })
            }
          />
        )}
      </main>

      <footer className="site-footer">
        <div className="site-footer-inner">
          <div className="footer-left">
            <span className="brand-mark">Esc</span>
            <span className="footer-note">
              Local-first software memory · MIT License · Zero source code upload
            </span>
          </div>
          <nav className="footer-nav" aria-label="Footer Navigation">
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault()
                navigate('/')
              }}
            >
              Landing
            </a>
            <a
              href="/payment"
              onClick={(e) => {
                e.preventDefault()
                navigate('/payment')
              }}
            >
              Payment
            </a>
            <a
              href="/signin"
              onClick={(e) => {
                e.preventDefault()
                navigate('/signin')
              }}
            >
              Sign in
            </a>
            <a
              href="/signup"
              onClick={(e) => {
                e.preventDefault()
                navigate('/signup')
              }}
            >
              Sign up
            </a>
          </nav>
        </div>
      </footer>
    </div>
  )
}

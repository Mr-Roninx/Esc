import React, { useCallback, useEffect, useState } from 'react'
import { LandingPage, type AppRoute } from './LandingPage'
import { PaymentPage } from './PaymentPage'
import { UsagePage } from './UsagePage'
import { AuthPage } from './AuthPage'
import { POLICY_ROUTES, PolicyPage } from './PolicyPage'
import { SiteFooter } from './landing/SiteFooter'
import { SiteNav } from './landing/SiteNav'
import { getAuthToken, getCurrentAccount, logoutAccount, type AccountUser } from './api'

/** Pages that sign-in may return to; anything else in ?next= is ignored. */
const RETURN_ROUTES: AppRoute[] = ['/', '/payment', '/usage', '/signin', '/signup']
const returnRoute = (value?: string | null) => RETURN_ROUTES.find((route) => route === value)

function parseRouteFromLocation(): {
  route: AppRoute
  plan?: string
  next?: AppRoute
  resetToken?: string
} {
  const path = window.location.pathname
  const params = new URLSearchParams(window.location.search)
  const plan = params.get('plan') || undefined
  const resetToken = params.get('token') || undefined
  const next = returnRoute(params.get('next')) ?? '/payment'

  const policy = POLICY_ROUTES.find((item) => item === path)
  if (policy) return { route: policy, plan, next }
  if (path === '/payment') return { route: '/payment', plan, next }
  if (path === '/usage') return { route: '/usage', plan, next }
  if (path === '/signin') return { route: '/signin', plan, next }
  if (path === '/signup') return { route: '/signup', plan, next }
  if (path === '/forgot-password') return { route: '/forgot-password', plan, next }
  if (path === '/reset-password') return { route: '/reset-password', plan, next, resetToken }
  return { route: '/', plan, next }
}

export default function App() {
  const initial = parseRouteFromLocation()
  const [route, setRoute] = useState<AppRoute>(initial.route)
  const [pendingPlan, setPendingPlan] = useState<string | undefined>(initial.plan)
  const [pendingNext, setPendingNext] = useState<AppRoute>(initial.next || '/payment')
  const [pendingResetToken, setPendingResetToken] = useState<string | undefined>(initial.resetToken)
  const [user, setUser] = useState<AccountUser | null>(null)
  const [checkingAccount, setCheckingAccount] = useState(() => Boolean(getAuthToken()))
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
        const next = returnRoute(options.next)
        if (next) setPendingNext(next)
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
      setPendingResetToken(parsed.resetToken)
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
      setCheckingAccount(false)
      return
    }
    void getCurrentAccount()
      .then((account) => {
        if (!cancelled) setUser(account)
      })
      .catch(() => {
        if (!cancelled) setUser(null)
      })
      .finally(() => {
        if (!cancelled) setCheckingAccount(false)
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

      <SiteNav route={route} user={user} onNavigate={navigate} onSignOut={() => void handleLogout()} />

      <main id="main-content" className="main-content">
        {route === '/' && <LandingPage user={user} onNavigate={navigate} />}
        {POLICY_ROUTES.map((item) => route === item && <PolicyPage key={item} route={item} />)}
        {route === '/payment' && (
          <PaymentPage
            user={user}
            checkingAccount={checkingAccount}
            initialPlan={pendingPlan}
            onNavigate={navigate}
          />
        )}
        {route === '/usage' && (
          <UsagePage user={user} checkingAccount={checkingAccount} onNavigate={navigate} />
        )}
        {(route === '/signin' ||
          route === '/signup' ||
          route === '/forgot-password' ||
          route === '/reset-password') && (
          <AuthPage
            mode={
              route === '/signup'
                ? 'signup'
                : route === '/forgot-password'
                  ? 'forgot'
                  : route === '/reset-password'
                    ? 'reset'
                    : 'signin'
            }
            nextRoute={pendingNext}
            nextPlan={pendingPlan}
            initialResetToken={pendingResetToken}
            onAuthenticated={(account, nextTarget, plan) => {
              setUser(account)
              navigate(nextTarget, plan ? { plan } : undefined)
            }}
            onSwitchMode={(nextMode) =>
              navigate(
                nextMode === 'signup'
                  ? '/signup'
                  : nextMode === 'forgot'
                    ? '/forgot-password'
                    : nextMode === 'reset'
                      ? '/reset-password'
                      : '/signin',
                {
                  plan: pendingPlan,
                  next: pendingNext,
                }
              )
            }
          />
        )}
      </main>

      <SiteFooter user={user} onNavigate={navigate} />
    </div>
  )
}

import React from 'react'
import type { AccountUser } from '../api'
import type { AppRoute } from '../LandingPage'
import { EscLogo } from './EscLogo'

export interface SiteNavProps {
  route: AppRoute
  user: AccountUser | null
  onNavigate: (route: AppRoute, options?: { next?: string }) => void
  onSignOut: () => void
}

const SECTIONS = [
  { href: '/#capabilities', label: 'Features' },
  { href: '/#install', label: 'Install' },
]

export function SiteNav({ route, user, onNavigate, onSignOut }: SiteNavProps) {
  /** Real links, so open-in-new-tab works; a plain click stays in the app. */
  const routeLink = (target: AppRoute, options?: { next?: string }) => ({
    href: target,
    'aria-current': target === route ? ('page' as const) : undefined,
    onClick: (event: React.MouseEvent) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
      event.preventDefault()
      onNavigate(target, options)
    },
  })

  const pages = (
    <>
      {SECTIONS.map((item) => (
        <a key={item.href} href={item.href}>
          {item.label}
        </a>
      ))}
      <a {...routeLink('/payment')}>Pricing</a>
      {user && <a {...routeLink('/usage')}>Usage</a>}
    </>
  )
  const account = user ? (
    <>
      <span className="site-nav-email" title={user.email}>
        {user.email}
      </span>
      <button type="button" className="site-nav-outline" onClick={onSignOut}>
        Sign out
      </button>
    </>
  ) : (
    <a {...routeLink('/signin', { next: route === '/payment' || route === '/usage' ? route : '/' })}>
      Sign in
    </a>
  )

  return (
    <header className="esc-ui site-nav">
      <div className="site-nav-inner">
        <a className="site-nav-home" aria-label="Esc home" {...routeLink('/')}>
          <EscLogo />
        </a>
        <nav className="site-nav-pages" aria-label="Main">
          {pages}
        </nav>
        <div className="site-nav-account">{account}</div>
        <button type="button" className="site-nav-toggle" popoverTarget="site-menu">
          Menu
        </button>
        <nav
          id="site-menu"
          popover="auto"
          className="site-menu"
          aria-label="Main"
          onClick={(event) => {
            if (event.target !== event.currentTarget) event.currentTarget.hidePopover()
          }}
        >
          {pages}
          {account}
        </nav>
      </div>
    </header>
  )
}

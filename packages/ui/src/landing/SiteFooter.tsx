import type { MouseEvent } from 'react'
import type { AccountUser } from '../api'
import type { AppRoute } from '../LandingPage'

export interface SiteFooterProps {
  user: AccountUser | null
  onNavigate: (route: AppRoute) => void
}

export function SiteFooter({ user, onNavigate }: SiteFooterProps) {
  const route = (target: AppRoute) => ({
    href: target,
    onClick: (event: MouseEvent) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
      event.preventDefault()
      onNavigate(target)
    },
  })

  return (
    <footer className="esc-ui foot">
      <nav className="foot-links" aria-label="Footer">
        <a href="/#capabilities">Features</a>
        <a href="/#install">Install</a>
        <a {...route('/payment')}>Pricing</a>
        {!user && <a {...route('/signin')}>Sign in</a>}
        <a href="https://github.com/Mr-Roninx/Esc">GitHub</a>
      </nav>
      <nav className="foot-small" aria-label="Policies">
        <a {...route('/terms')}>Terms</a>
        <a {...route('/privacy')}>Privacy</a>
        <a {...route('/refunds')}>Refunds</a>
        <a {...route('/contact')}>Contact</a>
      </nav>
      <p>Your code stays on your computer. Open source, MIT license.</p>
    </footer>
  )
}

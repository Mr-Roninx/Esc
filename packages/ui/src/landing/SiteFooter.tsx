import type { MouseEvent } from 'react'
import type { AccountUser } from '../api'
import type { AppRoute } from '../LandingPage'

export interface SiteFooterProps {
  user: AccountUser | null
  onNavigate: (route: AppRoute) => void
  onTerms: () => void
}

export function SiteFooter({ user, onNavigate, onTerms }: SiteFooterProps) {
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
        <button type="button" className="footer-dialog-trigger" onClick={onTerms}>
          Terms &amp; privacy
        </button>
      </nav>
      <p>Your code stays on your computer. Open source, MIT license.</p>
    </footer>
  )
}

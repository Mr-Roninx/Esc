import React, { useEffect } from 'react'
import type { AccountUser } from './api'
import type { PolicyRoute } from './PolicyPage'
import { FeaturesSwitch } from './landing/FeaturesSwitch'
import { HowLayers } from './landing/HowLayers'
import { InstallMap } from './landing/InstallMap'
import { PlanStairs } from './landing/PlanStairs'
import { RippleField } from './landing/RippleField'
import './landing/landing.css'

export type AppRoute = '/' | '/payment' | '/usage' | '/signin' | '/signup' | '/forgot-password' | '/reset-password' | PolicyRoute

export interface LandingPageProps {
  user: AccountUser | null
  onNavigate: (route: AppRoute, options?: { plan?: string }) => void
}

export function Hero({ user, onNavigate }: LandingPageProps) {
  return (
    <section className="esc-ui hero">
      <RippleField />
      <div className="hero-copy">
        <h1>Know what breaks.</h1>
        <p>See what a change affects before you make it.</p>
        <button type="button" className="hero-action" onClick={() => onNavigate(user ? '/payment' : '/signup')}>
          {user ? 'Manage plan' : 'Start free'}
        </button>
      </div>
    </section>
  )
}

export const LandingPage: React.FC<LandingPageProps> = ({ user, onNavigate }) => {
  // The browser looks for the #section before this page has rendered, so finish the jump here
  useEffect(() => {
    const section = window.location.hash.slice(1)
    if (section) document.getElementById(section)?.scrollIntoView()
  }, [])

  return (
    <>
      <Hero user={user} onNavigate={onNavigate} />
      <HowLayers />
      <FeaturesSwitch />
      <InstallMap />
      <PlanStairs user={user} onNavigate={onNavigate} />
    </>
  )
}

import { useEffect, useState } from 'react'
import { apiFetch, type BillingPlan, type PlansResponse } from '../api'
import type { LandingPageProps } from '../LandingPage'

export const PLAN_LINES: Record<BillingPlan['tier'], string> = {
  free: 'Map, trace and check your code.',
  standard: 'The map updates as you code.',
  pro: 'Export the map. Track drift and incidents.',
}

/** Prices come from the server. Null while loading, and stays null if they can't be loaded. */
export function usePlans() {
  const [plans, setPlans] = useState<BillingPlan[] | null>(null)
  const [testMode, setTestMode] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let current = true
    apiFetch<PlansResponse>('/api/billing/plans')
      .then((response) => {
        if (!current) return
        setPlans(response.plans)
        setTestMode(response.billingProvider === 'simulated')
      })
      .catch((error: unknown) => {
        console.warn('Could not load plan prices', error)
        if (current) setFailed(true)
      })
    return () => {
      current = false
    }
  }, [])

  return { plans, testMode, failed }
}

export const price = (plan: BillingPlan) => `₹${plan.priceInr.toLocaleString('en-IN')}`

export function choosePlan(tier: BillingPlan['tier'], { user, onNavigate }: LandingPageProps) {
  if (tier === 'free') onNavigate(user ? '/payment' : '/signup')
  else onNavigate('/payment', { plan: tier })
}

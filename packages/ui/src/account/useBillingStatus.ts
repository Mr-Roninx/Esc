import { useCallback, useEffect, useRef, useState } from 'react'
import { apiFetch, type AccountUser, type BillingStatusResponse } from '../api'

/** The signed-in account's plan and usage. Status stays null while loading, signed out or failed. */
export function useBillingStatus(user: AccountUser | null) {
  const [status, setStatus] = useState<BillingStatusResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const latest = useRef(0)
  const userId = user?.id

  const reload = useCallback(async () => {
    const request = ++latest.current
    setError(null)
    if (!userId) {
      setStatus(null)
      return
    }
    try {
      const next = await apiFetch<BillingStatusResponse>('/api/billing/status')
      if (request === latest.current) setStatus(next)
    } catch (err) {
      if (request !== latest.current) return
      setStatus(null)
      setError(err instanceof Error ? err.message : 'Your usage didn’t load.')
    }
  }, [userId])

  useEffect(() => {
    void reload()
  }, [reload])

  return { status, error, reload }
}

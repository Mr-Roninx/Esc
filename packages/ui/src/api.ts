export class ApiError extends Error {
  public readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

export interface AccountUser {
  id: string
  name: string
  email: string
  billingKeyId: string
  createdAt: string
}

export interface AuthResponse {
  user: AccountUser
  token: string
  expiresAt: string
}

export interface BillingPlan {
  tier: 'free' | 'launch' | 'pro' | 'team' | 'enterprise'
  name: string
  priceUsd: number
  priceInr?: number
  currency?: string
  interval: string
  monthlyQuota: number
  badge?: string
  features?: string[]
}

export interface PlansResponse {
  plans: BillingPlan[]
  billingProvider?: 'razorpay' | 'stripe' | 'simulated'
  liveBillingReady?: boolean
}

export interface BillingStatusResponse {
  keyId: string
  keyName: string
  prefix: string
  billing: {
    tier: 'free' | 'launch' | 'pro' | 'team' | 'enterprise'
    status: 'active' | 'past_due' | 'canceled' | 'unpaid'
    customerId?: string
    subscriptionId?: string
    creditsRemaining: number
    creditsMonthlyQuota: number
    currentPeriodEnd: string | null
    paymentProvider: 'stripe' | 'razorpay' | 'simulated'
  }
  quota: {
    allowed: boolean
    reason?: string
    tier: string
    status: string
    creditsRemaining: number
    monthlyQuota: number
  }
}

export interface CheckoutResponse {
  sessionId: string
  checkoutUrl: string
  expiresAt: string
  tier: string
  provider: 'stripe' | 'razorpay' | 'simulated'
  amountPaise?: number
  currency?: string
}

const TOKEN_STORAGE_KEY = 'esc_session_token'

export function getAuthToken(): string {
  try {
    return window.sessionStorage.getItem(TOKEN_STORAGE_KEY) || ''
  } catch {
    return ''
  }
}

export function setAuthToken(token: string): void {
  try {
    const trimmed = token.trim()
    if (trimmed) {
      window.sessionStorage.setItem(TOKEN_STORAGE_KEY, trimmed)
    } else {
      window.sessionStorage.removeItem(TOKEN_STORAGE_KEY)
    }
    window.dispatchEvent(new CustomEvent('esc:auth-changed'))
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

export async function apiFetch<T = unknown>(
  path: string,
  init: RequestInit = {}
): Promise<T> {
  const token = getAuthToken()
  const headers = new Headers(init.headers || {})
  if (!headers.has('Content-Type') && init.body && typeof init.body === 'string') {
    headers.set('Content-Type', 'application/json')
  }
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`)
  }

  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  const res = await fetch(normalizedPath, {
    ...init,
    headers,
  })

  if (!res.ok) {
    let msg = `Request failed (${res.status})`
    try {
      const errData = (await res.json()) as { message?: unknown; error?: unknown }
      if (errData?.message) msg = String(errData.message)
      else if (errData?.error) msg = String(errData.error)
    } catch {
      // Ignore non-JSON error body
    }
    throw new ApiError(res.status, msg)
  }

  return (await res.json()) as T
}

export async function getCurrentAccount(): Promise<AccountUser | null> {
  if (!getAuthToken()) return null
  try {
    const res = await apiFetch<{ user: AccountUser }>('/api/auth/me')
    return res.user
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      setAuthToken('')
      return null
    }
    throw err
  }
}

export async function signupAccount(payload: {
  name: string
  email: string
  password: string
}): Promise<AccountUser> {
  const res = await apiFetch<AuthResponse>('/api/auth/signup', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  setAuthToken(res.token)
  return res.user
}

export async function loginAccount(payload: {
  email: string
  password: string
}): Promise<AccountUser> {
  const res = await apiFetch<AuthResponse>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  setAuthToken(res.token)
  return res.user
}

export async function logoutAccount(): Promise<void> {
  try {
    if (getAuthToken()) {
      await apiFetch('/api/auth/logout', { method: 'POST' })
    }
  } finally {
    setAuthToken('')
  }
}

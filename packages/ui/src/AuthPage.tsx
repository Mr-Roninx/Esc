import React, { useRef, useState } from 'react'
import { loginAccount, signupAccount, type AccountUser } from './api'
import type { AppRoute } from './LandingPage'

export interface AuthPageProps {
  mode: 'signin' | 'signup'
  nextRoute?: AppRoute
  nextPlan?: string
  onAuthenticated: (user: AccountUser, nextRoute: AppRoute, nextPlan?: string) => void
  onSwitchMode: (mode: 'signin' | 'signup') => void
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

interface FieldErrors {
  name?: string
  email?: string
  password?: string
}

export const AuthPage: React.FC<AuthPageProps> = ({
  mode,
  nextRoute = '/payment',
  nextPlan,
  onAuthenticated,
  onSwitchMode,
}) => {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [touched, setTouched] = useState<{ name?: boolean; email?: boolean; password?: boolean }>({})
  const [errors, setErrors] = useState<FieldErrors>({})
  const [serverError, setServerError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const nameRef = useRef<HTMLInputElement>(null)
  const emailRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)

  const validateField = (field: 'name' | 'email' | 'password', value: string): string | undefined => {
    if (field === 'name' && mode === 'signup') {
      const trimmed = value.trim()
      if (!trimmed) return 'Enter your full name.'
      if (trimmed.length > 80) return 'Full name must be 80 characters or fewer.'
    }
    if (field === 'email') {
      const trimmed = value.trim()
      if (!trimmed) return 'Enter your email address.'
      if (!EMAIL_RE.test(trimmed)) return 'Enter a valid email address.'
    }
    if (field === 'password') {
      if (!value) return 'Enter your password.'
      if (mode === 'signup' && value.length < 8) {
        return 'Password must be at least 8 characters.'
      }
    }
    return undefined
  }

  const handleModeChange = (targetMode: 'signin' | 'signup') => {
    setErrors({})
    setTouched({})
    setServerError(null)
    onSwitchMode(targetMode)
  }

  const handleBlur = (field: 'name' | 'email' | 'password', value: string) => {
    if (!touched[field]) return
    const err = validateField(field, value)
    setErrors((prev) => ({ ...prev, [field]: err }))
  }

  const handleFieldInput = (field: 'name' | 'email' | 'password', value: string) => {
    setTouched((prev) => ({ ...prev, [field]: true }))
    setServerError(null)
    if (errors[field]) {
      const nextErr = validateField(field, value)
      setErrors((prev) => ({ ...prev, [field]: nextErr }))
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setServerError(null)

    const nextErrors: FieldErrors = {
      name: mode === 'signup' ? validateField('name', name) : undefined,
      email: validateField('email', email),
      password: validateField('password', password),
    }

    setErrors(nextErrors)
    setTouched({ name: true, email: true, password: true })

    if (nextErrors.name) {
      nameRef.current?.focus()
      return
    }
    if (nextErrors.email) {
      emailRef.current?.focus()
      return
    }
    if (nextErrors.password) {
      passwordRef.current?.focus()
      return
    }

    setSubmitting(true)
    try {
      const account =
        mode === 'signup'
          ? await signupAccount({ name: name.trim(), email: email.trim(), password })
          : await loginAccount({ email: email.trim(), password })
      onAuthenticated(account, nextRoute, nextPlan)
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Authentication failed')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="page-container auth-page-shell">
      <div className="obsidian-card auth-card">
        <div className="segmented-control auth-mode-switch" role="group" aria-label="Authentication mode">
          <button
            type="button"
            aria-pressed={mode === 'signin'}
            className={mode === 'signin' ? 'is-active' : ''}
            onClick={() => handleModeChange('signin')}
          >
            Sign in
          </button>
          <button
            type="button"
            aria-pressed={mode === 'signup'}
            className={mode === 'signup' ? 'is-active' : ''}
            onClick={() => handleModeChange('signup')}
          >
            Create account
          </button>
        </div>

        <h1 id="auth-heading" className="auth-title">
          {mode === 'signup' ? 'Create your Esc account' : 'Sign in to Esc'}
        </h1>
        <p className="auth-subtitle">
          {mode === 'signup'
            ? 'Provision your local Esc billing profile and start in seconds.'
            : 'Access your subscription, monthly operational quota, and checkout.'}
        </p>

        {serverError && (
          <div className="feedback-alert is-error" role="alert">
            {serverError}
          </div>
        )}

        <form method="POST" onSubmit={handleSubmit} noValidate aria-labelledby="auth-heading">
          {mode === 'signup' && (
            <div className="form-field">
              <label htmlFor="auth-name" className="form-label">
                Full name
              </label>
              <input
                ref={nameRef}
                id="auth-name"
                name="name"
                type="text"
                autoComplete="name"
                enterKeyHint="next"
                required
                aria-invalid={errors.name ? 'true' : undefined}
                aria-describedby={errors.name ? 'auth-name-error' : undefined}
                value={name}
                onChange={(e) => {
                  setName(e.target.value)
                  handleFieldInput('name', e.target.value)
                }}
                onBlur={(e) => handleBlur('name', e.target.value)}
                className="form-input"
              />
              {errors.name && (
                <p id="auth-name-error" className="field-error" role="status">
                  {errors.name}
                </p>
              )}
            </div>
          )}

          <div className="form-field">
            <label htmlFor="auth-email" className="form-label">
              Email address
            </label>
            <input
              ref={emailRef}
              id="auth-email"
              name="email"
              type="email"
              inputMode="email"
              autoComplete="email"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              enterKeyHint="next"
              required
              aria-invalid={errors.email ? 'true' : undefined}
              aria-describedby={errors.email ? 'auth-email-error' : undefined}
              value={email}
              onChange={(e) => {
                setEmail(e.target.value)
                handleFieldInput('email', e.target.value)
              }}
              onBlur={(e) => handleBlur('email', e.target.value)}
              className="form-input"
            />
            {errors.email && (
              <p id="auth-email-error" className="field-error" role="status">
                {errors.email}
              </p>
            )}
          </div>

          <div className="form-field">
            <div className="password-label-row">
              <label htmlFor="auth-password" className="form-label">
                Password
              </label>
              <button
                type="button"
                className="btn-password-toggle"
                aria-pressed={showPassword}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                onClick={() => setShowPassword((prev) => !prev)}
              >
                {showPassword ? 'Hide' : 'Show'}
              </button>
            </div>
            <input
              ref={passwordRef}
              id="auth-password"
              name="password"
              type={showPassword ? 'text' : 'password'}
              autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
              minLength={8}
              enterKeyHint="done"
              required
              aria-invalid={errors.password ? 'true' : undefined}
              aria-describedby={
                errors.password
                  ? 'auth-password-error auth-password-hint'
                  : 'auth-password-hint'
              }
              value={password}
              onChange={(e) => {
                setPassword(e.target.value)
                handleFieldInput('password', e.target.value)
              }}
              onBlur={(e) => handleBlur('password', e.target.value)}
              className="form-input"
            />
            <p id="auth-password-hint" className="field-hint">
              {mode === 'signup' ? 'Use 8 or more characters.' : 'Enter your account password.'}
            </p>
            {errors.password && (
              <p id="auth-password-error" className="field-error" role="status">
                {errors.password}
              </p>
            )}
          </div>

          <button type="submit" className="btn-primary-solid btn-full" disabled={submitting}>
            {submitting
              ? mode === 'signup'
                ? 'Creating account...'
                : 'Signing in...'
              : mode === 'signup'
                ? 'Create account'
                : 'Sign in'}
          </button>
        </form>
      </div>
    </div>
  )
}

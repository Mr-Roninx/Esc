import React, { useRef, useState } from 'react'
import {
  loginAccount,
  requestPasswordResetAccount,
  resetPasswordAccount,
  signupAccount,
  type AccountUser,
} from './api'
import type { AppRoute } from './LandingPage'

export type AuthMode = 'signin' | 'signup' | 'forgot' | 'reset'

export interface AuthPageProps {
  mode: AuthMode
  nextRoute?: AppRoute
  nextPlan?: string
  initialResetToken?: string
  onAuthenticated: (user: AccountUser, nextRoute: AppRoute, nextPlan?: string) => void
  onSwitchMode: (mode: AuthMode) => void
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

interface FieldErrors {
  name?: string
  email?: string
  password?: string
  token?: string
}

export const AuthPage: React.FC<AuthPageProps> = ({
  mode,
  nextRoute = '/payment',
  nextPlan,
  initialResetToken,
  onAuthenticated,
  onSwitchMode,
}) => {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [resetToken, setResetToken] = useState(initialResetToken || '')
  const [showPassword, setShowPassword] = useState(false)
  const [touched, setTouched] = useState<{
    name?: boolean
    email?: boolean
    password?: boolean
    token?: boolean
  }>({})
  const [errors, setErrors] = useState<FieldErrors>({})
  const [serverError, setServerError] = useState<string | null>(null)
  const [infoMessage, setInfoMessage] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const nameRef = useRef<HTMLInputElement>(null)
  const emailRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  const tokenRef = useRef<HTMLInputElement>(null)

  const validateField = (
    field: 'name' | 'email' | 'password' | 'token',
    value: string
  ): string | undefined => {
    if (field === 'name' && mode === 'signup') {
      const trimmed = value.trim()
      if (!trimmed) return 'Enter your full name.'
      if (trimmed.length > 80) return 'Full name must be 80 characters or fewer.'
    }
    if (field === 'email' && (mode === 'signin' || mode === 'signup' || mode === 'forgot')) {
      const trimmed = value.trim()
      if (!trimmed) return 'Enter your email address.'
      if (!EMAIL_RE.test(trimmed)) return 'Enter a valid email address.'
    }
    if (field === 'token' && mode === 'reset') {
      const trimmed = value.trim()
      if (!trimmed) return 'Enter your reset token.'
      if (!trimmed.startsWith('esc_rst_')) return 'Reset token must start with esc_rst_.'
    }
    if (field === 'password' && mode !== 'forgot') {
      if (!value) return mode === 'reset' ? 'Enter a new password.' : 'Enter your password.'
      if ((mode === 'signup' || mode === 'reset') && value.length < 8) {
        return 'Password must be at least 8 characters.'
      }
    }
    return undefined
  }

  const handleModeChange = (targetMode: AuthMode) => {
    setErrors({})
    setTouched({})
    setServerError(null)
    setInfoMessage(null)
    onSwitchMode(targetMode)
  }

  const handleBlur = (field: 'name' | 'email' | 'password' | 'token', value: string) => {
    if (!touched[field]) return
    const err = validateField(field, value)
    setErrors((prev) => ({ ...prev, [field]: err }))
  }

  const handleFieldInput = (field: 'name' | 'email' | 'password' | 'token', value: string) => {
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
    setInfoMessage(null)

    const nextErrors: FieldErrors = {
      name: mode === 'signup' ? validateField('name', name) : undefined,
      email: mode !== 'reset' ? validateField('email', email) : undefined,
      token: mode === 'reset' ? validateField('token', resetToken) : undefined,
      password: mode !== 'forgot' ? validateField('password', password) : undefined,
    }

    setErrors(nextErrors)
    setTouched({ name: true, email: true, password: true, token: true })

    if (nextErrors.name) {
      nameRef.current?.focus()
      return
    }
    if (nextErrors.email) {
      emailRef.current?.focus()
      return
    }
    if (nextErrors.token) {
      tokenRef.current?.focus()
      return
    }
    if (nextErrors.password) {
      passwordRef.current?.focus()
      return
    }

    setSubmitting(true)
    try {
      if (mode === 'forgot') {
        const res = await requestPasswordResetAccount(email.trim())
        setInfoMessage(res.message)
      } else if (mode === 'reset') {
        const res = await resetPasswordAccount({
          token: resetToken.trim(),
          newPassword: password,
        })
        setPassword('')
        setResetToken('')
        setInfoMessage(res.message)
      } else {
        const account =
          mode === 'signup'
            ? await signupAccount({ name: name.trim(), email: email.trim(), password })
            : await loginAccount({ email: email.trim(), password })
        onAuthenticated(account, nextRoute, nextPlan)
      }
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Authentication request failed')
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
          <button
            type="button"
            aria-pressed={mode === 'forgot' || mode === 'reset'}
            className={mode === 'forgot' || mode === 'reset' ? 'is-active' : ''}
            onClick={() => handleModeChange('forgot')}
          >
            Reset password
          </button>
        </div>

        <h1 id="auth-heading" className="auth-title">
          {mode === 'signup'
            ? 'Create your Esc account'
            : mode === 'forgot'
              ? 'Reset your password'
              : mode === 'reset'
                ? 'Set a new password'
                : 'Sign in to Esc'}
        </h1>
        <p className="auth-subtitle">
          {mode === 'signup'
            ? 'Provision your Esc billing profile and Razorpay subscription in seconds.'
            : mode === 'forgot'
              ? 'Request a 15-minute reset link via configured email or enter a CLI-issued reset token.'
              : mode === 'reset'
                ? 'Enter your reset token and choose a new password of at least 8 characters.'
                : 'Access your Razorpay subscription, monthly operational quota, and CLI keys.'}
        </p>

        {serverError && (
          <div className="feedback-alert is-error" role="alert">
            {serverError}
          </div>
        )}

        {infoMessage && (
          <div className="feedback-alert is-info" role="status">
            {infoMessage}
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

          {mode !== 'reset' && (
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
                enterKeyHint={mode === 'forgot' ? 'done' : 'next'}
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
          )}

          {mode === 'reset' && (
            <div className="form-field">
              <label htmlFor="auth-reset-token" className="form-label">
                Reset token
              </label>
              <input
                ref={tokenRef}
                id="auth-reset-token"
                name="token"
                type="text"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="esc_rst_..."
                enterKeyHint="next"
                required
                aria-invalid={errors.token ? 'true' : undefined}
                aria-describedby={errors.token ? 'auth-token-error' : undefined}
                value={resetToken}
                onChange={(e) => {
                  setResetToken(e.target.value)
                  handleFieldInput('token', e.target.value)
                }}
                onBlur={(e) => handleBlur('token', e.target.value)}
                className="form-input"
              />
              {errors.token && (
                <p id="auth-token-error" className="field-error" role="status">
                  {errors.token}
                </p>
              )}
            </div>
          )}

          {mode !== 'forgot' && (
            <div className="form-field">
              <div className="password-label-row">
                <label htmlFor="auth-password" className="form-label">
                  {mode === 'reset' ? 'New password' : 'Password'}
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
                autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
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
              <div className="password-label-row">
                <p id="auth-password-hint" className="field-hint">
                  {mode === 'signin' ? 'Enter your account password.' : 'Use 8 or more characters.'}
                </p>
                {mode === 'signin' && (
                  <button
                    type="button"
                    className="btn-link-inline"
                    onClick={() => handleModeChange('forgot')}
                  >
                    Forgot password?
                  </button>
                )}
              </div>
              {errors.password && (
                <p id="auth-password-error" className="field-error" role="status">
                  {errors.password}
                </p>
              )}
            </div>
          )}

          <button type="submit" className="btn-primary-solid btn-full" disabled={submitting}>
            {submitting
              ? mode === 'signup'
                ? 'Creating account...'
                : mode === 'forgot'
                  ? 'Sending instructions...'
                  : mode === 'reset'
                    ? 'Updating password...'
                    : 'Signing in...'
              : mode === 'signup'
                ? 'Create account'
                : mode === 'forgot'
                  ? 'Send reset link'
                  : mode === 'reset'
                    ? 'Update password'
                    : 'Sign in'}
          </button>

          {(mode === 'forgot' || mode === 'reset') && (
            <div className="auth-aux-links">
              <button
                type="button"
                className="btn-link-inline"
                onClick={() => handleModeChange(mode === 'forgot' ? 'reset' : 'forgot')}
              >
                {mode === 'forgot' ? 'Already have a reset token?' : 'Need a new reset email?'}
              </button>
              <button
                type="button"
                className="btn-link-inline"
                onClick={() => handleModeChange('signin')}
              >
                Back to sign in
              </button>
            </div>
          )}
        </form>
      </div>
    </div>
  )
}

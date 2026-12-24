import React, { useRef, useState } from 'react'
import {
  loginAccount,
  requestPasswordResetAccount,
  resetPasswordAccount,
  signupAccount,
  type AccountUser,
} from './api'
import type { AppRoute } from './LandingPage'
import { Tiles } from './account/Tiles'
import './landing/landing.css'
import './account/account.css'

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

const TITLES: Record<AuthMode, string> = {
  signin: 'Welcome back.',
  signup: 'Create your account.',
  forgot: 'Reset your password.',
  reset: 'Set a new password.',
}

const SUBMIT: Record<AuthMode, { idle: string; busy: string }> = {
  signin: { idle: 'Sign in', busy: 'Signing in' },
  signup: { idle: 'Create account', busy: 'Creating account' },
  forgot: { idle: 'Send reset link', busy: 'Sending' },
  reset: { idle: 'Update password', busy: 'Updating' },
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
      if (!trimmed) return 'Enter your reset code.'
      if (!trimmed.startsWith('esc_rst_')) return 'A reset code starts with esc_rst_.'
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

  const filled = {
    signin: [email, password],
    signup: [name, email, password],
    forgot: [email],
    reset: [resetToken, password],
  }[mode]
  const share = filled.filter(Boolean).length / filled.length

  return (
    <div className="esc-ui acct acct-auth">
      <div>
        <h1 id="auth-heading">{TITLES[mode]}</h1>

        {serverError && (
          <p className="notice is-error" role="alert">
            {serverError}
          </p>
        )}
        {infoMessage && (
          <p className="notice" role="status">
            {infoMessage}
          </p>
        )}

        <form method="POST" className="acct-form" onSubmit={handleSubmit} noValidate aria-labelledby="auth-heading">
          {mode === 'signup' && (
            <div className="acct-field">
              <label htmlFor="auth-name">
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
              />
              {errors.name && (
                <p id="auth-name-error" className="acct-error" role="status">
                  {errors.name}
                </p>
              )}
            </div>
          )}

          {mode !== 'reset' && (
            <div className="acct-field">
              <label htmlFor="auth-email">
                Email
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
              />
              {errors.email && (
                <p id="auth-email-error" className="acct-error" role="status">
                  {errors.email}
                </p>
              )}
            </div>
          )}

          {mode === 'reset' && (
            <div className="acct-field">
              <label htmlFor="auth-reset-token">
                Reset code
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
              />
              {errors.token && (
                <p id="auth-token-error" className="acct-error" role="status">
                  {errors.token}
                </p>
              )}
            </div>
          )}

          {mode !== 'forgot' && (
            <div className="acct-field">
              <label htmlFor="auth-password">{mode === 'reset' ? 'New password' : 'Password'}</label>
              <div className="acct-input">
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
                    [errors.password && 'auth-password-error', mode !== 'signin' && 'auth-password-hint']
                      .filter(Boolean)
                      .join(' ') || undefined
                  }
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value)
                    handleFieldInput('password', e.target.value)
                  }}
                  onBlur={(e) => handleBlur('password', e.target.value)}
                />
                <button
                  type="button"
                  aria-pressed={showPassword}
                  aria-label="Show password"
                  onClick={() => setShowPassword((prev) => !prev)}
                >
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
              {mode !== 'signin' && (
                <p id="auth-password-hint" className="acct-hint">
                  Use 8 or more characters.
                </p>
              )}
              {errors.password && (
                <p id="auth-password-error" className="acct-error" role="status">
                  {errors.password}
                </p>
              )}
            </div>
          )}

          <button type="submit" className="acct-main" disabled={submitting}>
            {submitting ? SUBMIT[mode].busy : SUBMIT[mode].idle}
          </button>
        </form>

        {mode === 'signup' && (
          <p className="acct-hint acct-agree">
            By creating an account you agree to the <a href="/terms">terms</a> and <a href="/privacy">privacy policy</a>.
          </p>
        )}
        {mode === 'forgot' && (
          <p className="acct-hint acct-agree">
            No email? <a href="/contact">Contact us</a>.
          </p>
        )}

        <div className="acct-links">
          {mode === 'signin' && (
            <>
              <button type="button" onClick={() => handleModeChange('forgot')}>
                Forgot password?
              </button>
              <button type="button" onClick={() => handleModeChange('signup')}>
                Create an account
              </button>
            </>
          )}
          {mode === 'signup' && (
            <button type="button" onClick={() => handleModeChange('signin')}>
              I have an account
            </button>
          )}
          {(mode === 'forgot' || mode === 'reset') && (
            <>
              <button type="button" onClick={() => handleModeChange('signin')}>
                Back to sign in
              </button>
              <button type="button" onClick={() => handleModeChange(mode === 'forgot' ? 'reset' : 'forgot')}>
                {mode === 'forgot' ? 'I have a reset code' : 'Send a new link'}
              </button>
            </>
          )}
        </div>
      </div>
      <Tiles lit={Math.round(8 + share * 92)} />
    </div>
  )
}

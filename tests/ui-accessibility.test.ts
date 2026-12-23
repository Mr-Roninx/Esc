import { describe, it, expect } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'

describe('Commercial 3-Page Web UI & Accessibility Audit', () => {
  const appFile = path.resolve('packages/ui/src/App.tsx')
  const landingFile = path.resolve('packages/ui/src/LandingPage.tsx')
  const paymentFile = path.resolve('packages/ui/src/PaymentPage.tsx')
  const authFile = path.resolve('packages/ui/src/AuthPage.tsx')
  const usageFile = path.resolve('packages/ui/src/UsagePage.tsx')

  it('removes legacy Workbench pages and limits App.tsx routes to Landing, Payment, and Auth', () => {
    const removedComponents = [
      'packages/ui/components/Graph3DViewer.tsx',
      'packages/ui/components/AgentJobCoordinator.tsx',
      'packages/ui/components/ProjectExplorer.tsx',
      'packages/ui/components/MCPConnectorHub.tsx',
      'packages/ui/components/BillingDashboard.tsx',
    ]
    for (const rel of removedComponents) {
      expect(fs.existsSync(path.resolve(rel))).toBe(false)
    }

    const appContent = fs.readFileSync(appFile, 'utf-8')
    expect(appContent).toContain('<LandingPage')
    expect(appContent).toContain('<PaymentPage')
    expect(appContent).toContain('<AuthPage')
    expect((appContent.match(/<h1\b/g) || []).length).toBe(0)
  })

  it('enforces a single H1 landmark on each of Landing, Payment, Usage, and Auth pages', () => {
    for (const file of [landingFile, paymentFile, usageFile, authFile]) {
      expect(fs.existsSync(file)).toBe(true)
      const content = fs.readFileSync(file, 'utf-8')
      expect((content.match(/<h1\b/g) || []).length).toBe(1)
    }
  })

  it('implements semantic labels, autocomplete, and accessible toggles on AuthPage', () => {
    const authContent = fs.readFileSync(authFile, 'utf-8')
    expect(authContent).toContain('<form method="POST"')
    expect(authContent).toContain('htmlFor="auth-email"')
    expect(authContent).toContain('htmlFor="auth-password"')
    expect(authContent).toContain('autoComplete="email"')
    expect(authContent).toContain('aria-pressed={showPassword}')
    expect(authContent).toContain('aria-invalid=')
    expect(authContent).toContain('aria-describedby=')
  })

  it('implements accessible plan selection and status announcements on PaymentPage', () => {
    const paymentContent = fs.readFileSync(paymentFile, 'utf-8')
    expect(paymentContent).toContain('<fieldset')
    expect(paymentContent).toContain('<legend')
    expect(paymentContent).toContain('type="radio"')
    expect(paymentContent).toContain('role="alert"')
    expect(paymentContent).toContain('role="status"')
  })

  it('labels the meter, forms and messages on UsagePage', () => {
    const usageContent = fs.readFileSync(usageFile, 'utf-8')
    expect(usageContent).toContain('role="meter"')
    expect(usageContent).toContain('aria-valuetext=')
    expect(usageContent).toContain('htmlFor="current-password"')
    expect(usageContent).toContain('htmlFor="new-password"')
    expect(usageContent).toContain('aria-expanded={open}')
    expect(usageContent).toContain('role="alert"')
    expect(usageContent).toContain('role="status"')
  })
})

import { chromium } from 'playwright'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { createEscServer } from '../packages/cli/dist/index.mjs'

async function runPlaywrightSuite() {
  console.log('Starting Esc Commercial 3-Page Playwright Verification Suite...')
  const shotsDir = path.resolve(process.env.ESC_E2E_SHOTS_DIR || 'shots')
  fs.mkdirSync(shotsDir, { recursive: true })

  const e2eWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-e2e-'))
  fs.mkdirSync(path.join(e2eWorkspace, '.esc'), { recursive: true })
  fs.writeFileSync(
    path.join(e2eWorkspace, '.esc', 'config.json'),
    JSON.stringify({ projectId: 'esc-commercial-e2e', noLlm: true }, null, 2)
  )

  const serverHandle = await createEscServer({
    projectRoot: e2eWorkspace,
    port: 0,
    host: '127.0.0.1',
  })
  const baseUrl = `http://127.0.0.1:${serverHandle.port}`

  let browser
  const results = []
  const runtimeErrors = []
  const record = (name, passed, details = '') => {
    results.push({ name, passed, details })
    const icon = passed ? '✓' : '✗'
    console.log(`  ${icon} [${passed ? 'PASS' : 'FAIL'}] ${name}${details ? ` (${details})` : ''}`)
  }

  try {
    browser = await chromium.launch({
      headless: true,
      executablePath: process.env.ESC_E2E_BROWSER_EXECUTABLE || undefined,
    })
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      userAgent: 'Esc-Commercial-E2E-Agent',
    })
    const page = await context.newPage()
    page.on('pageerror', (err) => runtimeErrors.push(`pageerror: ${err.message}`))
    page.on('console', (msg) => {
      if (msg.type() === 'error') runtimeErrors.push(`console.error: ${msg.text()}`)
    })
    page.on('response', (res) => {
      if (res.status() >= 500) runtimeErrors.push(`HTTP ${res.status()} at ${res.url()}`)
    })

    // 1. Landing Page
    await page.goto(baseUrl, { waitUntil: 'networkidle' })
    const title = await page.title()
    record('Landing Page Title', title.includes('Esc'), title)
    record('Accessibility Skip Link Exists', (await page.$('.skip-link')) !== null)
    record('Single H1 on Landing', (await page.$$eval('h1', (els) => els.length)) === 1)
    await page.screenshot({ path: path.join(shotsDir, 'commercial-landing.png') })

    // 2. Navigate to Sign Up & Create Account
    await page.click('#nav-signup')
    await page.waitForSelector('#auth-name')
    record('Single H1 on Sign Up', (await page.$$eval('h1', (els) => els.length)) === 1)

    // Validation check on empty submit
    await page.click('button[type="submit"]')
    const nameErrorText = await page.textContent('#auth-name-error')
    record('Sign Up Validation Highlights Missing Name', Boolean(nameErrorText && nameErrorText.includes('full name')))

    await page.fill('#auth-name', 'Test Builder')
    await page.fill('#auth-email', 'builder@example.com')
    await page.fill('#auth-password', 'password-secure-123')
    await page.screenshot({ path: path.join(shotsDir, 'commercial-signup.png') })
    await page.click('button[type="submit"]')

    // Redirected to Payment page signed in
    await page.waitForSelector('.payment-layout')
    record('Signed In Account Chip Displayed', Boolean(await page.textContent('.account-chip')))
    record('Single H1 on Payment', (await page.$$eval('h1', (els) => els.length)) === 1)

    // Verify 3 subscription plans (Free, Standard ₹49, Pro ₹149) and currency toggle
    const planCards = await page.locator('.plan-option-card').allTextContents()
    record(
      'Three Plans Displayed (Free, Standard, Pro)',
      planCards.length === 3 &&
        planCards.some((t) => t.includes('Free') && t.includes('₹0')) &&
        planCards.some((t) => t.includes('Standard') && t.includes('₹49')) &&
        planCards.some((t) => t.includes('Pro') && t.includes('₹149')),
      `plans=${planCards.length}`
    )

    // Select Pro and verify INR summary updates cleanly, then restore Standard for Razorpay checkout
    await page.locator('.plan-option-card:has(input[value="pro"])').click()
    const proSummary = await page.textContent('.summary-total')
    await page.locator('.plan-option-card:has(input[value="standard"])').click()
    const stdSummary = await page.textContent('.summary-total')
    const hasQuotaMeter = (await page.locator('.quota-meter-track').count()) === 1
    record(
      'Razorpay Dashboard Plans & Quota Meter',
      Boolean(
        hasQuotaMeter &&
          proSummary &&
          proSummary.includes('149') &&
          stdSummary &&
          stdSummary.includes('49')
      )
    )

    await page.click('form.payment-layout button[type="submit"]')
    await page.waitForSelector('.checkout-result-box')
    const sessionText = await page.textContent('.checkout-result-box')
    record('Checkout Session Prepared on Payment Page', Boolean(sessionText && sessionText.includes('Session ID:')))

    await page.click('button:has-text("Generate CLI / MCP key")')
    await page.waitForSelector('.cli-token-reveal')
    const cliRevealText = await page.textContent('.cli-token-reveal')
    record('CLI License Token Issued on Payment Page', Boolean(cliRevealText && cliRevealText.includes('esc api set esc_live_')))
    await page.screenshot({ path: path.join(shotsDir, 'commercial-payment.png') })

    // Legal dialog check
    await page.click('.footer-dialog-trigger')
    await page.waitForSelector('dialog.legal-dialog[open]')
    record('Terms & Privacy Modal Opens Cleanly', true)
    await page.click('dialog.legal-dialog button[type="submit"]')
    await page.waitForTimeout(100)
    record('Terms & Privacy Modal Closes Cleanly', (await page.$('dialog.legal-dialog[open]')) === null)

    // 3. Sign Out, Forgot Password Check & Sign In
    await page.click('button:has-text("Sign out")')
    await page.waitForSelector('#nav-signin')
    await page.click('#nav-signin')
    await page.click('button:has-text("Forgot password?")')
    await page.waitForSelector('#auth-email')
    await page.fill('#auth-email', 'builder@example.com')
    await page.click('button[type="submit"]')
    await page.waitForSelector('.feedback-alert.is-info')
    record('Forgot Password Screen Submits Cleanly', true)
    await page.click('button:has-text("Back to sign in")')
    await page.waitForSelector('#auth-email')
    await page.fill('#auth-email', 'builder@example.com')
    await page.fill('#auth-password', 'password-secure-123')
    await page.click('button[type="submit"]')
    await page.waitForSelector('.account-chip')
    record('Sign In Restores Account Session', (await page.textContent('.account-chip'))?.includes('builder@example.com') === true)

    // 4. Mobile Responsiveness (390x844)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(`${baseUrl}/payment`, { waitUntil: 'networkidle' })
    const overflowPayment = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
    record('Zero Horizontal Overflow on 390px Payment', !overflowPayment)
    await page.screenshot({ path: path.join(shotsDir, 'commercial-mobile-payment.png'), fullPage: true })

    record('Zero Runtime Console/Page/5xx Errors', runtimeErrors.length === 0, runtimeErrors.join('; '))

    const passedCount = results.filter((r) => r.passed).length
    console.log(`Total: ${results.length} | Passed: ${passedCount} | Failed: ${results.length - passedCount}`)
    if (passedCount !== results.length) {
      process.exitCode = 1
    }
  } catch (err) {
    console.error('Playwright Suite Error:', err)
    process.exitCode = 1
  } finally {
    await browser?.close()
    await serverHandle.close()
    try {
      fs.rmSync(e2eWorkspace, { recursive: true, force: true })
    } catch {
      // ignore
    }
  }
}

runPlaywrightSuite()

import { chromium } from 'playwright'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { createEscServer } from '../packages/cli/dist/index.mjs'

async function runPlaywrightSuite() {
  console.log('Starting Esc Commercial Playwright Verification Suite...')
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
    await page.click('.hero-action')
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
    await page.waitForSelector('.pay-plan')
    record('Signed In Account Chip Displayed', Boolean(await page.textContent('.site-nav-email')))
    record('Single H1 on Payment', (await page.$$eval('h1', (els) => els.length)) === 1)

    // Verify 3 subscription plans (Free, Standard ₹49, Pro ₹149) and currency toggle
    const planCards = await page.locator('.pay-plan').allTextContents()
    record(
      'Three Plans Displayed (Free, Standard, Pro)',
      planCards.length === 3 &&
        planCards.some((t) => t.includes('Free') && t.includes('₹0')) &&
        planCards.some((t) => t.includes('Standard') && t.includes('₹49')) &&
        planCards.some((t) => t.includes('Pro') && t.includes('₹149')),
      `plans=${planCards.length}`
    )

    // Select Pro and verify INR summary updates cleanly, then restore Standard for Razorpay checkout
    await page.locator('.pay-plan:has(input[value="pro"])').click()
    const proSummary = await page.textContent('.pay-due')
    await page.locator('.pay-plan:has(input[value="standard"])').click()
    const stdSummary = await page.textContent('.pay-due')
    record(
      'Payment Total Follows the Selected Plan',
      Boolean(
          proSummary &&
          proSummary.includes('149') &&
          stdSummary &&
          stdSummary.includes('49')
      )
    )

    await page.click('form.pay-form button[type="submit"]')
    await page.waitForSelector('.pay-ready')
    const sessionText = await page.textContent('.pay-ready')
    record('Checkout Session Prepared on Payment Page', Boolean(sessionText && sessionText.includes('Session ID:')))

    // Checkout opens in this tab, so the account must still be signed in on return
    await page.click('.pay-ready a')
    await page.waitForSelector('.notice[role="status"]')
    record(
      'Return From Checkout Keeps Session and Claims No Payment',
      (await page.locator('.site-nav-email').count()) > 0 &&
        Boolean((await page.textContent('.notice[role="status"]'))?.includes('No money was taken'))
    )
    await page.screenshot({ path: path.join(shotsDir, 'commercial-payment.png') })

    // Usage page
    await page.click('.site-nav-pages a:has-text("Usage")')
    await page.waitForSelector('.use-actions')
    record('Single H1 on Usage', (await page.$$eval('h1', (els) => els.length)) === 1)
    const meter = page.getByRole('meter')
    record(
      'Usage Meter Shows Actions Left',
      (await meter.count()) === 1 &&
        (await meter.getAttribute('aria-valuetext')) === '1,000 of 1,000' &&
        Boolean((await page.textContent('h1'))?.includes('1,000 actions left'))
    )

    await page.click('button:has-text("Create key")')
    await page.waitForSelector('.use-key')
    const cliRevealText = await page.textContent('.use-key')
    record('CLI License Token Issued on Usage Page', Boolean(cliRevealText && cliRevealText.includes('esc api set esc_live_')))

    await page.click('.use-actions button:has-text("Change"):not(:has-text("plan"))')
    await page.fill('#current-password', 'not-the-password')
    await page.fill('#new-password', 'password-changed-456')
    await page.click('button:has-text("Save password")')
    // Wrong password must be refused; the browser logs that refusal as a console error
    await page.waitForSelector('.use-actions .acct-error')
    for (let i = runtimeErrors.length - 1; i >= 0; i--) {
      if (/console\.error: Failed to load resource.*\b40[01]\b/.test(runtimeErrors[i])) runtimeErrors.splice(i, 1)
    }
    await page.fill('#current-password', 'password-secure-123')
    await page.click('button:has-text("Save password")')
    await page.waitForSelector('.use-done')
    await page.reload({ waitUntil: 'networkidle' })
    record(
      'Password Change Refuses a Wrong Password, Then Keeps This Session',
      (await page.locator('.use-actions').count()) === 1
    )
    await page.screenshot({ path: path.join(shotsDir, 'commercial-usage.png') })

    // Policy pages: reached from the footer, and by their own address
    for (const name of ['Terms', 'Privacy', 'Refunds', 'Contact']) {
      await page.click(`.foot-small a:has-text("${name}")`)
      await page.waitForSelector(`h1:has-text("${name}")`)
      const opened = page.url().endsWith(`/${name.toLowerCase()}`)
      await page.reload({ waitUntil: 'networkidle' })
      record(
        `${name} Page Opens and Has Its Own Address`,
        opened && (await page.textContent('h1')) === `${name}.` && (await page.locator('.policy section').count()) > 0
      )
    }
    await page.setViewportSize({ width: 390, height: 844 })
    record(
      'Zero Horizontal Overflow on 390px Contact',
      await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)
    )
    await page.setViewportSize({ width: 1440, height: 900 })

    // 3. Sign Out, Forgot Password Check & Sign In
    await page.click('button:has-text("Sign out")')
    await page.waitForSelector('.site-nav-account a')
    await page.click('.site-nav-account a')
    await page.click('button:has-text("Forgot password?")')
    await page.waitForSelector('#auth-email')
    await page.fill('#auth-email', 'builder@example.com')
    await page.click('button[type="submit"]')
    await page.waitForSelector('.notice[role="status"]')
    record('Forgot Password Screen Submits Cleanly', true)
    await page.click('button:has-text("Back to sign in")')
    await page.waitForSelector('#auth-email')
    await page.fill('#auth-email', 'builder@example.com')
    await page.fill('#auth-password', 'password-changed-456')
    await page.click('button[type="submit"]')
    await page.waitForSelector('.site-nav-email')
    record('Sign In Restores Account Session', (await page.textContent('.site-nav-email'))?.includes('builder@example.com') === true)

    // 4. Mobile Responsiveness (390x844)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(`${baseUrl}/payment`, { waitUntil: 'networkidle' })
    const overflowPayment = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
    record('Zero Horizontal Overflow on 390px Payment', !overflowPayment)
    await page.screenshot({ path: path.join(shotsDir, 'commercial-mobile-payment.png'), fullPage: true })

    await page.goto(`${baseUrl}/usage`, { waitUntil: 'networkidle' })
    record(
      'Zero Horizontal Overflow on 390px Usage',
      await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)
    )
    await page.evaluate(() => sessionStorage.clear())
    await page.reload({ waitUntil: 'networkidle' })
    await page.click('main button:has-text("Sign in")')
    await page.waitForSelector('#auth-email')
    record('Signed Out Usage Returns Here After Sign In', page.url().includes('next=%2Fusage'))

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

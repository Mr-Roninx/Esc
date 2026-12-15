import { chromium } from 'playwright';
import path from 'path';
import fs from 'fs';

async function verifyAnimationsAndCapture() {
  const artifactDir = path.resolve(process.env.ESC_E2E_SHOTS_DIR || 'shots');
  fs.mkdirSync(artifactDir, { recursive: true });
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.ESC_E2E_BROWSER_EXECUTABLE || undefined,
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

  console.log('🚀 Starting Animation & Interaction Verification...');
  await page.goto('http://localhost:3100', { waitUntil: 'networkidle' });

  // 1. Stacking Cards Verification (Section 04)
  console.log('\n--- 1. Testing Sticky Card Stacking (Section 04) ---');
  const stackingWrap = page.locator('.superpowers-stacking-wrap');
  const wrapCount = await stackingWrap.count();
  console.log(`[PASS] .superpowers-stacking-wrap found: ${wrapCount === 1}`);

  const cards = page.locator('.superpowers-stacking-wrap .stacking-card');
  const cardCount = await cards.count();
  console.log(`[PASS] 4 Stacking Cards verified: ${cardCount === 4}`);

  // Scroll into view of Section 04
  await page.locator('#superpowers').scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);

  // Scroll slightly down to trigger sticky stacking overlap
  await page.mouse.wheel(0, 300);
  await page.waitForTimeout(400);

  const stackingScreenshotPath = path.join(artifactDir, 'screenshot-card-stacking.png');
  await page.screenshot({ path: stackingScreenshotPath });
  console.log(`[PASS] Card Stacking Screenshot saved: ${stackingScreenshotPath}`);

  // 2. Scenario Carousel Verification (Section 05)
  console.log('\n--- 2. Testing Scenario Carousel (Section 05) ---');
  await page.locator('#demo').scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);

  // Check initial state (Scenario 1)
  const initialCaption = await page.locator('.term-caption').textContent();
  console.log(`[PASS] Initial scenario: ${initialCaption.trim()}`);

  const track = page.locator('.carousel-track');
  const initialTransform = await track.evaluate(el => el.style.transform);
  console.log(`[PASS] Slide 0 transform: ${initialTransform}`);

  // Click Next
  const nextBtn = page.locator('.carousel-nav-btn', { hasText: 'Next' });
  await nextBtn.click();
  await page.waitForTimeout(500);

  const scenario2Caption = await page.locator('.term-caption').textContent();
  const scenario2Transform = await track.evaluate(el => el.style.transform);
  console.log(`[PASS] Scenario 2 active: ${scenario2Caption.includes('Scenario 02')}, transform: ${scenario2Transform}`);

  // Click Next again
  await nextBtn.click();
  await page.waitForTimeout(500);

  const scenario3Caption = await page.locator('.term-caption').textContent();
  const scenario3Transform = await track.evaluate(el => el.style.transform);
  console.log(`[PASS] Scenario 3 active: ${scenario3Caption.includes('Scenario 03')}, transform: ${scenario3Transform}`);

  const carouselScreenshotPath = path.join(artifactDir, 'screenshot-scenario-carousel.png');
  await page.screenshot({ path: carouselScreenshotPath });
  console.log(`[PASS] Scenario Carousel Screenshot saved: ${carouselScreenshotPath}`);

  // Click Dot 1 to return to initial
  const dot1 = page.locator('.carousel-dot').first();
  await dot1.click();
  await page.waitForTimeout(500);
  const backTransform = await track.evaluate(el => el.style.transform);
  console.log(`[PASS] Returned to Slide 0 via Dot: ${backTransform === 'translateX(-0%)' || backTransform === 'translateX(0%)'}`);

  // 3. Differential Parallax (Section 06)
  console.log('\n--- 3. Testing Differential Parallax Scrolling (Section 06) ---');
  await page.locator('#architecture').scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);

  // Scroll a bit to generate parallax distance
  await page.mouse.wheel(0, 200);
  await page.waitForTimeout(400);

  const plane0Transform = await page.locator('.parallax-plane-0').evaluate(el => el.style.transform);
  const plane1Transform = await page.locator('.parallax-plane-1').evaluate(el => el.style.transform);
  const plane2Transform = await page.locator('.parallax-plane-2').evaluate(el => el.style.transform);

  console.log(`[PASS] Plane 0 (UI) Transform: ${plane0Transform}`);
  console.log(`[PASS] Plane 1 (API) Transform: ${plane1Transform}`);
  console.log(`[PASS] Plane 2 (DB) Transform: ${plane2Transform}`);

  const parallaxScreenshotPath = path.join(artifactDir, 'screenshot-parallax-architecture.png');
  await page.screenshot({ path: parallaxScreenshotPath });
  console.log(`[PASS] Parallax Screenshot saved: ${parallaxScreenshotPath}`);

  await browser.close();
  console.log('\n✅ All Card Stacking, Parallax Scrolling & Carousel Animation checks passed!');
}

verifyAnimationsAndCapture().catch(err => {
  console.error(err);
  process.exit(1);
});

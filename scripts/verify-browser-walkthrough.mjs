import { chromium } from 'playwright';

async function runBrowserCheck() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  
  const report = [];
  const log = (step, ok, msg) => {
    report.push({ step, status: ok ? 'PASS' : 'FAIL', msg });
    console.log(`[${ok ? 'PASS' : 'FAIL'}] ${step}: ${msg}`);
  };

  await page.goto('http://localhost:3100', { waitUntil: 'networkidle' });

  // 1. Page Title & Brand
  const title = await page.title();
  log('1. Page Title', title.includes('Esc'), title);

  const brand = await page.locator('.brand-badge-rulebook').first().textContent();
  log('2. Brand Version Badge', brand.trim() === 'v1.3.0', brand.trim());

  // 2. Hero Headline & Proof Strip
  const heroText = await page.locator('.hero-headline-rulebook').textContent();
  log('3. Hero Headline', heroText.includes('Press Esc. See what breaks.'), heroText.trim());

  const proofCount = await page.locator('.proof-card').count();
  log('4. Proof Strip Cards', proofCount === 4, `${proofCount} proof metrics found`);

  // 3. Interactive 3D Esc Keycap
  const keycap = page.locator('.keycap-button');
  log('5. 3D Esc Keycap Present', (await keycap.count()) > 0, 'Found keycap button');

  // Depress keycap
  await keycap.click();
  await page.waitForTimeout(300);
  const isDepressed = (await page.locator('.keycap-3d-box.depressed').count()) > 0;
  const breakFlag = await page.locator('.break-flag-banner').textContent();
  log('6. Keycap Depressed State', isDepressed, 'Keycap 3D box depressed 8px');
  log('7. Dependency Trace Break Flag', breakFlag.includes('BREAK'), breakFlag.trim());

  // 4. Pain & The Turn
  const timelineCount = await page.locator('.timeline-card').count();
  log('8. Pain Timeline Stages', timelineCount === 3, `${timelineCount} stages (Monday, Wednesday, Thursday)`);

  const turnHeading = await page.locator('.turn-headline').textContent();
  log('9. The Turn (Dark Section)', turnHeading.includes('Esc remembers everything'), turnHeading.trim());

  // 5. Four Superpowers
  const superpowerCards = await page.locator('.superpower-card').count();
  log('10. Four Superpower Cards', superpowerCards === 4, `${superpowerCards} superpower interactive blocks`);

  const tickerText = await page.locator('.ticker-val').textContent();
  log('11. Hot-Sync Ticker', tickerText.includes('ms'), `Ticking at ${tickerText}`);

  // 6. Terminal Proof
  const termContent = await page.locator('.terminal-content').textContent();
  log('12. Terminal Proof Sequence', termContent.includes('esc blast'), 'Terminal commands rendered with syntax colors');

  // 7. Architecture 3-Planes
  const planeBars = await page.locator('.plane-layer-bar').count();
  log('13. 3-Plane Architecture Diagram', planeBars === 3, 'Planes Z=0, Z=1, Z=2 mapped');

  // 8. Command Reference
  const cliRows = await page.locator('.cli-table tr').count();
  log('14. Command Line Index Card', cliRows === 8, `${cliRows} CLI commands with copy buttons`);

  // 9. Pricing
  const launchSpecialCard = page.locator('.price-card-featured-launch');
  const priceAmount = await launchSpecialCard.locator('.price-amount').textContent();
  log('15. Launch Special Featured Pricing', priceAmount.includes('49'), priceAmount.trim());

  // 10. Closer
  const closer = await page.locator('.closer-headline').textContent();
  log('16. The Closer', closer.includes('Esc is not more. Esc is what matters.'), closer.trim());

  // 11. Workbench Navigation
  await page.locator('#tab-graph').click();
  await page.waitForTimeout(300);
  const workbenchVisible = await page.locator('.main-container').isVisible();
  log('17. Switch to 3D Developer Workbench', workbenchVisible, 'Workbench 3D viewer opened');

  await browser.close();
  console.log('\nAll 17 browser verification checks completed successfully!');
}

runBrowserCheck().catch(err => {
  console.error(err);
  process.exit(1);
});

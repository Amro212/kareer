import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const offers = JSON.parse(readFileSync(new URL('../../src/core/offers.json', import.meta.url), 'utf8'));
const credits = JSON.parse(readFileSync(new URL('../../src/core/credits.json', import.meta.url), 'utf8'));

const publicRoutes = ['/setup/', '/compatibility/', '/pricing/', '/privacy/', '/security/', '/terms/',
  '/tools/ats-resume-checker/', '/compare/simplify-alternative/', '/guides/tailor-resume-and-cover-letter/'];

test('SEO pages expose their core content without scripts', async ({ browser, baseURL, request }) => {
  const context = await browser.newContext({ baseURL, javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    await page.goto('/');
    await expect(page.locator('h1')).toHaveText('Stop retyping your life.');
    await expect(page.locator('.hero .lede')).toContainText('Kareer fills in job applications from one saved profile');
    const faq = page.locator('#faq details').filter({ hasText: 'What does Kareer cost?' });
    await expect(faq.locator('p')).toContainText(offers.monthly.price);
    await faq.locator('summary').focus();
    await page.keyboard.press('Enter');
    await expect(faq.locator('p')).toBeVisible();
    const app = JSON.parse(await page.locator('script[type="application/ld+json"]').textContent())['@graph']
      .find(entity => entity['@type'] === 'SoftwareApplication');
    expect(app.offers).toMatchObject({ price: 0, priceCurrency: 'USD' });
    expect(app.alternateName).toBe('Kareer – Job Application Autofill');
    expect(app.sameAs).toContain('https://github.com/Amro212/kareer');

    await expect(page.getByRole('link', { name: 'See what we tested' })).toHaveAttribute('href', '/compatibility/');
    await page.goto('/compatibility/');
    const matrix = page.getByRole('table');
    for (const platform of ['Workday', 'Greenhouse', 'Lever', 'Ashby', 'SmartRecruiters', 'Generic forms']) {
      await expect(matrix.getByRole('rowheader', { name: platform })).toBeVisible();
    }
    await page.goto('/guides/tailor-resume-and-cover-letter/');
    await expect(page.getByRole('main')).toContainText('Harbor Health');
    await expect(page.getByRole('main')).toContainText('Word (.docx)');
    await page.getByRole('contentinfo').getByRole('link', { name: 'Kareer vs. Simplify' }).click();
    await expect(page).toHaveURL(/\/compare\/simplify-alternative\/$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Kareer vs. Simplify Copilot');
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://kareer.cc/compare/simplify-alternative/');
    const comparison = page.getByRole('table', { name: 'Compare job application autofill' });
    const freeAutofill = comparison.getByRole('row').filter({ hasText: 'Basic autofill' });
    await expect(freeAutofill.getByRole('cell', { name: /^Free\b/ })).toHaveCount(2);
    await expect(comparison).toContainText(offers.pack.price);
    await expect(comparison).toContainText(offers.monthly.price);
    await expect(page.getByRole('main').getByRole('link', { name: 'Install Kareer' })).toHaveAttribute('href', '/setup/');
  } finally {
    await context.close();
  }
  expect((await request.get('/missing-seo-check/')).status()).toBe(404);
});

test('the pricing comparison and AI discovery files use the published offer data', async ({ page, request }) => {
  await page.goto('/pricing/');
  const table = page.getByRole('table', { name: 'Compare Kareer plans' });
  const mirror = await request.get('/pricing.md');
  expect(mirror.ok()).toBe(true);
  const markdown = await mirror.text();
  const local = table.getByRole('row').filter({ hasText: 'Local tools' });
  await expect(local).toContainText('Free');
  for (const offer of [offers.monthly, offers.pack]) {
    const row = table.getByRole('row').filter({ hasText: offer.name });
    await expect(row).toContainText(offer.price);
    await expect(row).toContainText(offer.credits.toLocaleString('en-US'));
    expect(markdown).toContain(offer.price);
    expect(markdown).toContain(offer.credits.toLocaleString('en-US'));
  }
  const trial = table.getByRole('row').filter({ hasText: 'Kareer AI trial' });
  await expect(trial).toContainText(`${credits.trial.credits} credits`);
  await expect(trial).toContainText(`${credits.trial.days} days`);
  expect(markdown).toContain(`${credits.trial.credits} credits`);
  expect(markdown).toContain(`${credits.trial.days} days`);
  await expect(page.getByRole('link', { name: 'Pricing in Markdown' })).toHaveAttribute('href', '/pricing.md');
  const discovery = await request.get('/llms.txt');
  expect(discovery.ok()).toBe(true);
  const links = await discovery.text();
  for (const path of ['/', '/pricing/', '/pricing.md', '/compatibility/', '/setup/', '/privacy/']) {
    expect(links).toContain(`(https://kareer.cc${path})`);
  }
});

test('purchase return and legacy link direct buyers to verification in the extension', async ({ page }) => {
  for (const route of ['/purchase/complete/', '/setup/?purchase=complete']) {
    await page.goto(route);
    await expect(page).toHaveURL(/\/purchase\/complete\/$/);
    await expect(page.getByRole('heading', { name: 'Back from checkout' })).toBeVisible();
    await expect(page.getByText('Kareer → Settings → AI & billing', { exact: true })).toBeVisible();
    await expect(page.getByText(/Kareer verifies your purchase there/)).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
  }
});

test('homepage heading, demo and install links are present', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Stop retyping your life.' })).toBeVisible();
  await expect(page.locator('#storm')).toHaveCount(1);
  await expect(page.locator('#demo')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Watch it fill a form' })).toHaveAttribute('href', '#demo');
  await expect(page.locator('.nav .button')).toHaveAttribute('href', /setup|chromewebstore|addons.mozilla/);
});

test('theme toggle switches the homepage between light and dark', async ({ page }) => {
  await page.goto('/?theme=light');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.getByRole('button', { name: 'Use dark theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: 'Use light theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

test('desktop navigation hides on descent and returns on an opaque row', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/?theme=light');
  const nav = page.locator('.nav');
  await page.evaluate(() => window.scrollTo(0, 480));
  await expect(nav).not.toBeInViewport();
  await page.evaluate(() => window.scrollBy(0, -80));
  await expect(nav).toBeInViewport({ ratio: 1 });
  await expect(nav).toHaveCSS('background-color', 'rgb(220, 220, 203)');
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(nav).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
});

test('desktop demo captions and rewrite controls clear the adjacent text', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#demo');
  const caption = await page.locator('.demo-caption').boundingBox();
  const label = await page.locator('.demo-label').boundingBox();
  expect(label.y).toBeGreaterThan(caption.y + caption.height);

  const job = page.frameLocator('.demo-frame iframe').frameLocator('.stage iframe');
  const answer = job.locator('#reliable');
  await answer.scrollIntoViewIfNeeded();
  await answer.focus();
  const toolbar = job.locator('#kareer-inline-rewrite');
  await toolbar.locator('select').focus();
  const question = await job.locator('label[for="reliable"]').boundingBox();
  const controls = await toolbar.boundingBox();
  expect(controls.y).toBeGreaterThan(question.y + question.height);
  expect(controls.y + controls.height).toBeLessThan((await answer.boundingBox()).y);
});

test('the real extension demo loads on the homepage', async ({ page }) => {
  await page.goto('/');
  await page.locator('#demo').scrollIntoViewIfNeeded();
  await expect(page.locator('.demo-frame iframe')).toHaveCount(1, { timeout: 15000 });
  await expect(page.locator('.demo-label')).toContainText('This is the real Kareer extension.');
});

async function openDemoForResize(page, width, height) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width, height });
  await page.goto('/#demo');
  // Avoid re-rendering the decorative WebGL background for every resize in software.
  await page.addStyleTag({ content: '#storm { display: none }' });
}

test('the tailored document stays in view across laptop, tablet and phone layouts', async ({ page }) => {
  test.setTimeout(60000);
  await openDemoForResize(page, 1102, 720);
  const scene = page.locator('[data-scene="documents"]');
  await scene.click();
  const docs = page.frameLocator('.demo-frame iframe').frameLocator('iframe[title="Kareer applications and documents"]');
  const firstParagraph = docs.locator('#document-editor p').first();
  await expect(firstParagraph).toBeInViewport({ ratio: 0.95, timeout: 25000 });
  await expect(scene).not.toHaveClass(/playing/);

  // Check actual text through both iframes without scrolling it into view in the test.
  for (const [width, height] of [
    [1440, 900], [1280, 720], [1025, 541], [1024, 768], [844, 390], [320, 568], [393, 659],
    [1024, 541], [1024, 640], [1024, 900], [1102, 390], [1102, 720],
  ]) {
    await page.setViewportSize({ width, height });
    await expect(docs.locator('#paper-header')).toBeInViewport({ ratio: 0.95 });
    await expect(firstParagraph).toBeInViewport({ ratio: 0.95 });
  }

  await docs.getByRole('tab', { name: 'Cover letter' }).click();
  await docs.getByRole('button', { name: 'Generate cover letter' }).click();
  await expect(docs.locator('#letter-context')).toBeInViewport({ ratio: 0.95, timeout: 15000 });
  await expect(firstParagraph).toBeInViewport({ ratio: 0.95 });
});

test('pricing credit estimator gives a labeled range and a plan fit', async ({ page }) => {
  await page.goto('/pricing/');
  await expect(page.getByRole('rowheader', { name: 'Local tools' })).toBeVisible();
  const slider = page.getByLabel('Applications with AI help each month');
  await expect(page.locator('.estimate strong')).toHaveText('40–120');
  await expect(page.locator('.estimate-fit')).toContainText('Credit Pack');
  await slider.fill('200');
  await expect(page.locator('.estimate strong')).toHaveText('200–600');
  await expect(page.locator('.estimate-fit')).toContainText('Kareer Monthly covers even the high end');
  await slider.fill('400');
  await expect(page.locator('.estimate strong')).toHaveText('400–1,200');
  await expect(page.locator('.estimate-fit')).toContainText('Kareer Monthly covers even the high end');
  await slider.fill('450');
  await expect(page.locator('.estimate strong')).toHaveText('450–1,350');
  await expect(page.locator('.estimate-fit')).toContainText('At the high end, add a Credit Pack');
});

test('setup, privacy, security and terms are directly accessible static pages', async ({ page }) => {
  await page.goto('/setup/');
  await expect(page.getByRole('heading', { name: 'Install and use Kareer' })).toBeVisible();
  const chromeInstall = page.locator('#browser').getByRole('link', { name: 'Add to Chrome', exact: true });
  const firefoxInstall = page.locator('#browser').getByRole('link', { name: 'Add to Firefox', exact: true });
  await expect(chromeInstall).toBeVisible();
  await expect(chromeInstall).toHaveAttribute('href', 'https://chromewebstore.google.com/detail/kareer/gnbkbdbpajlpclicmapjghpodogkgblf');
  await expect(firefoxInstall).toBeVisible();
  await expect(firefoxInstall).toHaveAttribute('href', 'https://addons.mozilla.org/addon/kareer/');
  const sourceBuild = page.locator('#browser details');
  await sourceBuild.getByText('Build Kareer from source', { exact: true }).click();
  await expect(sourceBuild.getByText('Load unpacked', { exact: true })).toBeVisible();
  await expect(sourceBuild.getByText('Load Temporary Add-on', { exact: true })).toBeVisible();
  await expect(sourceBuild.getByText('dist/firefox/manifest.json', { exact: true })).toBeVisible();
  await expect(page.locator('#browser a[href*=".xpi"]')).toHaveCount(0);
  await page.goto('/privacy/');
  await expect(page.getByRole('heading', { name: 'Kareer Privacy Policy' })).toBeVisible();
  await expect(page.locator('#ai-transmission')).toContainText('OpenRouter');
  await expect(page.locator('#retention')).toBeVisible();
  await expect(page.locator('#billing')).toContainText('Stripe');
  await expect(page.locator('main')).not.toContainText(/Lemon Squeezy|receipt email/);
  const securityLink = page.locator('#security').getByRole('link', { name: 'Kareer security' });
  await expect(securityLink).toHaveAttribute('href', '/security/');
  await securityLink.click();
  await expect(page).toHaveURL(/\/security\/$/);
  await expect(page.getByRole('heading', { name: 'Kareer Security', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Report a vulnerability privately' })).toHaveAttribute('href', 'https://github.com/Amro212/kareer/security/advisories/new');
  await page.getByRole('contentinfo').getByRole('link', { name: 'Terms', exact: true }).click();
  await expect(page).toHaveURL(/\/terms\/$/);
  await expect(page.getByRole('heading', { name: 'Kareer Terms of Service' })).toBeVisible();
  await expect(page.locator('#about')).toContainText('form-filling assistant');
  await expect(page.locator('#refunds')).toContainText('All sales are final');
  await expect(page.locator('#keys').getByRole('link', { name: 'support@kareer.cc' })).toHaveAttribute('href', 'mailto:support@kareer.cc');
  await expect(page.locator('#about')).toContainText('Ontario, Canada');
});

test('pricing lists both plans from the shared offers and explains that purchases start in the extension', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Page' }).getByRole('link', { name: 'Pricing', exact: true }).click();
  await expect(page).toHaveURL(/\/#pricing$/);
  await page.goto('/pricing/');
  await expect(page.getByRole('heading', { name: 'Kareer pricing and AI credits' })).toBeVisible();
  await expect(page.locator('.comparison-actions').getByRole('link', { name: 'Get Kareer' })).toHaveAttribute('href', '/setup/');
  await expect(page.locator('#buy-in-extension')).toContainText('All sales are final');
  await expect(page.locator('#buy-in-extension')).toContainText(`${credits.trial.credits} free credits`);
  await expect(page.locator('#buy-in-extension').getByRole('link', { name: 'support@kareer.cc' })).toHaveAttribute('href', 'mailto:support@kareer.cc');
  await expect(page.locator('main')).not.toContainText(/\bbot\b|auto-apply|OpenRouter/i);
  await page.goto('/terms/');
  await page.locator('.reading-intro').getByRole('link', { name: 'current pricing' }).click();
  await expect(page).toHaveURL(/\/pricing\/$/);
});

test('pages fit a narrow viewport and keep the Paper Storm chrome', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const route of ['/', '/setup/', '/privacy/', '/security/', '/terms/', '/pricing/', '/compatibility/', '/guides/tailor-resume-and-cover-letter/']) {
    await page.goto(route);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `No overflow on ${route}`).toBe(true);
    await expect(page.locator('.nav')).toBeVisible();
    await expect(page.getByRole('button', { name: /Use (dark|light) theme/ })).toBeVisible();
  }
});

test('homepage routes generic install CTAs to setup and links both official stores', async ({ page }) => {
  await page.goto('/');
  const chromeStore = 'https://chromewebstore.google.com/detail/kareer/gnbkbdbpajlpclicmapjghpodogkgblf';
  const firefoxStore = 'https://addons.mozilla.org/addon/kareer/';
  await expect(page.getByRole('contentinfo').getByRole('link', { name: 'Chrome Web Store' })).toHaveAttribute('href', chromeStore);
  await expect(page.getByRole('contentinfo').getByRole('link', { name: 'Firefox Add-ons' })).toHaveAttribute('href', firefoxStore);
  await page.getByText('Which browsers can I use?', { exact: true }).click();
  await expect(page.locator('#faq').getByRole('link', { name: 'Chrome Web Store' })).toHaveAttribute('href', chromeStore);
  await expect(page.locator('#faq').getByRole('link', { name: 'Mozilla Add-ons' })).toHaveAttribute('href', firefoxStore);
  await expect(page.locator('main')).not.toContainText(/Firefox coming soon|pending review/i);
});

test('content and installation links are available without JavaScript', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, javaScriptEnabled: false });
  const page = await context.newPage();
  for (const [route, heading] of [['/', 'Stop retyping your life.'], ['/setup/', 'Install and use Kareer'], ['/privacy/', 'Kareer Privacy Policy'], ['/security/', 'Kareer Security'], ['/terms/', 'Kareer Terms of Service'], ['/pricing/', 'Kareer pricing and AI credits']]) {
    await page.goto(route);
    await expect(page.getByRole('heading', { name: heading })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Privacy', exact: true })).toBeVisible();
    await expect(page.locator('.nav .button')).toHaveAttribute('href', '/setup/');
    if (route === '/') {
      await expect(page.getByRole('contentinfo').getByRole('link', { name: 'Chrome Web Store' })).toHaveAttribute('href', 'https://chromewebstore.google.com/detail/kareer/gnbkbdbpajlpclicmapjghpodogkgblf');
      await expect(page.getByRole('contentinfo').getByRole('link', { name: 'Firefox Add-ons' })).toHaveAttribute('href', 'https://addons.mozilla.org/addon/kareer/');
    }
    if (route === '/setup/') {
      await expect(page.locator('#browser').getByRole('link', { name: 'Add to Chrome' })).toHaveAttribute('href', 'https://chromewebstore.google.com/detail/kareer/gnbkbdbpajlpclicmapjghpodogkgblf');
      await expect(page.locator('#browser').getByRole('link', { name: 'Add to Firefox' })).toHaveAttribute('href', 'https://addons.mozilla.org/addon/kareer/');
    }
    await expect(page.getByRole('contentinfo').getByRole('link', { name: 'Security', exact: true })).toHaveAttribute('href', '/security/');
    await expect(page.getByRole('link', { name: 'Terms', exact: true })).toBeVisible();
  }
  await context.close();
});

test('robots and sitemap point to the canonical indexable pages', async ({ request }) => {
  const origin = 'https://kareer.cc';
  const robots = await request.get('/robots.txt');
  expect(robots.ok()).toBe(true);
  expect(await robots.text()).toContain(`Sitemap: ${origin}/sitemap.xml`);
  const sitemap = await request.get('/sitemap.xml');
  expect(sitemap.ok()).toBe(true);
  const paths = ['/', '/setup/', '/pricing/', '/compatibility/', '/compare/simplify-alternative/', '/guides/tailor-resume-and-cover-letter/', '/tools/ats-resume-checker/', '/privacy/', '/security/', '/terms/'];
  const titles = new Set();
  const descriptions = new Set();
  expect(Array.from((await sitemap.text()).matchAll(/<loc>([^<]+)<\/loc>/g), match => match[1])).toEqual(paths.map(path => origin + path));
  for (const path of paths) {
    const response = await request.get(path);
    expect(response.ok()).toBe(true);
    const html = await response.text();
    expect(html).toContain(`<link rel="canonical" href="${origin}${path}"`);
    expect(html).not.toMatch(/name="robots" content="noindex/);
    expect(html.match(/<h1[ >]/g)).toHaveLength(1);
    if (path !== '/') expect(html.match(/data-rendered="true"/g)).toHaveLength(1);
    titles.add(html.match(/<title>([^<]+)<\/title>/)?.[1]);
    descriptions.add(html.match(/name="description"\s+content="([^"]+)"/)?.[1]);
  }
  expect(titles).toHaveProperty('size', paths.length);
  expect(descriptions).toHaveProperty('size', paths.length);
  expect(titles.has(undefined)).toBe(false);
  expect(descriptions.has(undefined)).toBe(false);
});

test('FAQ disclosures open from the homepage', async ({ page }) => {
  await page.goto('/');
  await page.getByText('What does Kareer cost?', { exact: true }).click();
  await expect(page.locator('#faq')).toContainText(`${offers.monthly.price} a month`);
});

test('footer links and FAQ store links work without scripts on every public page', async ({ browser, baseURL }) => {
  const page = await browser.newPage({ baseURL, javaScriptEnabled: false });
  const stores = [
    'https://chromewebstore.google.com/detail/kareer/gnbkbdbpajlpclicmapjghpodogkgblf',
    'https://addons.mozilla.org/addon/kareer/',
  ];

  const github = 'https://github.com/Amro212/kareer';
  const expected = [...stores, ...publicRoutes, github, github + '/issues', '/llms.txt'].sort();
  try {
    for (const route of ['/', ...publicRoutes, '/purchase/complete/', '/404.html']) {
      await page.goto(route);
      const links = page.getByRole('contentinfo').getByRole('link');
      expect(await links.evaluateAll(nodes => nodes.map(a => a.getAttribute('href')).sort()), route).toEqual(expected);
      if (route === '/') {
        await page.getByText('Which browsers can I use?', { exact: true }).click();
        expect(await page.locator('#faq [data-store]').evaluateAll(nodes => nodes.map(a => a.href))).toEqual(stores);
      }
    }
  } finally {
    await page.close();
  }
});

test('mobile demo controls and submit confirmation stay visible without overlapping', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 393, height: 659 });
  await page.goto('/');
  await page.evaluate(() => document.fonts.ready);
  const frame = page.locator('.demo-frame');
  const press = page.locator('#press');
  const stamp = page.locator('#stamp');
  for (const width of [393, 320, 430]) {
    await page.setViewportSize({ width, height: 659 });
    await expect(page.locator('.demo-frame iframe')).toHaveCount(1);
    await frame.evaluate(el => {
      // Keep the nudge and the return in one turn so the frame lands fully in view.
      window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY);
      window.scrollBy(0, 100);
      window.scrollBy(0, -100);
    });
    await expect(page.locator('.nav')).not.toBeInViewport();
    await expect(frame).toBeInViewport({ ratio: 0.99 });
    expect(await page.locator('.demo-scenes').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await press.evaluate(el => el.scrollIntoView({ block: 'end' }));
    await press.click();
    await expect(stamp).toHaveCSS('opacity', '1');
    await expect(stamp).toBeInViewport({ ratio: 0.99 });
    const button = await press.boundingBox();
    const label = await stamp.boundingBox();
    expect(label.y).toBeGreaterThan(button.y + button.height);
    expect(Math.abs(label.x + label.width / 2 - width / 2)).toBeLessThan(2);
  }
});

test('the live mobile demo keeps the form and review actions in view through rotation', async ({ page }) => {
  await openDemoForResize(page, 320, 568);
  const demo = page.locator('[data-demo]');
  const browser = page.frameLocator('.demo-frame iframe');
  const job = browser.frameLocator('.stage iframe');
  await demo.locator('[data-scene="fill"]').click();
  await expect(job.locator('.kr-wf-badge')).toHaveText('READY FOR REVIEW', { timeout: 20000 });
  await expect(demo.locator('.playing')).toHaveCount(0);

  for (const [width, height] of [[320, 568], [393, 659], [375, 548], [844, 390], [430, 932]]) {
    await page.setViewportSize({ width, height });
    await expect(demo.locator('.demo-scenes')).toBeInViewport({ ratio: 0.99 });
    await expect(demo.locator('.demo-label')).toBeInViewport({ ratio: 0.99 });
    await expect(job.locator('#first_name')).toBeInViewport({ ratio: 0.99 });
    await expect(job.locator('.kr-wf-badge')).toBeInViewport({ ratio: 0.99 });
    await expect(job.locator('#kr-autofill-btn')).toBeInViewport({ ratio: 0.99 });
    const form = await job.locator('.application').boundingBox();
    const panel = await job.locator('.kr-panel').boundingBox();
    if (width > height) expect(panel.x).toBeGreaterThanOrEqual(form.x + form.width - 1);
    else expect(panel.y).toBeGreaterThanOrEqual(form.y + form.height - 1);
  }
});

for (const theme of ['dark', 'light']) {
  test(`public pages meet text contrast requirements in ${theme} mode`, async ({ page }) => {
    test.setTimeout(90000);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    for (const route of ['/', ...publicRoutes, '/purchase/complete/', '/404.html']) {
      await page.goto(`${route}?theme=${theme}`);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await page.evaluate(() => {
        for (const details of document.querySelectorAll('details')) details.open = true;
      });

      if (route === '/') {
        // The sheet must have an opaque surface. A background image causes axe
        // to skip the heading and labels and used to obscure this regression.
        const sheet = page.locator('.sheet-in').first();
        const folder = page.locator('.folder');
        await expect(sheet).toHaveCSS('background-image', 'none');
        await expect(sheet).toHaveCSS('background-color', await folder.evaluate(el => getComputedStyle(el).backgroundColor));
        await expect(page.locator('.copies')).toHaveClass(/filled/);
      }

      await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
      const failures = await page.evaluate(async () => {
        const { violations } = await window.axe.run({ runOnly: ['color-contrast'] });
        return violations.flatMap(rule => rule.nodes.map(node => [node.target, node.failureSummary]));
      });
      expect.soft(failures, route).toEqual([]);
    }
  });
}

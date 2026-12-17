import { test, expect } from '@playwright/test';
import { buildSync } from 'esbuild';

// Run the content entry point in a test world so instrumented DOM APIs see
// extension work. Browser messages never leave this synthetic page.
async function instrument(page, body, entry, host = 'feed.invalid') {
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body }));
  await page.goto('https://' + host + '/apply');
  await page.evaluate(() => {
    const query = Document.prototype.querySelectorAll;
    const style = window.getComputedStyle;
    const interval = window.setInterval;
    window.resetStats = () => window.stats = { walks: 0, styles: 0, scans: 0, classifications: 0, announcements: 0, callbacks: 0, slow: 0 };
    window.resetStats();
    Document.prototype.querySelectorAll = function(selector) {
      if (selector === '*') stats.walks++;
      if (selector.startsWith('input,textarea,select,[contenteditable') && selector.endsWith('spl-dropzone')) stats.scans++;
      if (selector === 'h1,h2,h3,h4,h5,h6,legend,[role="heading"]') stats.classifications++;
      return query.call(this, selector);
    };
    window.getComputedStyle = (...args) => { stats.styles++; return style(...args); };
    window.MutationObserver = class extends MutationObserver {
      constructor(callback) {
        super((...args) => {
          stats.callbacks++;
          const start = performance.now();
          callback(...args);
          if (performance.now() - start > 50) stats.slow++;
        });
      }
    };
    window.setInterval = (fn, ms, ...args) => {
      if (ms === 30000) window.heartbeat = fn;
      return interval(fn, ms, ...args);
    };
    window.browser = { runtime: {
      onMessage: { addListener() {}, removeListener() {} },
      sendMessage(message, reply) {
        if (message.type === 'kr:frame-announce') stats.announcements++;
        reply?.({ data: {} });
      },
    } };
  });
  const bundle = buildSync({ stdin: { resolveDir: process.cwd(), contents: entry }, bundle: true, write: false });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
}

test('player, infinite feed, recycled cards and chat stay passive through heartbeats', async ({ page }) => {
  const card = '<article><h3>Video</h3><a href="#">Creator</a><button>Like</button><button>Share</button>' + '<span></span>'.repeat(35) + '</article>';
  await instrument(page, '<title>Watch</title><main><div id="player"><button>Play</button></div><div id="feed">' +
    card.repeat(500) + '</div></main>', "import './src/targets/extension/content/index.js'");
  await expect.poll(() => page.evaluate(() => stats.announcements)).toBe(1);
  expect(await page.evaluate(() => stats.walks)).toBeLessThanOrEqual(1);
  await page.evaluate(async html => {
    resetStats();
    const player = document.querySelector('#player');
    const feed = document.querySelector('#feed');
    for (let i = 0; i < 150; i++) {
      player.className = 'playing-' + i;
      player.style.transform = 'translateX(' + i + 'px)';
      player.firstChild.setAttribute('aria-label', 'Play ' + i);
      if (i < 25) feed.insertAdjacentHTML('beforeend', html);
      else {
        feed.firstChild.querySelector('h3').textContent = 'Episode ' + i;
        feed.append(feed.firstChild);
        feed.lastChild.lastChild.textContent = 'message ' + i;
      }
      await Promise.resolve();
    }
    window.heartbeat();
  }, card);
  await page.waitForTimeout(1300);
  const metrics = await page.evaluate(() => stats);
  expect(metrics.callbacks).toBeGreaterThanOrEqual(150);
  expect(metrics).toMatchObject({ walks: 0, styles: 0, scans: 0, classifications: 0, slow: 0, announcements: 1 });
  await page.evaluate(() => {
    document.querySelector('h3').textContent = 'Job application';
    window.churn = setInterval(() => { document.querySelector('#player').classList.toggle('playing'); }, 16);
  });
  await expect(page.locator('#kareer-root')).toHaveCount(1);
  await page.evaluate(() => clearInterval(window.churn));
});

test('a large form and replaced frame documents retain independent counts', async ({ page }) => {
  await instrument(page, '<main><div id="frames">' + '<iframe srcdoc="<h3>Videos</h3>"></iframe>'.repeat(8) +
    '</div><form>' + Array.from({ length: 100 }, (_, i) => '<input aria-label="Field ' + i + '">').join('') +
    '</form></main>', "import './src/targets/extension/content/index.js'");
  await expect.poll(() => page.evaluate(() => stats.announcements)).toBe(1);
  expect(await page.evaluate(() => stats.walks)).toBeLessThanOrEqual(9);
  await page.evaluate(() => {
    resetStats();
    document.querySelector('iframe').srcdoc = '<h3>Job application</h3><input type=email>';
  });
  await expect(page.locator('#kareer-root')).toHaveCount(1);
  await page.evaluate(() => document.querySelector('#frames').replaceChildren());
  await expect(page.locator('#kareer-root')).toHaveCount(0);
  await page.evaluate(() => {
    resetStats();
    document.querySelector('form').append(document.createElement('input'));
  });
  await expect.poll(() => page.evaluate(() => stats.announcements)).toBe(1);
  expect(await page.evaluate(() => stats.walks)).toBe(0);
});

test('single-field workflow stays responsive during native step review', async ({ page }) => {
  await instrument(page, '<main><h2>My Information</h2><div class="form-group"><label for="city">City</label><input id="city" required></div>' +
    '<button data-automation-id="bottom-navigation-next-button">Next</button></main><aside>' + '<span></span>'.repeat(1000) + '</aside>', `
    import { createApplicationEngine } from './src/core/application.js';
    import { saveSettings } from './src/core/storage.js';
    saveSettings({ autoContinue: false });
    window.engine = createApplicationEngine({
      answer: async fields => ({ answers: fields.map(f => ({fieldId:f.fieldId, value:'Applicant'})) }),
      onChange: ({ results }) => { window.cityResult = results.get('city'); },
    });
  `, 'synthetic.myworkdayjobs.com');
  const result = await page.evaluate(async () => {
    await engine.initialize();
    resetStats();
    await engine.start();
    return { review: engine.stepReview, ...stats };
  });
  expect(result.review).toBe(true);
  expect(result.walks).toBeLessThanOrEqual(48);
  await page.evaluate(async () => {
    resetStats();
    for (let i = 0; i < 60; i++) {
      document.querySelector('aside').className = 'playing-' + i;
      await Promise.resolve();
    }
  });
  await page.waitForTimeout(1700);
  expect(await page.evaluate(() => stats)).toMatchObject({ walks: 0, scans: 0, classifications: 0 });
  expect(await page.evaluate(() => cityResult?.status)).toBe('verified');
  await page.locator('.form-group').evaluate(el => {
    el.insertAdjacentHTML('beforeend', '<span data-error>Enter a valid city.</span>');
  });
  await expect.poll(() => page.evaluate(() => cityResult)).toMatchObject({ status: 'failed', error: 'Enter a valid city.' });
  await page.evaluate(() => engine.destroy());
});

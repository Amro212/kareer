import { test, expect, EMBED_HOST } from './support/fixtures.js';

function frameAgentResponds(kr, url) {
  return kr.worker.evaluate(async url => {
    const tab = (await chrome.tabs.query({})).find(tab => tab.url === url);
    const frames = await chrome.webNavigation.getAllFrames({ tabId: tab.id });
    const frameId = frames.find(frame => frame.url.endsWith('/disabled-frame'))?.frameId;
    if (!frameId) return false;
    try {
      const reply = await chrome.tabs.sendMessage(tab.id, { type: 'kr:frame-command', command: { action: 'ping' } }, { frameId });
      return reply?.ok === true;
    } catch { return false; }
  }, url);
}

test('popup disables only the selected page across tabs, reloads and SPA navigation', async ({ kr }) => {
  const target = kr.fixtureUrl('disable-page?step=1');
  const otherPage = kr.fixtureUrl('disable-page?step=2');
  await kr.context.route(url => url.pathname === '/disable-page', route => route.fulfill({
    contentType: 'text/html',
    body: `<h1>Job Application</h1><label>Why this role?<textarea></textarea></label><iframe src="http://${EMBED_HOST}/disabled-frame"></iframe>`,
  }));
  await kr.context.route(url => url.pathname === '/disabled-frame', route => route.fulfill({
    contentType: 'text/html', body: '<h1>Job Application</h1><label>Email<input type="email"></label>',
  }));
  const first = await kr.context.newPage();
  const second = await kr.context.newPage();
  await first.goto(target);
  await second.goto(target);
  await expect(first.locator('#kr-main-panel')).toBeVisible();
  await expect(second.locator('#kr-main-panel')).toBeVisible();
  await expect.poll(() => frameAgentResponds(kr, target)).toBe(true);
  await second.locator('textarea').focus();
  await expect(second.locator('#kareer-inline-rewrite')).toBeVisible();

  await second.bringToFront();
  const popup = await kr.context.newPage();
  await popup.goto(kr.popupUrl());
  const disableButton = popup.getByRole('button', { name: 'Disable Kareer on this page' });
  await expect(disableButton).toBeEnabled({ timeout: 5000 });
  await disableButton.click();
  await expect(popup.getByRole('button', { name: 'Enable Kareer on this page' })).toBeEnabled();
  await expect(popup.locator('#toggle-panel')).toBeDisabled();
  await expect(first.locator('#kareer-root')).toHaveCount(0);
  await expect(second.locator('#kareer-root')).toHaveCount(0);
  await expect(second.locator('#kareer-inline-rewrite')).toHaveCount(0);
  await expect.poll(() => frameAgentResponds(kr, target)).toBe(false);

  await second.reload();
  const panelReply = await kr.worker.evaluate(async url => {
    const tab = (await chrome.tabs.query({})).find(tab => tab.url === url);
    return chrome.tabs.sendMessage(tab.id, { type: 'kr:toggle-panel' }, { frameId: 0 });
  }, second.url());
  expect(panelReply.disabled).toBe(true);
  await expect(second.locator('#kareer-root')).toHaveCount(0);

  await second.evaluate(url => history.pushState({}, '', url), otherPage);
  await expect(second.locator('#kr-main-panel')).toBeVisible();
  await expect.poll(() => frameAgentResponds(kr, otherPage)).toBe(true);
  await second.evaluate(url => history.pushState({}, '', url), target);
  await expect(second.locator('#kareer-root')).toHaveCount(0);

  await popup.reload();
  await popup.getByRole('button', { name: 'Enable Kareer on this page' }).click();
  await expect(popup.getByRole('button', { name: 'Disable Kareer on this page' })).toBeEnabled();
  await expect(first.locator('#kr-main-panel')).toBeVisible();
  await expect(second.locator('#kr-main-panel')).toBeVisible();
  await expect.poll(() => frameAgentResponds(kr, target)).toBe(true);
  expect(kr.openrouter.requests).toHaveLength(0);
});

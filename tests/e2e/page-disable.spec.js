import { test, expect, EMBED_HOST } from './support/fixtures.js';

function frameCommand(kr, url, command) {
  return kr.worker.evaluate(async ({ url, command }) => {
    const tab = (await chrome.tabs.query({})).find(tab => tab.url === url);
    const frames = await chrome.webNavigation.getAllFrames({ tabId: tab.id });
    const frameId = frames.find(frame => frame.url.endsWith('/disabled-frame'))?.frameId;
    if (!frameId) return null;
    try {
      return await chrome.tabs.sendMessage(tab.id, { type: 'kr:frame-command', command }, { frameId });
    } catch { return null; }
  }, { url, command });
}

async function frameAgentResponds(kr, url) {
  return (await frameCommand(kr, url, { action: 'ping' }))?.ok === true;
}

test('popup disables only the selected page across tabs, reloads and SPA navigation', async ({ kr }) => {
  const target = kr.fixtureUrl('disable-page?step=1');
  const otherPage = kr.fixtureUrl('disable-page?step=2');
  await kr.context.route(url => url.pathname === '/disable-page', route => route.fulfill({
    contentType: 'text/html',
    body: `<h1>Job Application</h1><label>Why this role?<textarea></textarea></label><iframe src="http://${EMBED_HOST}/disabled-frame"></iframe>`,
  }));
  await kr.context.route(url => url.pathname === '/disabled-frame', route => route.fulfill({
    contentType: 'text/html', body: `
      <h1>Job Application</h1>
      <label>Preferred office<input id="office" role="combobox" aria-controls="offices" aria-expanded="false"></label>
      <div role="listbox" id="offices" aria-busy="true"></div>
      <script>
        const office = document.querySelector('#office');
        const menu = document.querySelector('#offices');
        office.addEventListener('click', () => office.setAttribute('aria-expanded', 'true'));
        window.releaseOptions = () => {
          menu.setAttribute('aria-busy', 'false');
          menu.innerHTML = '<div role="option">Toronto</div>';
          menu.firstElementChild.addEventListener('click', () => { office.value = 'Toronto'; });
        };
      </script>`,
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
  const { fields } = await frameCommand(kr, target, { action: 'inspect' });
  const office = first.frameLocator('iframe').locator('#office');
  const pendingFill = frameCommand(kr, target, { action: 'fill', answers: [{ fieldId: fields[0].fieldId, value: 'Toronto' }] });
  await expect(office).toHaveAttribute('aria-expanded', 'true');
  await disableButton.click();
  await expect(popup.getByRole('button', { name: 'Enable Kareer on this page' })).toBeEnabled();
  await expect(popup.locator('#toggle-panel')).toBeDisabled();
  await expect(first.locator('#kareer-root')).toHaveCount(0);
  await expect(second.locator('#kareer-root')).toHaveCount(0);
  await expect(second.locator('#kareer-inline-rewrite')).toHaveCount(0);
  await expect.poll(() => frameAgentResponds(kr, target)).toBe(false);
  await first.frame({ url: /disabled-frame/ }).evaluate(() => window.releaseOptions());
  expect((await pendingFill)?.error).toBe('Frame fill cancelled.');
  await expect(office).toHaveValue('');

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

import { setPlatform, platform } from '../../../core/platform.js';
import { bootstrap, refreshPageDetection, stopPageDetection } from '../../../core/main.js';
import { toggleUIVisibility, refreshRemoteFieldCount } from '../../../core/ui.js';
import { createExtensionHost } from './host.js';
import { startAgent } from './agent.js';
import { api } from '../shared/browser.js';
import { MSG } from '../shared/protocol.js';
import { DISABLED_PAGES_KEY, isPageDisabled } from '../shared/page-preferences.js';

const host = createExtensionHost();
setPlatform(host);

const isTopFrame = window.self === window.top;
const disabled = () => isPageDisabled(platform.storage.get(DISABLED_PAGES_KEY), isTopFrame ? window.location.href : host.topPageUrl());
let agent = null;

function reconcileActivation() {
  if (disabled()) {
    if (isTopFrame) stopPageDetection();
    agent?.stop();
    agent = null;
  } else if (!agent) {
    if (isTopFrame) bootstrap({ isPageDisabled: disabled });
    agent = startAgent({ isTopFrame, disabled });
  }
}

// Popup commands can arrive while the storage snapshot is still hydrating.
// Register immediately and keep the reply channel open until the UI is ready.
if (isTopFrame) {
  api.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (![MSG.TOGGLE_PANEL, MSG.FRAMES_CHANGED].includes(message?.type)) return;
    void platform.storage.ready().then(() => {
      if (disabled()) { sendResponse({ ok: false, disabled: true }); return; }
      if (message.type === MSG.TOGGLE_PANEL) toggleUIVisibility();
      else { refreshRemoteFieldCount(); refreshPageDetection(); }
      sendResponse({ ok: true });
    }).catch(error => sendResponse({ error: error.message }));
    return true;
  });
}

async function start() {
  // Core reads storage synchronously, so the cache must be filled before the
  // panel or the agent touches it.
  await platform.storage.ready();

  platform.storage.onExternalChange(keys => {
    if (Object.hasOwn(keys, DISABLED_PAGES_KEY)) reconcileActivation();
  });
  platform.navigation.onChange(marker => {
    if (marker.frameId === 0) reconcileActivation();
  });
  reconcileActivation();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', start, { once: true });
} else {
  start();
}

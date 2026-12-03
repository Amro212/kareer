import { api, isFirefox } from '../shared/browser.js';
import { MSG, BROADCAST_KEYS } from '../shared/protocol.js';
import { buildSnapshot, applySet, applyDelete, applyProfilePatch, updateStoredRecord, writeSecret, clearSecret, hasApiKey, readAiStatus } from './storage.js';
import { managedOperation, queueAiRefund } from './managed.js';
import { proxyAiRequest } from './ai.js';
import { bindTabSession, getTabSession, watchTabLifecycle } from './tabs.js';
import { registerFrame, listFrames, dropFrame, dropTab } from './frames.js';
import { recordNavigation, readNavigation, clearNavigation } from './navigation.js';
import { putDocument, getDocument, documentMeta, deleteDocument } from './documents.js';
import { handleMaterials } from './materials.js';
import { encodeDocument, decodeDocument } from '../shared/binary.js';
import { DISABLED_PAGES_KEY, pageKey } from '../shared/page-preferences.js';

// Chrome otherwise exposes storage.local, including credentials, to content scripts.
const storageAccess = api.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' }) || Promise.resolve();

/**
 * MV3 workers are terminated when idle, so this file holds no durable state.
 * Everything lives in chrome.storage; every handler reads what it needs.
 */

const handlers = {
  [MSG.SNAPSHOT]: async (_payload, sender) => ({ ...await buildSnapshot(), topPageUrl: sender?.tab?.url || '' }),

  [MSG.PAGE_DISABLED_SET]: async ({ tabId, url, disabled }) => {
    if (typeof tabId !== 'number' || typeof disabled !== 'boolean') throw new Error('Choose a web page first.');
    const page = pageKey(url);
    const tab = await api.tabs.get(tabId);
    if (!page || page !== pageKey(tab?.url)) throw new Error('The tab changed. Reopen Kareer to use the current page.');
    const pages = await updateStoredRecord(DISABLED_PAGES_KEY, stored => {
      const next = (Array.isArray(stored) ? stored : []).filter(item => item !== page);
      if (disabled) next.push(page);
      return next;
    });
    broadcastKeys({ [DISABLED_PAGES_KEY]: pages });
    return { disabled };
  },

  [MSG.STORAGE_SET]: async ({ key, value }, sender) => {
    await applySet(key, value);
    broadcastKeys({ [key]: value }, sender);
    return { ok: true };
  },

  [MSG.PROFILE_PATCH]: async ({ values, expected }, sender) => {
    const profile = await applyProfilePatch(values, expected);
    broadcastKeys({ 'kr:profile': profile }, sender);
    return { profile };
  },

  [MSG.STORAGE_DELETE]: async ({ key }, sender) => {
    await applyDelete(key);
    broadcastKeys({ [key]: null }, sender);
    return { ok: true };
  },

  [MSG.SECRET_WRITE]: async ({ apiKey }) => {
    await writeSecret(apiKey);
    const present = await hasApiKey();
    broadcastSecret(present);
    return { ok: true, hasApiKey: present };
  },

  [MSG.SECRET_CLEAR]: async () => {
    await clearSecret();
    broadcastSecret(false);
    return { ok: true, hasApiKey: false };
  },

  [MSG.AI_REQUEST]: ({ options }) => proxyAiRequest(options),
  [MSG.AI_REFUND]: ({ receipt }) => queueAiRefund(receipt),
  [MSG.AI_STATUS]: async () => {
    if ((await readAiStatus()).mode === 'managed') {
      // A purchase paid while Settings was closed activates on the next status check.
      const purchase = await managedOperation('claim').catch(() => {});
      if (purchase?.status !== 'complete') await managedOperation('status').catch(() => {});
    }
    return readAiStatus();
  },
  [MSG.BILLING]: ({ operation, input }) => managedOperation(operation, input),

  [MSG.TAB_BIND]: async ({ sessionId }, sender) => {
    await bindTabSession(sender?.tab?.id, sessionId);
    return { ok: true };
  },

  [MSG.TAB_BOUND_ID]: async (_payload, sender) => ({
    sessionId: await getTabSession(sender?.tab?.id),
  }),

  [MSG.OPEN_OPTIONS]: async ({ page }) => {
    await api.tabs.create({ url: api.runtime.getURL(`options/index.html#${page === 'profile' ? 'profile' : 'connection'}`) });
    return { ok: true };
  },

  [MSG.FRAME_ANNOUNCE]: async (payload, sender) => {
    const changed = await registerFrame(sender, payload);
    // The panel lives in the top frame and cannot see subframes, so tell it when
    // an embedded frame appears or its field count moves.
    if (changed && !payload.isTop && typeof sender?.tab?.id === 'number') {
      api.tabs.sendMessage(
        sender.tab.id,
        { type: MSG.FRAMES_CHANGED },
        { frameId: 0 },
        () => void api.runtime.lastError,
      );
    }
    return { ok: true };
  },

  // tabId is explicit for callers without a tab of their own (popup, options).
  [MSG.FRAME_LIST]: async (payload, sender) => ({
    frames: await listFrames(payload?.tabId ?? sender?.tab?.id),
  }),

  [MSG.FRAME_COMMAND]: async (payload, sender) => forwardToFrame(payload?.tabId ?? sender?.tab?.id, payload),

  [MSG.NAV_STATE]: async (payload, sender) => readNavigation(payload?.tabId ?? sender?.tab?.id),

  [MSG.DOC_META]: async () => ({ meta: await documentMeta() }),
  [MSG.DOC_GET]: async ({ ref, format } = {}) => ref ? handleMaterials('document', { ref, format }) : encodeDocument(await getDocument()),
  [MSG.DOC_PUT]: (payload) => { const { name, type, mimeType, buffer } = decodeDocument(payload); return putDocument({ name, type: mimeType || type, buffer }); },
  [MSG.DOC_DELETE]: () => deleteDocument(),
  [MSG.MATERIALS]: ({ operation, input }, sender) => handleMaterials(operation, input, sender),
};

function deliver(payload, excludeTabId) {
  api.tabs.query({}, (tabs) => {
    for (const tab of tabs) {
      if (typeof tab.id === 'number' && tab.id !== excludeTabId) {
        api.tabs.sendMessage(tab.id, payload, () => void api.runtime.lastError);
      }
    }
  });
  // Extension pages (options, popup) listen on the runtime channel.
  api.runtime.sendMessage(payload, () => void api.runtime.lastError);
}

/** Shared state only. The originating tab already updated its own cache. */
function broadcastKeys(changed, sender) {
  const keys = {};
  for (const [key, value] of Object.entries(changed)) {
    if (BROADCAST_KEYS.includes(key)) keys[key] = value;
  }
  if (!Object.keys(keys).length) return;
  deliver({ type: MSG.STORAGE_CHANGED, keys, secretChanged: false }, sender?.tab?.id);
}

function broadcastSecret(present) {
  deliver({ type: MSG.STORAGE_CHANGED, keys: {}, secretChanged: true, hasApiKey: present });
}

/** Sends a command to one subframe agent and returns its reply. */
function forwardToFrame(tabId, { frameId, command }) {
  if (typeof tabId !== 'number' || typeof frameId !== 'number') {
    return Promise.resolve({ error: 'Unknown frame target' });
  }
  return new Promise((resolve) => {
    api.tabs.sendMessage(tabId, { type: MSG.FRAME_COMMAND, command }, { frameId }, (response) => {
      const err = api.runtime.lastError;
      resolve(err ? { error: err.message } : response);
    });
  });
}

api.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const handler = handlers[message?.type];
  if (!handler) return false;
  const privileged = [MSG.SECRET_WRITE, MSG.SECRET_CLEAR, MSG.BILLING, MSG.PAGE_DISABLED_SET];
  if (privileged.includes(message.type) && !sender?.url?.startsWith(api.runtime.getURL(''))) {
    sendResponse({ error: message.type === MSG.PAGE_DISABLED_SET ? 'Open the Kareer popup to change page access.' : 'Open Kareer Settings to manage credentials and purchases.' });
    return false;
  }

  storageAccess.then(() => handler(message, sender))
    .then(sendResponse)
    .catch((err) => sendResponse({ error: err?.message || String(err) }));

  return true; // async response
});

api.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !['kr:ai-status', 'kr:secrets', 'kr:settings'].some(k => changes[k])) return;
  void readAiStatus().then(aiStatus => deliver({ type: MSG.STORAGE_CHANGED, keys: {}, aiStatus }));
});

// Toolbar click toggles the in-page panel, replacing GM_registerMenuCommand.
const action = api.action || api.browserAction;
action?.onClicked.addListener((tab) => {
  if (typeof tab?.id !== 'number') return;
  api.tabs.sendMessage(tab.id, { type: MSG.TOGGLE_PANEL }, { frameId: 0 }, () => void api.runtime.lastError);
});

api.commands?.onCommand.addListener((command) => {
  if (command !== 'toggle-panel') return;
  api.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const tabId = tabs?.[0]?.id;
    if (typeof tabId === 'number') {
      api.tabs.sendMessage(tabId, { type: MSG.TOGGLE_PANEL }, { frameId: 0 }, () => void api.runtime.lastError);
    }
  });
});

watchTabLifecycle();
api.tabs.onRemoved.addListener((tabId) => {
  dropTab(tabId).catch(() => {});
  clearNavigation(tabId).catch(() => {});
});

/**
 * Real navigation evidence for the application engine. `onCommitted` covers full
 * document loads; the history and fragment events cover the single-page step
 * changes that multi-step ATS flows use, where no document reload happens.
 */
async function announceNavigation(kind, { tabId, frameId, url }) {
  if (kind === 'committed') await dropFrame(tabId, frameId).catch(() => {});
  const record = await recordNavigation(tabId, { url, frameId, kind }).catch(() => null);
  if (!record) return;
  api.tabs.sendMessage(
    tabId,
    { type: MSG.NAV_COMMITTED, navigation: record },
    frameId === 0 ? {} : { frameId: 0 },
    () => void api.runtime.lastError,
  );
}

api.webNavigation?.onCommitted.addListener((details) => void announceNavigation('committed', details));
api.webNavigation?.onHistoryStateUpdated.addListener((details) => void announceNavigation('history', details));
api.webNavigation?.onReferenceFragmentUpdated.addListener((details) => void announceNavigation('fragment', details));

/**
 * Firefox MV3 treats host_permissions as opt-in. A first-run page asks for them
 * so the content script and OpenRouter proxy are not silently inert.
 */
api.runtime.onInstalled.addListener((details) => {
  if (details.reason !== 'install' && details.reason !== 'update') return;
  const origins = ['<all_urls>'];
  const openFirstRun = () => {
    api.tabs.create({ url: api.runtime.getURL('first-run/index.html') }, () => void api.runtime.lastError);
  };
  if (isFirefox && api.permissions?.contains) {
    Promise.resolve(api.permissions.contains({ origins }))
      .then((granted) => { if (!granted) openFirstRun(); })
      .catch(openFirstRun);
    return;
  }
  if (isFirefox) openFirstRun();
});

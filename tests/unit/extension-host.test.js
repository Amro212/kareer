import test from 'node:test';
import assert from 'node:assert/strict';
import { DISABLED_PAGES_KEY } from '../../src/targets/extension/shared/page-preferences.js';
import { MSG } from '../../src/targets/extension/shared/protocol.js';

test('a stale startup snapshot cannot overwrite page access changes', async () => {
  let onMessage;
  const replies = new Map();
  globalThis.chrome = { runtime: {
    onMessage: { addListener: listener => { onMessage = listener; } },
    sendMessage: (message, reply) => replies.set(message.type, reply),
  } };
  const { createExtensionHost } = await import('../../src/targets/extension/content/host.js');
  const host = createExtensionHost();
  const ready = host.storageReady();
  const url = 'https://example.org/jobs/42';

  replies.get(MSG.SNAPSHOT)({ data: { [DISABLED_PAGES_KEY]: [] }, topPageUrl: url });
  onMessage({ type: MSG.STORAGE_CHANGED, keys: { [DISABLED_PAGES_KEY]: [url] } });
  replies.get(MSG.NAV_STATE)({ id: 0 });
  await ready;

  assert.deepEqual(host.storageGet(DISABLED_PAGES_KEY), [url]);
});

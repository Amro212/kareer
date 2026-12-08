import { api } from '../shared/browser.js';
import { MSG } from '../shared/protocol.js';
import { decodeMaterial } from '../shared/binary.js';
import { scanFormFields } from '../../../core/fields/scanner.js';
import { createFieldAgent } from '../../../core/agent.js';
import { detectJobPage } from '../../../core/jobs.js';
import { observeJobPage } from '../../../core/jobObserver.js';

/**
 * Every frame runs an agent. It announces whether this frame holds form controls,
 * so the panel can tell "no fields on this page" apart from "the fields live in a
 * cross-origin iframe", and it executes scan/fill commands the panel routes here.
 */
const ANNOUNCE_DEBOUNCE_MS = 800;

export function startAgent({ isTopFrame, disabled }) {
  const fieldAgent = createFieldAgent();
  let timer = null;
  let lastCount = -1;
  let lastEvidence = '';

  function countFields() {
    try {
      return scanFormFields(document).length;
    } catch {
      return 0;
    }
  }

  function announce({ force = false } = {}) {
    if (disabled()) return;
    const fieldCount = countFields();
    const applicationEvidence = detectJobPage(document);
    const signature = JSON.stringify(applicationEvidence);
    // Re-announce on an unchanged count only when the registry may have expired.
    if (!force && fieldCount === lastCount && fieldCount === 0 && signature === lastEvidence) return;
    lastCount = fieldCount;
    lastEvidence = signature;
    api.runtime.sendMessage(
      { type: MSG.FRAME_ANNOUNCE, url: window.location.href, fieldCount, isTop: isTopFrame, applicationEvidence },
      () => void api.runtime.lastError,
    );
  }

  function scheduleAnnounce() {
    clearTimeout(timer);
    timer = setTimeout(() => announce(), ANNOUNCE_DEBOUNCE_MS);
  }

  const onCommand = (message, _sender, sendResponse) => {
    if (message?.type !== MSG.FRAME_COMMAND) return;
    if (disabled()) { sendResponse({ error: 'Kareer is disabled on this page.' }); return; }
    // Re-announce alongside work so a long-lived frame never goes stale.
    announce({ force: true });
    const command = message.command?.materials ? { ...message.command, materials: Object.fromEntries(Object.entries(message.command.materials).map(([kind, record]) => [kind, decodeMaterial(record)])) } : message.command;
    Promise.resolve(fieldAgent.handle(command))
      .then(sendResponse)
      .catch((err) => sendResponse({ error: err?.message || String(err) }));
    return true;
  };
  api.runtime.onMessage.addListener(onCommand);

  announce({ force: true });

  const observer = observeJobPage(document, scheduleAnnounce);

  // The registry expires entries after a minute of silence.
  const heartbeat = setInterval(() => announce({ force: true }), 30000);

  return {
    announce,
    stop: () => {
      clearTimeout(timer);
      clearInterval(heartbeat);
      observer.disconnect();
      api.runtime.onMessage.removeListener(onCommand);
      void fieldAgent.handle({ action: 'cancel' });
    },
  };
}

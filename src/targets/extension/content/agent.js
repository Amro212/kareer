import { api } from '../shared/browser.js';
import { MSG } from '../shared/protocol.js';
import { decodeMaterial } from '../shared/binary.js';
import { scanFormFields } from '../../../core/fields/scanner.js';
import { createFieldAgent } from '../../../core/agent.js';
import { observeJobPage } from '../../../core/jobObserver.js';

/**
 * Every frame runs an agent. It announces whether this frame holds form controls,
 * so the panel can tell "no fields on this page" apart from "the fields live in a
 * cross-origin iframe", and it executes scan/fill commands the panel routes here.
 */
const ANNOUNCE_DELAY_MS = 250;

export function startAgent({ isTopFrame, disabled }) {
  const fieldAgent = createFieldAgent();
  let timer = null;
  let lastCount = -1;
  let lastEvidence;
  let lastUrl;
  let dirty = true;
  let stopped = false;

  function countFields() {
    try {
      return scanFormFields(document).length;
    } catch {
      return 0;
    }
  }

  function announce({ force = false, heartbeat = false } = {}) {
    if (stopped || disabled()) return;
    const url = window.location.href;
    const cached = heartbeat && url === lastUrl;
    const fieldCount = cached || (!dirty && url === lastUrl) ? lastCount : countFields();
    const applicationEvidence = cached ? lastEvidence : observer.evidence();
    if (!cached) dirty = false;
    if (!force && fieldCount === lastCount && url === lastUrl && applicationEvidence.eligible === lastEvidence?.eligible) return;
    lastCount = fieldCount;
    lastEvidence = applicationEvidence;
    lastUrl = url;
    api.runtime.sendMessage(
      { type: MSG.FRAME_ANNOUNCE, url, fieldCount, isTop: isTopFrame, applicationEvidence },
      () => void api.runtime.lastError,
    );
  }

  function scheduleAnnounce(change) {
    dirty ||= change.fields;
    if (!timer) timer = setTimeout(() => { timer = null; announce(); }, ANNOUNCE_DELAY_MS);
  }

  const onCommand = (message, _sender, sendResponse) => {
    if (message?.type !== MSG.FRAME_COMMAND) return;
    if (disabled()) { sendResponse({ error: 'Kareer is disabled on this page.' }); return; }
    const command = message.command?.materials ? { ...message.command, materials: Object.fromEntries(Object.entries(message.command.materials).map(([kind, record]) => [kind, decodeMaterial(record)])) } : message.command;
    Promise.resolve(fieldAgent.handle(command))
      .then(result => {
        if (!stopped && !disabled() && typeof result?.fieldCount === 'number') {
          lastCount = result.fieldCount;
          announce({ force: true, heartbeat: true });
        }
        sendResponse(result);
      })
      .catch((err) => sendResponse({ error: err?.message || String(err) }));
    return true;
  };
  api.runtime.onMessage.addListener(onCommand);

  const observer = observeJobPage(document, scheduleAnnounce,
    { passive: () => isTopFrame && !lastEvidence?.eligible });
  const onPageShow = event => { if (event.persisted) announce({ force: true }); };
  window.addEventListener('pageshow', onPageShow);
  announce({ force: true });

  // The registry expires entries after a minute of silence.
  const heartbeat = setInterval(() => announce({ force: true, heartbeat: true }), 30000);

  return {
    announce,
    stop: () => {
      stopped = true;
      clearTimeout(timer);
      clearInterval(heartbeat);
      window.removeEventListener('pageshow', onPageShow);
      observer.disconnect();
      api.runtime.onMessage.removeListener(onCommand);
      void fieldAgent.handle({ action: 'cancel' });
    },
  };
}

import { FORM_CONTROLS, isKareerElement, observedShadows } from './domRoots.js';
import { JOB_HEADINGS } from './jobDetection.js';
import { detectJobPage, manuallyActivated, JOB_DESCRIPTION, JOB_DESCRIPTION_FALLBACK, JOB_LOCATION } from './jobs.js';
import { VALIDATION_MESSAGES } from './validation.js';

const pages = new WeakMap();
const FIELD = 1, CONTEXT = 2, STEP = 4, VALIDATION = 8;
const ALL = FIELD | CONTEXT | STEP | VALIDATION;
const ARTICLE = 16, DESCRIPTION_FALLBACK = 32;
const applyAction = /^apply(?: now| for (?:this )?(?:job|position))?$/i;
const textTargets = `${JOB_HEADINGS},title,label,button,a,[role="button"],option,[role="option"],script[type="application/ld+json"],[slot="label-content"]`;
const validationTargets = `${VALIDATION_MESSAGES},.error`;
const context = `${JOB_DESCRIPTION},${JOB_LOCATION},[itemprop="hiringOrganization"],.posting-company,.posting-header,[data-testid="company-name"],.ashby-job-posting-left-pane`;
const adapters = '#grnhse_app,#job_application_location,#ashby_embed,[data-ashby-root],.ashby-application-form,.ashby-select-input,.ashby-application-form-field-entry,oc-oneclick-form,[data-automation-id="progressBar"],[data-automation-id*="next-button"],[data-automation-id*="NextButton"],[data-automation-id*="saveAndContinue"],[data-automation-id="save-and-continue-button"]';
const intent = /\b(?:apply|application|employment|careers?|job description|about (?:the|this) (?:role|job)|resume|curriculum vitae|cover letter|cv|education|(?:personal|contact) (?:information|details)|work experience|voluntary disclosures|my information|my experience|review|thank you|submission)\b/i;
const navigation = /\b(?:next|continue|submit|finish|save|send|complete)\b/i;
const attributes = ['hidden','aria-hidden','aria-label','aria-labelledby','label','autocomplete','name','id','type','role','src','class','style','for','form','action','href','contenteditable','aria-haspopup','data-automation-id','data-ashby-root','data-test','data-testid','data-error','itemprop','aria-invalid','aria-busy','aria-current','aria-disabled','disabled','readonly','required','aria-required','checked','selected','value','aria-checked','aria-selected','aria-expanded','aria-describedby','aria-pressed','content'];
const rootOptions = { childList: true, subtree: true, characterData: true, attributes: true, attributeOldValue: true, attributeFilter: attributes };

function visibilityStyle(css) {
  return css?.match(/(?:^|;)\s*(?:display|visibility|opacity|content-visibility|--[\w-]+)\s*:[^;]*/gi)?.join(';') || '';
}

function signals(el) {
  const tag = el.localName;
  if ((tag === 'span' || tag === 'div') && !el.hasAttributes()) return 0;
  if (tag === 'iframe') return ALL;
  if (tag === 'title' || el.matches(context) || el.matches('script[type="application/ld+json"],meta[property="og:description"],meta[name="twitter:description"]')) return CONTEXT;
  if (el.matches(adapters)) return ALL;
  if (el.matches(`${FORM_CONTROLS},label,form,[role="form"],[slot="label-content"]`)) return FIELD | CONTEXT;
  if (el.matches('option,[role="option"],[role="listbox"]')) return FIELD;
  if (el.matches('[aria-busy="true"]')) return VALIDATION;
  if (el.matches('[aria-current="step"]')) return STEP;
  if (el.matches(JOB_HEADINGS)) return STEP | (intent.test(el.textContent) || tag === 'h1' ? CONTEXT : 0);
  if (tag === 'a' || tag === 'button' || el.getAttribute('role') === 'button') {
    const text = [el.getAttribute('aria-label'), el.textContent].join(' ');
    if (intent.test(text)) return CONTEXT | STEP;
    if (navigation.test(text)) return STEP;
  }
  return 0;
}

function watch(doc) {
  const listeners = new Set();
  const roots = new Map();
  const known = new WeakMap();
  const ancestors = new WeakMap();
  const labelIds = new WeakMap();
  let hasApplyAction = false;
  const hosts = new Set();
  const pending = new Set();
  let url = doc.location?.href;
  let task, probe, pass = 0, disposed = false;
  let work, probing, deferred = 0, evidence, evidenceUrl;
  const win = doc.defaultView;

  // `article` and `main` are also common on unrelated feeds.
  function jobContextActive() {
    for (const sub of listeners) if (sub.trackJobContext?.()) return true;
    return false;
  }

  function notify(flags) {
    if (flags & ARTICLE && hasApplyAction) flags |= CONTEXT;
    if (flags & DESCRIPTION_FALLBACK && jobContextActive()) flags |= CONTEXT;
    flags &= ALL;
    if (!flags || disposed) return;
    const change = {
      fields: Boolean(flags & FIELD), context: Boolean(flags & CONTEXT),
      navigation: Boolean(flags & STEP), validation: Boolean(flags & VALIDATION),
    };
    if (change.context || change.fields) evidence = null;
    for (const sub of listeners) {
      if (!sub.workflow && !change.fields && !change.context) continue;
      if (doc.visibilityState === 'hidden' && sub.passive?.()) { deferred |= flags; continue; }
      sub.changed(change);
    }
  }

  function remember(el) {
    const root = el.getRootNode();
    let mask = signals(el);
    if (el.hasAttributes() && el.matches(validationTargets)) mask |= VALIDATION;
    if (el.matches(JOB_DESCRIPTION_FALLBACK)) mask |= DESCRIPTION_FALLBACK;
    if (el.localName === 'article') mask |= ARTICLE;
    if (el.id && labelIds.get(root)?.has(el.id)) mask |= FIELD | CONTEXT;
    if (el.hasAttribute('aria-labelledby') && (mask & FIELD || el.matches('button,[role="button"]'))) {
      if (!labelIds.has(root)) labelIds.set(root, new Set());
      for (const id of el.getAttribute('aria-labelledby').split(/\s+/)) {
        if (id) labelIds.get(root).add(id);
      }
      mask |= FIELD | CONTEXT;
    }
    if ((el.localName === 'a' || el.localName === 'button') && applyAction.test(el.textContent.trim())) hasApplyAction = true;
    if (!mask) { known.delete(el); return 0; }
    known.set(el, mask);
    // Visibility of an ancestor matters even when a control starts hidden.
    for (let p = el; p; p = p.parentElement || p.getRootNode()?.host) {
      const old = ancestors.get(p) || 0;
      ancestors.set(p, old | mask);
    }
    return mask;
  }

  function release(root) {
    const record = roots.get(root);
    record.observer.disconnect();
    root.removeEventListener('load', loaded, true);
    roots.delete(root);
    if (root.host) record.shadows.delete(root);
    else if (observedShadows.get(root) === record.shadows) observedShadows.delete(root);
  }

  function prune() {
    let removed = false;
    for (const [root, { frame }] of roots) {
      if (root === doc) continue;
      const owner = frame || root.host;
      if (owner.isConnected && roots.has(owner.getRootNode()) && (!frame || frame.contentDocument === root)) continue;
      release(root);
      removed = true;
    }
    return removed;
  }

  function attach(root, frame, initial) {
    if (!root || roots.has(root)) return;
    const observer = new win.MutationObserver(mutations);
    const shadows = root.host ? roots.get(root.ownerDocument).shadows : new Set();
    if (root.host) shadows.add(root);
    else observedShadows.set(root, shadows);
    roots.set(root, { observer, frame, shadows });
    observer.observe(root, rootOptions);
    root.addEventListener('load', loaded, true);
    if (initial) {
      for (const el of root.querySelectorAll('*')) if (!isKareerElement(el)) inspect(el, true);
    } else enqueue(root);
  }

  function inspect(el, initial) {
    if (el.shadowRoot) attach(el.shadowRoot, null, initial);
    else if (pass < 5 && (el.localName.includes('-') || /^(?:article|aside|blockquote|body|div|footer|h[1-6]|header|main|nav|p|section|span)$/.test(el.localName))) hosts.add(el);
    if (el.localName === 'iframe' && el.contentDocument?.documentElement) attach(el.contentDocument, el, initial);
    return remember(el);
  }

  function loaded(event) {
    const el = event.target;
    if (el?.localName !== 'iframe' || isKareerElement(el)) return;
    prune();
    inspect(el, false);
    notify(ALL);
  }

  // A TreeWalker can yield between nodes without first materializing a huge
  // descendant array. Only structural changes ever enter this queue.
  function enqueue(node) {
    pending.add(node);
    if (task == null) task = setTimeout(drain, 0);
  }

  function drain() {
    const deadline = performance.now() + 4;
    let flags = 0;
    do {
      if (!work && pending.size) {
        const node = pending.values().next().value;
        pending.delete(node);
        if (!node.isConnected || !roots.has(node.getRootNode())) continue;
        const walker = doc.createTreeWalker(node, 1);
        work = { walker, el: node.nodeType === 1 ? node : walker.nextNode() };
      }
      if (work) {
        const { walker, el } = work;
        if (el && el.isConnected && roots.has(el.getRootNode()) && !isKareerElement(el)) flags |= inspect(el, false);
        if (!el || !(work.el = walker.nextNode())) work = null;
      } else if (probing) {
        const { value: el, done } = probing.next();
        if (done) {
          probing = null;
          if (pass >= 5) hosts.clear();
          else probe = setTimeout(startProbe, 1000);
        } else if (!el.isConnected || !roots.has(el.getRootNode())) hosts.delete(el);
        else if (el.shadowRoot) {
          hosts.delete(el);
          attach(el.shadowRoot, null, false);
        }
      } else break;
    } while (performance.now() < deadline);
    task = work || pending.size || probing ? setTimeout(drain, 0) : null;
    notify(flags);
  }

  function startProbe() {
    pass++;
    probing = hosts.values();
    if (task == null) task = setTimeout(drain, 0);
  }

  function mutations(records) {
    let flags = 0, removed = false;
    const additions = new Set();
    const trackFallback = jobContextActive();
    if (url !== doc.location?.href) { url = doc.location?.href; flags = ALL; }
    for (const m of records) {
      const el = m.target.nodeType === 1 ? m.target : m.target.parentElement;
      if (el && isKareerElement(el)) continue;
      if (m.type === 'attributes') {
        const attr = m.attributeName;
        if (attr === 'style' && (!ancestors.has(el) || visibilityStyle(m.oldValue) === visibilityStyle(el.getAttribute('style')))) continue;
        if (['class','style','hidden','aria-hidden'].includes(attr)) {
          flags |= ancestors.get(el) || 0;
          if (attr !== 'class') continue;
        }
        if (attr === 'aria-busy' || attr === 'aria-invalid') flags |= VALIDATION;
        if (attr === 'aria-current') flags |= STEP;
        flags |= (known.get(el) || 0) | remember(el);
        continue;
      }
      const target = el?.closest(textTargets);
      if (target) flags |= (known.get(target) || 0) | remember(target);
      if (el?.closest(validationTargets)) flags |= VALIDATION;
      const ids = el && labelIds.get(el.getRootNode());
      if (ids) {
        for (let p = el; p; p = p.parentElement) {
          if (p.id && ids.has(p.id)) { flags |= FIELD | CONTEXT; break; }
        }
        for (const node of m.removedNodes) {
          if (node.id && ids.has(node.id)) flags |= FIELD | CONTEXT;
        }
      }
      if (el?.closest(context) || (trackFallback && el?.closest(JOB_DESCRIPTION_FALLBACK))) flags |= CONTEXT;
      if (m.type !== 'childList') continue;
      for (const node of m.removedNodes) {
        if (node.nodeType !== 1 || isKareerElement(node)) continue;
        removed = true;
        flags |= ancestors.get(node) || 0;
      }
      for (const node of m.addedNodes) {
        if (node.nodeType === 1 && !isKareerElement(node)) additions.add(node);
      }
    }
    if (removed && roots.size > 1 && prune()) flags |= ALL;
    for (const node of additions) {
      if (!node.isConnected) continue;
      let parent = node.parentElement;
      while (parent && !additions.has(parent)) parent = parent.parentElement;
      if (!parent) enqueue(node);
    }
    notify(flags);
  }

  function resume(event) {
    if (event.type === 'pageshow' && event.persisted) deferred |= ALL;
    if (doc.visibilityState === 'hidden' || !deferred) return;
    const flags = deferred;
    deferred = 0;
    notify(flags);
  }

  attach(doc, null, true);
  probe = setTimeout(startProbe, 1000);
  doc.addEventListener('visibilitychange', resume);
  win.addEventListener('pageshow', resume);
  return {
    subscribe(changed, { passive, workflow, trackJobContext } = {}) {
      const sub = { changed, passive, workflow, trackJobContext };
      listeners.add(sub);
      return {
        evidence() {
          if (manuallyActivated(doc)) return detectJobPage(doc);
          if (!evidence || evidenceUrl !== doc.location?.href) {
            evidenceUrl = doc.location?.href;
            evidence = detectJobPage(doc);
          }
          return evidence;
        },
        disconnect() {
          if (!listeners.delete(sub) || listeners.size) return;
          disposed = true;
          clearTimeout(task);
          clearTimeout(probe);
          doc.removeEventListener('visibilitychange', resume);
          win.removeEventListener('pageshow', resume);
          for (const root of roots.keys()) release(root);
          pending.clear();
          hosts.clear();
          work = probing = null;
          pages.delete(doc);
        },
      };
    },
  };
}

export function observeJobPage(doc, changed, options) {
  if (!pages.has(doc)) pages.set(doc, watch(doc));
  return pages.get(doc).subscribe(changed, options);
}
